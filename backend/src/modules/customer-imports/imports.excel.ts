import ExcelJS from 'exceljs';
import { cleanOptionalString } from '../../utils/normalization';

export interface ParsedExcelRow {
  excelRowNumber: number;
  customerId: string | null;
  slNo: string | null;
  userName: string;
  phNumber: string;
  vcNumber1: string | null;
  vcNumber2: string | null;
  networkId: string | null;
  packName: string | null;
  locality: string;
  priceRaw: string;
  price: number | null;
  rawData: Record<string, unknown>;
}

export interface RowValidationError {
  excelRowNumber: number;
  column: string;
  invalidValue: string;
  title: string;
  message: string;
  suggestedCorrection: string;
  existingCustomer?: string;
}

const HEADER_ALIASES: Record<string, string> = {
  SL_NO: 'slNo',
  SLNO: 'slNo',
  'SL.NO': 'slNo',
  CUSTOMER_ID: 'customerId',
  USER_NAME: 'userName',
  USERNAME: 'userName',
  CUSTOMER_NAME: 'userName',
  PH_NUMBER: 'phNumber',
  PHONE_NUMBER: 'phNumber',
  PHONE: 'phNumber',
  VC_NUMBER_1: 'vcNumber1',
  VC_1: 'vcNumber1',
  VC_NUMBER_2: 'vcNumber2',
  VC_2: 'vcNumber2',
  NETWORK_ID: 'networkId',
  PACK_NAME: 'packName',
  PACKAGE: 'packName',
  LOCALITY: 'locality',
  PRICE: 'price',
};

const REQUIRED_FIELDS = ['userName', 'locality', 'price'];

export function cellValueToString(val: ExcelJS.CellValue): string {
  const clean = (s: string) => s.replace(/[\r\n\t]+/g, ' ').trim();
  if (val === null || val === undefined) return '';
  if (typeof val === 'string') return clean(val);
  if (typeof val === 'number' || typeof val === 'boolean') return clean(String(val));
  if (val instanceof Date) return val.toISOString();
  if (typeof val === 'object') {
    if ('text' in val && typeof val.text === 'string') return clean(val.text);
    if ('richText' in val && Array.isArray(val.richText)) {
      return clean(val.richText.map((r) => r.text).join(''));
    }
    if ('result' in val && val.result !== undefined && val.result !== null) {
      return clean(String(val.result));
    }
    if ('hyperlink' in val && 'text' in val) {
      return clean(String(val.text ?? ''));
    }
  }
  return clean(String(val));
}

export async function parseCustomerExcel(buffer: Buffer): Promise<{
  rows: ParsedExcelRow[];
  headerErrors: string[];
}> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer as unknown as ExcelJS.Buffer);

  const worksheet = workbook.worksheets[0];
  if (!worksheet) {
    return { rows: [], headerErrors: ['Workbook does not contain any worksheets'] };
  }

  const headerRow = worksheet.getRow(1);
  const colMap = new Map<number, string>();

  headerRow.eachCell({ includeEmpty: false }, (cell, colNumber) => {
    const rawHeader = cellValueToString(cell.value)
      .toUpperCase()
      .replace(/\s+/g, '_');
    const mapped = HEADER_ALIASES[rawHeader];
    if (mapped) {
      colMap.set(colNumber, mapped);
    }
  });

  const mappedFields = new Set(colMap.values());
  const headerErrors: string[] = [];
  for (const reqField of REQUIRED_FIELDS) {
    if (!mappedFields.has(reqField)) {
      const displayHeader =
        reqField === 'userName'
          ? 'USER_NAME'
          : reqField === 'locality'
            ? 'LOCALITY'
            : 'PRICE';
      headerErrors.push(`Missing required Excel column header: ${displayHeader}`);
    }
  }

  if (headerErrors.length > 0) {
    return { rows: [], headerErrors };
  }

  const rows: ParsedExcelRow[] = [];
  worksheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    if (rowNumber === 1) return;

    const record: Record<string, string> = {};
    colMap.forEach((field, colNumber) => {
      record[field] = cellValueToString(row.getCell(colNumber).value);
    });

    // Skip completely blank trailing rows
    const hasAnyValue = Object.values(record).some((v) => v.length > 0);
    if (!hasAnyValue) return;

    const priceRaw = record.price ?? '';
    const parsedPrice = priceRaw === '' ? NaN : Number(priceRaw.replace(/,/g, ''));
    const price = Number.isFinite(parsedPrice) && parsedPrice >= 0 ? Number(parsedPrice.toFixed(2)) : null;

    rows.push({
      excelRowNumber: rowNumber,
      customerId: cleanOptionalString(record.customerId),
      slNo: cleanOptionalString(record.slNo),
      userName: (record.userName ?? '').trim(),
      phNumber: (record.phNumber ?? '').trim(),
      vcNumber1: cleanOptionalString(record.vcNumber1),
      vcNumber2: cleanOptionalString(record.vcNumber2),
      networkId: cleanOptionalString(record.networkId),
      packName: cleanOptionalString(record.packName),
      locality: (record.locality ?? '').trim(),
      priceRaw,
      price,
      rawData: record,
    });
  });

  return { rows, headerErrors: [] };
}

export async function generateImportTemplateBuffer(): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Customers');

  ws.columns = [
    { header: 'SL_No', key: 'SL_No', width: 10 },
    { header: 'USER_NAME', key: 'USER_NAME', width: 24 },
    { header: 'PH_NUMBER', key: 'PH_NUMBER', width: 16 },
    { header: 'VC_NUMBER_1', key: 'VC_NUMBER_1', width: 18 },
    { header: 'VC_NUMBER_2', key: 'VC_NUMBER_2', width: 18 },
    { header: 'NETWORK_ID', key: 'NETWORK_ID', width: 16 },
    { header: 'PACK_NAME', key: 'PACK_NAME', width: 20 },
    { header: 'LOCALITY', key: 'LOCALITY', width: 20 },
    { header: 'PRICE', key: 'PRICE', width: 12 },
  ];

  ws.getRow(1).font = { bold: true };
  ws.addRow({
    SL_No: '1',
    USER_NAME: 'RAMESH KUMAR',
    PH_NUMBER: '9876543210',
    VC_NUMBER_1: 'T12345',
    VC_NUMBER_2: 'T12345',
    NETWORK_ID: 'NET001',
    PACK_NAME: 'HD FAMILY PACK',
    LOCALITY: 'ARCH_ROAD',
    PRICE: 350,
  });

  const buffer = await wb.xlsx.writeBuffer();
  return Buffer.from(buffer);
}

export async function generateErrorReportBuffer(
  batchFileName: string,
  errors: RowValidationError[],
): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Import Errors');

  ws.columns = [
    { header: 'Excel Row', key: 'excelRowNumber', width: 12 },
    { header: 'Column Name', key: 'column', width: 18 },
    { header: 'Invalid Value', key: 'invalidValue', width: 22 },
    { header: 'Error Title', key: 'title', width: 28 },
    { header: 'Error Description', key: 'message', width: 48 },
    { header: 'Existing Customer', key: 'existingCustomer', width: 24 },
    { header: 'Suggested Correction', key: 'suggestedCorrection', width: 42 },
  ];

  ws.getRow(1).font = { bold: true };
  for (const err of errors) {
    ws.addRow({
      excelRowNumber: err.excelRowNumber,
      column: err.column,
      invalidValue: err.invalidValue,
      title: err.title,
      message: err.message,
      existingCustomer: err.existingCustomer ?? '',
      suggestedCorrection: err.suggestedCorrection,
    });
  }

  const infoSheet = wb.addWorksheet('Batch Info');
  infoSheet.addRow(['Source File', batchFileName]);
  infoSheet.addRow(['Total Errors', errors.length]);
  infoSheet.addRow(['Generated At', new Date().toISOString()]);

  const buffer = await wb.xlsx.writeBuffer();
  return Buffer.from(buffer);
}
