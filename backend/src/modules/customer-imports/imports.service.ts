import crypto from 'crypto';
import {
  CustomerStatus,
  ImportBatchStatus,
  ImportMode,
  ImportRowAction,
  Prisma,
  UserRole,
} from '@prisma/client';
import { prisma, TX_OPTIONS } from '../../config/prisma';
import { AuthUser } from '../../middleware/auth';
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from '../../utils/errors';
import { cleanOptionalString, deduplicateCustomerVcs, normalizeName, normalizeVc } from '../../utils/normalization';
import { buildPaginationMeta, parsePagination } from '../../utils/pagination';
import { recordAuditLog } from '../audit-logs/audit.helper';
import {
  ensureActiveMonthlyBills,
  getBillingCycleContext,
  getInitialBillingStartMonth,
  invalidateBillingCycleCache,
} from '../billing/billing.service';
import { assertCustomerAccessible } from '../customers/customers.service';
import {
  generateErrorReportBuffer,
  parseCustomerExcel,
  ParsedExcelRow,
  RowValidationError,
} from './imports.excel';

const VC_LOOKUP_CHUNK_SIZE = 10000;
const BULK_WRITE_CHUNK_SIZE = 2000;
const BULK_UPDATE_CHUNK_SIZE = 1000;
const ARCHIVE_CHUNK_SIZE = 5000;
const MAX_SUMMARY_ERRORS = 500;

interface PreviewRowPlan {
  row: ParsedExcelRow;
  action: ImportRowAction;
  matchedCustomerId: string | null;
  errors: RowValidationError[];
}

interface VcOwnerInfo {
  id: string;
  userName: string;
  localityName: string;
}

function chunkArray<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

/** Fetches VC ownership only for normalized VC numbers present in the uploaded file. */
async function fetchVcOwnerMap(
  db: Prisma.TransactionClient | typeof prisma,
  vcNumbers: string[],
): Promise<Map<string, VcOwnerInfo>> {
  const map = new Map<string, VcOwnerInfo>();
  if (vcNumbers.length === 0) return map;

  for (const chunk of chunkArray(vcNumbers, VC_LOOKUP_CHUNK_SIZE)) {
    const records = await db.customerVcNumber.findMany({
      where: { vcNumber: { in: chunk } },
      select: {
        vcNumber: true,
        customer: {
          select: {
            id: true,
            userName: true,
            locality: { select: { name: true } },
          },
        },
      },
    });
    for (const rec of records) {
      map.set(rec.vcNumber, {
        id: rec.customer.id,
        userName: rec.customer.userName,
        localityName: rec.customer.locality.name,
      });
    }
  }
  return map;
}

/** Resolves all distinct localities in a batch upfront and creates any missing ones atomically. */
async function resolveBatchLocalities(
  tx: Prisma.TransactionClient,
  localityNames: string[],
): Promise<Map<string, string>> {
  const displayByNorm = new Map<string, string>();
  for (const rawName of localityNames) {
    const display = rawName.trim().replace(/\s+/g, ' ');
    if (!display) continue;
    const norm = normalizeName(display);
    if (!displayByNorm.has(norm)) {
      displayByNorm.set(norm, display);
    }
  }

  const norms = Array.from(displayByNorm.keys());
  const map = new Map<string, string>();
  if (norms.length === 0) return map;

  const existing = await tx.locality.findMany({
    where: { normalizedName: { in: norms } },
    select: { id: true, normalizedName: true },
  });
  for (const loc of existing) {
    map.set(loc.normalizedName, loc.id);
  }

  const missing = norms
    .filter((norm) => !map.has(norm))
    .map((norm) => ({
      name: displayByNorm.get(norm)!,
      normalizedName: norm,
      isActive: true,
    }));

  if (missing.length > 0) {
    await tx.locality.createMany({ data: missing, skipDuplicates: true });
    const createdOrConcurrent = await tx.locality.findMany({
      where: { normalizedName: { in: missing.map((m) => m.normalizedName) } },
      select: { id: true, normalizedName: true },
    });
    for (const loc of createdOrConcurrent) {
      map.set(loc.normalizedName, loc.id);
    }
  }

  return map;
}

export async function previewCustomerImport(
  actor: AuthUser,
  file: Express.Multer.File,
  input: {
    mode: ImportMode;
    targetAdminId?: string;
    scopeType: 'ALL' | 'ADMIN' | 'LOCALITY';
    scopeLocalityId?: string | null;
  },
) {
  if (actor.role === UserRole.ADMIN && input.targetAdminId && input.targetAdminId !== actor.id) {
    throw new ForbiddenError('Admins can only upload Excel data for their own account');
  }

  const effectiveTargetAdminId =
    actor.role === UserRole.ADMIN ? actor.id : input.targetAdminId;
  const effectiveScopeType =
    actor.role === UserRole.ADMIN && input.scopeType === 'ALL' ? 'ADMIN' : input.scopeType;

  let targetAdmin: { id: string; name: string; phone: string | null; email: string | null } | null = null;
  if (effectiveTargetAdminId) {
    const admin = await prisma.user.findFirst({
      where: { id: effectiveTargetAdminId, role: UserRole.ADMIN, deletedAt: null },
      select: { id: true, name: true, phone: true, email: true, isActive: true },
    });
    if (!admin) throw new NotFoundError('Selected target Admin not found');
    targetAdmin = { id: admin.id, name: admin.name, phone: admin.phone, email: admin.email };
  }

  if (input.mode === ImportMode.REPLACE && effectiveScopeType === 'ADMIN' && !targetAdmin) {
    throw new BadRequestError('targetAdminId is required when replacing data for a selected Admin');
  }
  if (input.mode === ImportMode.REPLACE && effectiveScopeType === 'LOCALITY' && !input.scopeLocalityId) {
    throw new BadRequestError('scopeLocalityId is required when scopeType is LOCALITY');
  }

  let scopeLocality: { id: string; name: string; normalizedName: string } | null = null;
  if (input.mode === ImportMode.REPLACE && effectiveScopeType === 'LOCALITY' && input.scopeLocalityId) {
    await assertCustomerAccessible(actor, input.scopeLocalityId);
    const loc = await prisma.locality.findUnique({
      where: { id: input.scopeLocalityId },
      select: { id: true, name: true, normalizedName: true },
    });
    if (!loc) throw new NotFoundError('Selected scope locality not found');
    scopeLocality = loc;
  }

  const { rows, headerErrors } = await parseCustomerExcel(file.buffer);
  if (headerErrors.length > 0) {
    throw new BadRequestError(headerErrors.join('; '), { headerErrors });
  }
  if (rows.length === 0) {
    throw new BadRequestError('Uploaded Excel file contains no customer rows');
  }

  // Collect all unique VCs in the uploaded file so we only query intersecting DB VC records.
  const fileVcsSet = new Set<string>();
  for (const row of rows) {
    for (const vc of deduplicateCustomerVcs(row.vcNumber1, row.vcNumber2)) {
      fileVcsSet.add(vc);
    }
  }

  // Determine existing customer scope only when REPLACE mode requires matching/archival.
  let customerScopeWhere: Prisma.CustomerWhereInput | undefined;
  if (input.mode === ImportMode.REPLACE) {
    if (effectiveScopeType === 'LOCALITY' && scopeLocality) {
      customerScopeWhere = targetAdmin
        ? { localityId: scopeLocality.id, OR: [{ adminId: targetAdmin.id }, { adminId: null }] }
        : { localityId: scopeLocality.id };
    } else if (effectiveScopeType === 'ADMIN' && targetAdmin) {
      const adminLocs = await prisma.adminLocality.findMany({
        where: { adminId: targetAdmin.id },
        select: { localityId: true },
      });
      const adminLocIds = adminLocs.map((a) => a.localityId);
      customerScopeWhere =
        adminLocIds.length > 0
          ? { OR: [{ adminId: targetAdmin.id }, { adminId: null, localityId: { in: adminLocIds } }] }
          : { adminId: targetAdmin.id };
    } else {
      customerScopeWhere = {};
    }
  }

  const [existingLocalities, vcOwnerMap, existingCustomers] = await Promise.all([
    prisma.locality.findMany({ select: { id: true, name: true, normalizedName: true } }),
    fetchVcOwnerMap(prisma, Array.from(fileVcsSet)),
    customerScopeWhere !== undefined
      ? prisma.customer.findMany({
          where: customerScopeWhere,
          select: {
            id: true,
            userName: true,
            normalizedName: true,
            phNumber: true,
            vcNumber1: true,
            vcNumber2: true,
            networkId: true,
            packName: true,
            localityId: true,
            adminId: true,
            price: true,
            status: true,
            isArchived: true,
          },
        })
      : Promise.resolve([]),
  ]);

  const localityByNorm = new Map(existingLocalities.map((l) => [l.normalizedName, l]));
  const localityById = new Map(existingLocalities.map((l) => [l.id, l]));
  const customerById = new Map(existingCustomers.map((c) => [c.id, c]));
  const inScopeCustomerIds = new Set(existingCustomers.map((c) => c.id));

  // Fallback map for empty-VC rows in REPLACE mode: normalizedName|phNumber|localityNorm -> Customer[]
  const fallbackMap = new Map<string, typeof existingCustomers>();
  for (const c of existingCustomers) {
    const locName = localityById.get(c.localityId)?.name ?? '';
    const key = `${c.normalizedName}|${c.phNumber.trim()}|${normalizeName(locName)}`;
    const list = fallbackMap.get(key) ?? [];
    list.push(c);
    fallbackMap.set(key, list);
  }

  const seenVcsInFile = new Map<string, number>();
  const claimedCustomerIds = new Set<string>();
  const newLocalitiesSet = new Map<string, string>();
  const existingLocalitiesUsed = new Map<string, string>();
  const plans: PreviewRowPlan[] = [];
  const allErrors: RowValidationError[] = [];
  let duplicateRowsCount = 0;

  for (const row of rows) {
    const rowErrors: RowValidationError[] = [];
    let rowHasDuplicate = false;

    if (!row.userName) {
      rowErrors.push({
        excelRowNumber: row.excelRowNumber,
        column: 'USER_NAME',
        invalidValue: '',
        title: 'Missing Customer Name',
        message: 'USER_NAME is mandatory.',
        suggestedCorrection: 'Provide a valid customer name in USER_NAME.',
      });
    }

    if (row.price === null) {
      rowErrors.push({
        excelRowNumber: row.excelRowNumber,
        column: 'PRICE',
        invalidValue: row.priceRaw,
        title: 'Invalid Price',
        message: 'PRICE must be a valid non-negative number.',
        suggestedCorrection: 'Enter a numeric value >= 0 (e.g., 300).',
      });
    }

    if (!row.locality) {
      rowErrors.push({
        excelRowNumber: row.excelRowNumber,
        column: 'LOCALITY',
        invalidValue: '',
        title: 'Invalid Locality',
        message: 'LOCALITY cannot be empty.',
        suggestedCorrection: 'Provide a valid locality name.',
      });
    } else {
      const normLoc = normalizeName(row.locality);
      if (scopeLocality && normLoc !== scopeLocality.normalizedName) {
        rowErrors.push({
          excelRowNumber: row.excelRowNumber,
          column: 'LOCALITY',
          invalidValue: row.locality,
          title: 'Out-of-Scope Locality',
          message: `LOCALITY must match selected replacement scope "${scopeLocality.name}".`,
          suggestedCorrection: `Change LOCALITY to "${scopeLocality.name}" or choose "All Data for Selected Admin" scope.`,
        });
      } else {
        const existingLoc = localityByNorm.get(normLoc);
        if (existingLoc) {
          existingLocalitiesUsed.set(normLoc, existingLoc.name);
        } else {
          newLocalitiesSet.set(normLoc, row.locality.trim().replace(/\s+/g, ' '));
        }
      }
    }

    const rowVcs = deduplicateCustomerVcs(row.vcNumber1, row.vcNumber2);
    const vc1Norm = normalizeVc(row.vcNumber1);
    const vc2Norm = normalizeVc(row.vcNumber2);

    for (const vc of rowVcs) {
      const firstSeenRow = seenVcsInFile.get(vc);
      if (firstSeenRow !== undefined) {
        rowHasDuplicate = true;
        const colName = vc === vc1Norm ? 'VC_NUMBER_1' : 'VC_NUMBER_2';
        rowErrors.push({
          excelRowNumber: row.excelRowNumber,
          column: colName,
          invalidValue: vc,
          title: 'Duplicate Within Uploaded File',
          message: `This VC number is already used by another customer in this uploaded Excel file (Row ${firstSeenRow}).`,
          suggestedCorrection: `Remove or change the duplicate VC number "${vc}" on Row ${row.excelRowNumber} or Row ${firstSeenRow}.`,
        });
      } else {
        seenVcsInFile.set(vc, row.excelRowNumber);
      }
    }

    let matchedCustomerId: string | null = null;
    let plannedAction: ImportRowAction = ImportRowAction.INSERT;

    if (input.mode === ImportMode.APPEND) {
      for (const vc of rowVcs) {
        const owner = vcOwnerMap.get(vc);
        if (owner) {
          rowHasDuplicate = true;
          const colName = vc === vc1Norm ? 'VC_NUMBER_1' : 'VC_NUMBER_2';
          rowErrors.push({
            excelRowNumber: row.excelRowNumber,
            column: colName,
            invalidValue: vc,
            title: 'Duplicate VC Number Found',
            message: 'This VC number is already assigned to another customer.',
            existingCustomer: `${owner.userName} (${owner.localityName})`,
            suggestedCorrection: 'Use a unique VC number or choose Replace mode to update existing records.',
          });
        }
      }
    } else {
      if (row.customerId) {
        const candidate = customerById.get(row.customerId);
        if (!candidate) {
          rowErrors.push({
            excelRowNumber: row.excelRowNumber,
            column: 'CUSTOMER_ID',
            invalidValue: row.customerId,
            title: 'Customer ID Out of Scope',
            message: 'CUSTOMER_ID does not match any existing customer in the selected scope.',
            suggestedCorrection: 'Remove CUSTOMER_ID or verify the selected replacement scope.',
          });
        } else {
          matchedCustomerId = candidate.id;
        }
      }

      const matchedByVcIds = new Set<string>();
      for (const vc of rowVcs) {
        const owner = vcOwnerMap.get(vc);
        if (owner) {
          const inScope = inScopeCustomerIds.has(owner.id);
          if (!inScope) {
            rowHasDuplicate = true;
            const colName = vc === vc1Norm ? 'VC_NUMBER_1' : 'VC_NUMBER_2';
            rowErrors.push({
              excelRowNumber: row.excelRowNumber,
              column: colName,
              invalidValue: vc,
              title: 'Duplicate VC Number Found',
              message: `This VC number belongs to an existing customer (${owner.userName} - ${owner.localityName}) outside the selected replacement scope.`,
              existingCustomer: `${owner.userName} (${owner.localityName})`,
              suggestedCorrection: 'Remove this VC from the file or edit the existing customer.',
            });
          } else {
            matchedByVcIds.add(owner.id);
          }
        }
      }

      if (matchedByVcIds.size > 1) {
        rowHasDuplicate = true;
        rowErrors.push({
          excelRowNumber: row.excelRowNumber,
          column: 'VC_NUMBER_1 / VC_NUMBER_2',
          invalidValue: `${vc1Norm ?? ''} / ${vc2Norm ?? ''}`,
          title: 'Conflicting Customer VC Match',
          message: 'VC_NUMBER_1 and VC_NUMBER_2 match two different existing customers.',
          suggestedCorrection: 'Ensure both VC numbers belong to the same customer.',
        });
      } else if (matchedByVcIds.size === 1) {
        const vcMatchedId = Array.from(matchedByVcIds)[0];
        if (matchedCustomerId && matchedCustomerId !== vcMatchedId) {
          rowHasDuplicate = true;
          rowErrors.push({
            excelRowNumber: row.excelRowNumber,
            column: 'VC_NUMBER_1',
            invalidValue: rowVcs.join(', '),
            title: 'Customer ID / VC Mismatch',
            message: 'CUSTOMER_ID and VC number match different existing customers.',
            suggestedCorrection: 'Verify CUSTOMER_ID and VC numbers belong to the same customer.',
          });
        } else {
          matchedCustomerId = vcMatchedId;
        }
      }

      if (!matchedCustomerId && rowVcs.length === 0 && row.userName && row.locality) {
        const fallbackKey = `${normalizeName(row.userName)}|${row.phNumber.trim()}|${normalizeName(row.locality)}`;
        const candidates = (fallbackMap.get(fallbackKey) ?? []).filter(
          (c) => !claimedCustomerIds.has(c.id),
        );
        if (candidates.length > 1) {
          rowHasDuplicate = true;
          rowErrors.push({
            excelRowNumber: row.excelRowNumber,
            column: 'USER_NAME',
            invalidValue: row.userName,
            title: 'Ambiguous Customer Match',
            message:
              'Multiple existing customers share the same USER_NAME, PH_NUMBER, and LOCALITY with no VC numbers.',
            suggestedCorrection: 'Add a unique VC_NUMBER_1 or CUSTOMER_ID to disambiguate.',
          });
        } else if (candidates.length === 1) {
          matchedCustomerId = candidates[0].id;
        }
      }

      if (matchedCustomerId) {
        if (claimedCustomerIds.has(matchedCustomerId)) {
          rowHasDuplicate = true;
          rowErrors.push({
            excelRowNumber: row.excelRowNumber,
            column: 'USER_NAME',
            invalidValue: row.userName,
            title: 'Duplicate Target Customer',
            message: 'Multiple rows in the file match the same existing customer.',
            suggestedCorrection: 'Consolidate duplicate rows for this customer.',
          });
        } else {
          claimedCustomerIds.add(matchedCustomerId);
          plannedAction = ImportRowAction.UPDATE;
        }
      }
    }

    if (rowHasDuplicate) duplicateRowsCount += 1;
    if (rowErrors.length > 0) {
      plannedAction = ImportRowAction.REJECTED;
      allErrors.push(...rowErrors);
    }

    plans.push({
      row,
      action: plannedAction,
      matchedCustomerId,
      errors: rowErrors,
    });
  }

  const toArchive =
    input.mode === ImportMode.REPLACE
      ? existingCustomers.filter((c) => !c.isArchived && !claimedCustomerIds.has(c.id))
      : [];

  const validRows = plans.filter((p) => p.errors.length === 0).length;
  const invalidRows = plans.length - validRows;
  const insertedCount = plans.filter((p) => p.action === ImportRowAction.INSERT).length;
  const updatedCount = plans.filter((p) => p.action === ImportRowAction.UPDATE).length;
  const archivedCount = toArchive.length;

  const summaryJson = {
    targetAdmin,
    scopeType: effectiveScopeType,
    existingLocalities: Array.from(existingLocalitiesUsed.values()),
    newLocalities: Array.from(newLocalitiesSet.values()),
    canConfirm: invalidRows === 0 && duplicateRowsCount === 0,
    addedPreview: plans
      .filter((p) => p.action === ImportRowAction.INSERT)
      .slice(0, 50)
      .map((p) => ({
        excelRowNumber: p.row.excelRowNumber,
        userName: p.row.userName,
        phNumber: p.row.phNumber,
        vcNumber1: p.row.vcNumber1,
        vcNumber2: p.row.vcNumber2,
        locality: p.row.locality,
        price: p.row.price,
      })),
    updatedPreview: plans
      .filter((p) => p.action === ImportRowAction.UPDATE)
      .slice(0, 50)
      .map((p) => ({
        excelRowNumber: p.row.excelRowNumber,
        customerId: p.matchedCustomerId,
        userName: p.row.userName,
        locality: p.row.locality,
        price: p.row.price,
      })),
    removedPreview: toArchive.slice(0, 50).map((c) => ({
      customerId: c.id,
      userName: c.userName,
      phNumber: c.phNumber,
      vcNumber1: c.vcNumber1,
      locality: localityById.get(c.localityId)?.name ?? '',
    })),
    totalErrorsCount: allErrors.length,
    errorsTruncated: allErrors.length > MAX_SUMMARY_ERRORS,
    errors: allErrors.slice(0, MAX_SUMMARY_ERRORS),
  };

  const batch = await prisma.$transaction(
    async (tx) => {
      const createdBatch = await tx.customerImportBatch.create({
        data: {
          mode: input.mode,
          status: ImportBatchStatus.PREVIEW,
          fileName: file.originalname,
          uploadedById: actor.id,
          targetAdminId: targetAdmin?.id ?? null,
          scopeLocalityId: scopeLocality?.id ?? null,
          totalRows: plans.length,
          validRows,
          invalidRows,
          duplicateRows: duplicateRowsCount,
          insertedCount,
          updatedCount,
          archivedCount,
          summaryJson: summaryJson as unknown as Prisma.InputJsonValue,
        },
      });

      const rowCreates: Prisma.CustomerImportRowCreateManyInput[] = plans.map((p) => ({
        batchId: createdBatch.id,
        excelRowNumber: p.row.excelRowNumber,
        action: p.action,
        matchedCustomerId: p.matchedCustomerId,
        rawData: p.row.rawData as Prisma.InputJsonValue,
        errorsJson: (p.errors.length > 0 ? p.errors : undefined) as Prisma.InputJsonValue | undefined,
      }));

      for (const c of toArchive) {
        rowCreates.push({
          batchId: createdBatch.id,
          excelRowNumber: 0,
          action: ImportRowAction.ARCHIVE,
          matchedCustomerId: c.id,
          rawData: { reason: 'Not present in replacement Excel' },
          previousData: {
            userName: c.userName,
            phNumber: c.phNumber,
            vcNumber1: c.vcNumber1,
            vcNumber2: c.vcNumber2,
            networkId: c.networkId,
            packName: c.packName,
            localityId: c.localityId,
            adminId: c.adminId,
            price: Number(c.price),
            status: c.status,
            isArchived: c.isArchived,
          },
        });
      }

      for (const chunk of chunkArray(rowCreates, BULK_WRITE_CHUNK_SIZE)) {
        await tx.customerImportRow.createMany({ data: chunk });
      }
      return createdBatch;
    },
    TX_OPTIONS.importPreview,
  );

  return {
    batchId: batch.id,
    mode: batch.mode,
    status: batch.status,
    fileName: batch.fileName,
    scopeLocality,
    counts: {
      totalRows: batch.totalRows,
      validRows: batch.validRows,
      invalidRows: batch.invalidRows,
      duplicateRows: batch.duplicateRows,
      toInsert: batch.insertedCount,
      toUpdate: batch.updatedCount,
      toArchive: batch.archivedCount,
    },
    ...summaryJson,
  };
}

export async function confirmCustomerImport(actor: AuthUser, batchId: string) {
  const batchMeta = await prisma.customerImportBatch.findUnique({
    where: { id: batchId },
    select: {
      id: true,
      mode: true,
      status: true,
      fileName: true,
      uploadedById: true,
      targetAdminId: true,
      totalRows: true,
      invalidRows: true,
      duplicateRows: true,
      targetAdmin: { select: { id: true, name: true, phone: true } },
    },
  });

  if (!batchMeta) throw new NotFoundError('Import batch not found');
  if (
    actor.role === UserRole.ADMIN &&
    batchMeta.targetAdminId !== actor.id &&
    batchMeta.uploadedById !== actor.id
  ) {
    throw new ForbiddenError('You can only confirm your own Excel import batches');
  }
  if (batchMeta.status !== ImportBatchStatus.PREVIEW) {
    throw new BadRequestError(`Import batch is already in ${batchMeta.status} state`);
  }
  if (batchMeta.invalidRows > 0 || batchMeta.duplicateRows > 0) {
    throw new ConflictError(
      'Cannot confirm import while validation errors or duplicate VC conflicts exist. Download the error report, fix the Excel file, and re-upload.',
      { invalidRows: batchMeta.invalidRows, duplicateRows: batchMeta.duplicateRows },
    );
  }

  const batchRows = await prisma.customerImportRow.findMany({
    where: { batchId },
    orderBy: { excelRowNumber: 'asc' },
    select: {
      id: true,
      excelRowNumber: true,
      action: true,
      matchedCustomerId: true,
      rawData: true,
    },
  });

  try {
    const result = await prisma.$transaction(
      async (tx) => {
        // Atomically claim the PREVIEW batch row inside tx so concurrent duplicate confirms serialize & reject cleanly.
        const claimed = await tx.customerImportBatch.updateMany({
          where: { id: batchId, status: ImportBatchStatus.PREVIEW },
          data: { status: ImportBatchStatus.COMPLETED },
        });
        if (claimed.count === 0) {
          throw new BadRequestError('Import batch has already been confirmed or is no longer in PREVIEW state');
        }

        const archiveCustomerIds: string[] = [];
        const insertRows: typeof batchRows = [];
        const updateRows: typeof batchRows = [];
        const localityNamesNeeded: string[] = [];

        for (const row of batchRows) {
          if (row.action === ImportRowAction.ARCHIVE && row.matchedCustomerId) {
            archiveCustomerIds.push(row.matchedCustomerId);
          } else if (row.action === ImportRowAction.INSERT) {
            insertRows.push(row);
            const raw = row.rawData as Record<string, string>;
            if (raw.locality) localityNamesNeeded.push(raw.locality);
          } else if (row.action === ImportRowAction.UPDATE && row.matchedCustomerId) {
            updateRows.push(row);
            const raw = row.rawData as Record<string, string>;
            if (raw.locality) localityNamesNeeded.push(raw.locality);
          }
        }

        // 1. Bulk archive customers dropped from REPLACE scope.
        let archived = 0;
        if (archiveCustomerIds.length > 0) {
          const archivedAt = new Date();
          for (const chunk of chunkArray(archiveCustomerIds, ARCHIVE_CHUNK_SIZE)) {
            const res = await tx.customer.updateMany({
              where: { id: { in: chunk } },
              data: {
                isArchived: true,
                archivedAt,
                lastImportBatchId: batchId,
              },
            });
            archived += res.count;
          }
        }

        // 2. Resolve & create all distinct localities in bulk.
        const localityMap = await resolveBatchLocalities(tx, localityNamesNeeded);
        const linkedLocalityIds = Array.from(new Set(localityMap.values()));

        // 3. Re-verify VC ownership inside the transaction against concurrent commits before DML.
        const incomingVcs: string[] = [];
        const expectedOwnerByVc = new Map<string, string | null>();
        for (const row of insertRows) {
          const raw = row.rawData as Record<string, string>;
          for (const vc of deduplicateCustomerVcs(raw.vcNumber1, raw.vcNumber2)) {
            incomingVcs.push(vc);
            expectedOwnerByVc.set(vc, null);
          }
        }
        for (const row of updateRows) {
          const raw = row.rawData as Record<string, string>;
          for (const vc of deduplicateCustomerVcs(raw.vcNumber1, raw.vcNumber2)) {
            incomingVcs.push(vc);
            expectedOwnerByVc.set(vc, row.matchedCustomerId);
          }
        }

        if (incomingVcs.length > 0) {
          const dbOwners = await fetchVcOwnerMap(tx, Array.from(new Set(incomingVcs)));
          for (const [vc, owner] of dbOwners.entries()) {
            const expectedOwner = expectedOwnerByVc.get(vc);
            if (owner.id !== expectedOwner) {
              throw new ConflictError(
                `VC Number "${vc}" is already assigned to another customer (${owner.userName} - ${owner.localityName}).`,
                { vcNumber: vc, existingCustomerId: owner.id },
              );
            }
          }
        }

        // 4. Bulk INSERT new customers + VC mappings + backfill import row customer links.
        let inserted = 0;
        if (insertRows.length > 0) {
          const now = new Date();
          const initialBillingStartMonth = getInitialBillingStartMonth(now);
          const customerPayloads: Prisma.CustomerCreateManyInput[] = [];
          const vcPayloads: Prisma.CustomerVcNumberCreateManyInput[] = [];
          const rowLinks: { rowId: string; customerId: string }[] = [];

          for (const row of insertRows) {
            const raw = row.rawData as Record<string, string>;
            const normLoc = normalizeName((raw.locality ?? '').trim());
            const localityId = localityMap.get(normLoc)!;
            const vc1 = normalizeVc(raw.vcNumber1);
            const vc2 = normalizeVc(raw.vcNumber2);
            const price = Number(String(raw.price ?? '0').replace(/,/g, ''));
            const customerId = crypto.randomUUID();
            const userName = raw.userName.trim();

            customerPayloads.push({
              id: customerId,
              slNo: cleanOptionalString(raw.slNo),
              userName,
              normalizedName: normalizeName(userName),
              phNumber: (raw.phNumber ?? '').trim(),
              vcNumber1: vc1,
              vcNumber2: vc2,
              networkId: cleanOptionalString(raw.networkId),
              packName: cleanOptionalString(raw.packName),
              localityId,
              adminId: batchMeta.targetAdminId ?? null,
              price,
              status: CustomerStatus.ACTIVE,
              billingStartMonth: initialBillingStartMonth,
              isArchived: false,
              lastImportBatchId: batchId,
              createdAt: now,
              updatedAt: now,
            });

            for (const vc of deduplicateCustomerVcs(vc1, vc2)) {
              vcPayloads.push({ customerId, vcNumber: vc, createdAt: now });
            }

            rowLinks.push({ rowId: row.id, customerId });
          }

          for (const chunk of chunkArray(customerPayloads, BULK_WRITE_CHUNK_SIZE)) {
            await tx.customer.createMany({ data: chunk });
          }
          for (const vcChunk of chunkArray(vcPayloads, BULK_WRITE_CHUNK_SIZE)) {
            await tx.customerVcNumber.createMany({ data: vcChunk });
          }
          for (const linkChunk of chunkArray(rowLinks, BULK_WRITE_CHUNK_SIZE)) {
            await tx.$executeRaw`
              UPDATE customer_import_rows AS r
              SET matched_customer_id = v.cid
              FROM UNNEST(
                ${linkChunk.map((l) => l.rowId)}::uuid[],
                ${linkChunk.map((l) => l.customerId)}::uuid[]
              ) AS v(rid, cid)
              WHERE r.id = v.rid
            `;
          }

          inserted = customerPayloads.length;
        }

        // 5. Bulk UPDATE existing customers (REPLACE mode) + snapshots + differential VC sync.
        let updated = 0;
        if (updateRows.length > 0) {
          const targetIds = updateRows.map((r) => r.matchedCustomerId!);
          const prevMap = new Map<
            string,
            {
              id: string;
              slNo: string | null;
              userName: string;
              phNumber: string;
              vcNumber1: string | null;
              vcNumber2: string | null;
              networkId: string | null;
              packName: string | null;
              localityId: string;
              adminId: string | null;
              price: Prisma.Decimal;
              status: CustomerStatus;
              isArchived: boolean;
              vcNumbers: { vcNumber: string }[];
            }
          >();

          for (const idChunk of chunkArray(targetIds, BULK_WRITE_CHUNK_SIZE)) {
            const found = await tx.customer.findMany({
              where: { id: { in: idChunk } },
              select: {
                id: true,
                slNo: true,
                userName: true,
                phNumber: true,
                vcNumber1: true,
                vcNumber2: true,
                networkId: true,
                packName: true,
                localityId: true,
                adminId: true,
                price: true,
                status: true,
                isArchived: true,
                vcNumbers: { select: { vcNumber: true } },
              },
            });
            for (const c of found) prevMap.set(c.id, c);
          }

          const activeUpdates: {
            rowId: string;
            customerId: string;
            previousDataJson: string;
            slNo: string | null;
            userName: string;
            normalizedName: string;
            phNumber: string;
            vc1: string | null;
            vc2: string | null;
            networkId: string | null;
            packName: string | null;
            localityId: string;
            adminId: string | null;
            price: string;
          }[] = [];

          const vcsToDelete: { customerId: string; vcNumber: string }[] = [];
          const vcsToAdd: Prisma.CustomerVcNumberCreateManyInput[] = [];
          const now = new Date();

          for (const row of updateRows) {
            const prev = prevMap.get(row.matchedCustomerId!);
            if (!prev) continue;

            const raw = row.rawData as Record<string, string>;
            const normLoc = normalizeName((raw.locality ?? '').trim());
            const localityId = localityMap.get(normLoc)!;
            const vc1 = normalizeVc(raw.vcNumber1);
            const vc2 = normalizeVc(raw.vcNumber2);
            const userName = raw.userName.trim();
            const price = Number(String(raw.price ?? '0').replace(/,/g, ''));

            const previousDataJson = JSON.stringify({
              slNo: prev.slNo,
              userName: prev.userName,
              phNumber: prev.phNumber,
              vcNumber1: prev.vcNumber1,
              vcNumber2: prev.vcNumber2,
              networkId: prev.networkId,
              packName: prev.packName,
              localityId: prev.localityId,
              adminId: prev.adminId,
              price: Number(prev.price),
              status: prev.status,
              isArchived: prev.isArchived,
            });

            activeUpdates.push({
              rowId: row.id,
              customerId: prev.id,
              previousDataJson,
              slNo: cleanOptionalString(raw.slNo),
              userName,
              normalizedName: normalizeName(userName),
              phNumber: (raw.phNumber ?? '').trim(),
              vc1,
              vc2,
              networkId: cleanOptionalString(raw.networkId),
              packName: cleanOptionalString(raw.packName),
              localityId,
              adminId: batchMeta.targetAdminId ?? prev.adminId,
              price: price.toFixed(2),
            });

            const oldVcSet = new Set(prev.vcNumbers.map((v) => v.vcNumber));
            const newVcList = deduplicateCustomerVcs(vc1, vc2);
            const newVcSet = new Set(newVcList);

            for (const oldVc of oldVcSet) {
              if (!newVcSet.has(oldVc)) {
                vcsToDelete.push({ customerId: prev.id, vcNumber: oldVc });
              }
            }
            for (const newVc of newVcList) {
              if (!oldVcSet.has(newVc)) {
                vcsToAdd.push({ customerId: prev.id, vcNumber: newVc, createdAt: now });
              }
            }
          }

          // Delete dropped VCs BEFORE inserting newly added VCs so in-scope swaps never hit transient conflicts.
          for (const delChunk of chunkArray(vcsToDelete, BULK_WRITE_CHUNK_SIZE)) {
            await tx.$executeRaw`
              DELETE FROM customer_vc_numbers AS cv
              USING UNNEST(
                ${delChunk.map((d) => d.customerId)}::uuid[],
                ${delChunk.map((d) => d.vcNumber)}::text[]
              ) AS v(cid, vc)
              WHERE cv.customer_id = v.cid AND cv.vc_number = v.vc
            `;
          }

          for (const addChunk of chunkArray(vcsToAdd, BULK_WRITE_CHUNK_SIZE)) {
            await tx.customerVcNumber.createMany({ data: addChunk });
          }

          for (const uChunk of chunkArray(activeUpdates, BULK_UPDATE_CHUNK_SIZE)) {
            await tx.$executeRaw`
              UPDATE customer_import_rows AS r
              SET previous_data = v.prev_data::jsonb
              FROM UNNEST(
                ${uChunk.map((u) => u.rowId)}::uuid[],
                ${uChunk.map((u) => u.previousDataJson)}::text[]
              ) AS v(rid, prev_data)
              WHERE r.id = v.rid
            `;

            await tx.$executeRaw`
              UPDATE customers AS c
              SET
                sl_no = COALESCE(v.sl_no, c.sl_no),
                user_name = v.user_name,
                normalized_name = v.normalized_name,
                ph_number = v.ph_number,
                vc_number_1 = v.vc_1,
                vc_number_2 = v.vc_2,
                network_id = v.network_id,
                pack_name = v.pack_name,
                locality_id = v.locality_id,
                admin_id = COALESCE(v.admin_id, c.admin_id),
                price = v.price,
                is_archived = false,
                archived_at = NULL,
                last_import_batch_id = ${batchId}::uuid,
                updated_at = NOW()
              FROM UNNEST(
                ${uChunk.map((u) => u.customerId)}::uuid[],
                ${uChunk.map((u) => u.slNo)}::text[],
                ${uChunk.map((u) => u.userName)}::text[],
                ${uChunk.map((u) => u.normalizedName)}::text[],
                ${uChunk.map((u) => u.phNumber)}::text[],
                ${uChunk.map((u) => u.vc1)}::text[],
                ${uChunk.map((u) => u.vc2)}::text[],
                ${uChunk.map((u) => u.networkId)}::text[],
                ${uChunk.map((u) => u.packName)}::text[],
                ${uChunk.map((u) => u.localityId)}::uuid[],
                ${uChunk.map((u) => u.adminId)}::uuid[],
                ${uChunk.map((u) => u.price)}::numeric[]
              ) AS v(id, sl_no, user_name, normalized_name, ph_number, vc_1, vc_2, network_id, pack_name, locality_id, admin_id, price)
              WHERE c.id = v.id
            `;

            const activeMonth = getBillingCycleContext().activeBillingMonth;
            if (activeMonth) {
              await tx.$executeRaw`
                UPDATE customer_monthly_bills AS b
                SET
                  billed_amount = v.price,
                  status = CASE
                    WHEN v.price = 0 OR b.paid_amount >= v.price THEN 'PAID'::"MonthlyBillStatus"
                    WHEN b.paid_amount > 0 THEN 'PARTIAL'::"MonthlyBillStatus"
                    ELSE 'UNPAID'::"MonthlyBillStatus"
                  END,
                  updated_at = NOW()
                FROM UNNEST(
                  ${uChunk.map((u) => u.customerId)}::uuid[],
                  ${uChunk.map((u) => u.price)}::numeric[]
                ) AS v(id, price)
                WHERE b.customer_id = v.id
                  AND b.billing_month = ${activeMonth}
                  AND b.status NOT IN ('FROZEN', 'WAIVED')
              `;
            }
          }

          updated = activeUpdates.length;
        }

        // 6. Bulk link every locality from this upload to the selected Target Admin.
        if (batchMeta.targetAdminId && linkedLocalityIds.length > 0) {
          await tx.adminLocality.createMany({
            data: linkedLocalityIds.map((localityId) => ({
              adminId: batchMeta.targetAdminId!,
              localityId,
            })),
            skipDuplicates: true,
          });
        }

        const completed = await tx.customerImportBatch.update({
          where: { id: batchId },
          data: {
            status: ImportBatchStatus.COMPLETED,
            insertedCount: inserted,
            updatedCount: updated,
            archivedCount: archived,
            completedAt: new Date(),
          },
        });

        await recordAuditLog(
          {
            actorId: actor.id,
            actorRole: actor.role,
            entityType: 'CUSTOMER_IMPORT',
            entityId: batchId,
            action: `CONFIRM_IMPORT_${batchMeta.mode}`,
            newValues: {
              fileName: batchMeta.fileName,
              targetAdminId: batchMeta.targetAdminId,
              targetAdminName: batchMeta.targetAdmin?.name ?? null,
              totalRows: batchMeta.totalRows,
              insertedCount: inserted,
              updatedCount: updated,
              archivedCount: archived,
            },
          },
          tx,
        );

        return completed;
      },
      TX_OPTIONS.importConfirm,
    );

    invalidateBillingCycleCache();
    await ensureActiveMonthlyBills();

    return {
      batchId: result.id,
      mode: result.mode,
      status: result.status,
      targetAdmin: batchMeta.targetAdmin,
      totalRows: result.totalRows,
      successfulRecords: result.insertedCount + result.updatedCount,
      failedRecords: result.invalidRows,
      insertedCount: result.insertedCount,
      updatedCount: result.updatedCount,
      archivedCount: result.archivedCount,
      completedAt: result.completedAt,
    };
  } catch (err) {
    // Database-level UNIQUE(vc_number) serves as final race guard against concurrent commits.
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      throw new ConflictError(
        'Duplicate VC number conflict detected from a concurrent update or import. Please re-upload/preview to inspect conflicting rows.',
      );
    }
    throw err;
  }
}

export async function listImportBatches(
  actor: AuthUser,
  query: { page?: unknown; limit?: unknown },
) {
  const { page, limit, skip } = parsePagination(query);
  const where: Prisma.CustomerImportBatchWhereInput =
    actor.role === UserRole.ADMIN
      ? { OR: [{ targetAdminId: actor.id }, { uploadedById: actor.id }] }
      : {};

  const [items, total] = await Promise.all([
    prisma.customerImportBatch.findMany({
      where,
      skip,
      take: limit,
      orderBy: { createdAt: 'desc' },
      include: {
        uploadedBy: { select: { id: true, name: true, email: true } },
        targetAdmin: { select: { id: true, name: true, phone: true } },
        scopeLocality: { select: { id: true, name: true } },
      },
    }),
    prisma.customerImportBatch.count({ where }),
  ]);

  return { items, meta: buildPaginationMeta(page, limit, total) };
}

export async function getImportBatchById(actor: AuthUser, batchId: string) {
  const batch = await prisma.customerImportBatch.findUnique({
    where: { id: batchId },
    include: {
      uploadedBy: { select: { id: true, name: true, email: true } },
      targetAdmin: { select: { id: true, name: true, phone: true } },
      scopeLocality: { select: { id: true, name: true } },
    },
  });
  if (!batch) throw new NotFoundError('Import batch not found');
  if (actor.role === UserRole.ADMIN && batch.targetAdminId !== actor.id && batch.uploadedById !== actor.id) {
    throw new ForbiddenError('You do not have access to this import batch');
  }
  return batch;
}

export async function getImportBatchErrorReport(actor: AuthUser, batchId: string) {
  const batch = await prisma.customerImportBatch.findUnique({ where: { id: batchId } });
  if (!batch) throw new NotFoundError('Import batch not found');
  if (actor.role === UserRole.ADMIN && batch.targetAdminId !== actor.id && batch.uploadedById !== actor.id) {
    throw new ForbiddenError('You do not have access to this import error report');
  }

  // Reconstruct full row-level error list from customer_import_rows so capped summaryJson never drops errors.
  const errorRows = await prisma.customerImportRow.findMany({
    where: { batchId, errorsJson: { not: Prisma.DbNull } },
    orderBy: { excelRowNumber: 'asc' },
    select: { errorsJson: true },
  });

  const errors: RowValidationError[] = [];
  if (errorRows.length > 0) {
    for (const r of errorRows) {
      if (Array.isArray(r.errorsJson)) {
        errors.push(...(r.errorsJson as unknown as RowValidationError[]));
      }
    }
  } else {
    const summary = (batch.summaryJson ?? {}) as { errors?: RowValidationError[] };
    errors.push(...(summary.errors ?? []));
  }

  const buffer = await generateErrorReportBuffer(batch.fileName, errors);
  return { fileName: `error-report-${batch.id}.xlsx`, buffer };
}
