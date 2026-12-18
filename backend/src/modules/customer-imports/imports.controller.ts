import { NextFunction, Request, Response } from 'express';
import { sendSuccess } from '../../utils/apiResponse';
import { BadRequestError } from '../../utils/errors';
import { generateImportTemplateBuffer } from './imports.excel';
import { previewImportSchema } from './imports.schema';
import * as importsService from './imports.service';

export async function downloadTemplate(_req: Request, res: Response, next: NextFunction) {
  try {
    const buffer = await generateImportTemplateBuffer();
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader('Content-Disposition', 'attachment; filename="customer_import_template.xlsx"');
    return res.send(buffer);
  } catch (err) {
    next(err);
  }
}

export async function preview(req: Request, res: Response, next: NextFunction) {
  try {
    if (!req.file) {
      throw new BadRequestError('Excel file (.xlsx) is required');
    }
    const parsed = previewImportSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new BadRequestError('Invalid import parameters', parsed.error.flatten().fieldErrors);
    }

    const result = await importsService.previewCustomerImport(req.user!, req.file, parsed.data);
    return sendSuccess(res, result, 'Excel preview processed');
  } catch (err) {
    next(err);
  }
}

export async function confirm(req: Request, res: Response, next: NextFunction) {
  try {
    const result = await importsService.confirmCustomerImport(req.user!, String(req.params.batchId));
    return sendSuccess(res, result, 'Customer import completed successfully');
  } catch (err) {
    next(err);
  }
}

export async function listBatches(req: Request, res: Response, next: NextFunction) {
  try {
    const result = await importsService.listImportBatches(
      req.user!,
      req.query as Record<string, string>,
    );
    return sendSuccess(res, result.items, undefined, 200, result.meta);
  } catch (err) {
    next(err);
  }
}

export async function getBatch(req: Request, res: Response, next: NextFunction) {
  try {
    const batch = await importsService.getImportBatchById(req.user!, String(req.params.batchId));
    return sendSuccess(res, batch);
  } catch (err) {
    next(err);
  }
}

export async function downloadErrorReport(req: Request, res: Response, next: NextFunction) {
  try {
    const { fileName, buffer } = await importsService.getImportBatchErrorReport(
      req.user!,
      String(req.params.batchId),
    );
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    return res.send(buffer);
  } catch (err) {
    next(err);
  }
}
