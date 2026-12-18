import { NextFunction, Request, Response } from 'express';
import { sendSuccess } from '../../utils/apiResponse';
import * as paymentsService from './payments.service';

export async function create(req: Request, res: Response, next: NextFunction) {
  try {
    const payment = await paymentsService.recordPayment(req.user!, req.body, req.file);
    return sendSuccess(res, payment, 'Payment recorded successfully', 201);
  } catch (err) {
    next(err);
  }
}

export async function getPhoto(req: Request, res: Response, next: NextFunction) {
  try {
    const wantsSignedUrl = req.query.format === 'signed-url';
    const result = await paymentsService.getPaymentReceiptPhoto(req.user!, String(req.params.id), {
      signedUrl: wantsSignedUrl,
    });
    if (result.kind === 'signed-url') {
      return sendSuccess(res, { signedUrl: result.signedUrl });
    }
    res.setHeader('Content-Type', result.contentType);
    res.setHeader('Cache-Control', 'private, max-age=0, no-store');
    result.stream.on('error', next);
    return result.stream.pipe(res);
  } catch (err) {
    next(err);
  }
}

export async function reverse(req: Request, res: Response, next: NextFunction) {
  try {
    const result = await paymentsService.reversePayment(
      req.user!,
      String(req.params.id),
      req.body.reason,
    );
    return sendSuccess(res, result, 'Payment reversed successfully');
  } catch (err) {
    next(err);
  }
}

export async function getUpiInfo(req: Request, res: Response, next: NextFunction) {
  try {
    const customerId = typeof req.query.customerId === 'string' ? req.query.customerId : undefined;
    const info = await paymentsService.getPaymentUpiInfo(req.user!, customerId);
    return sendSuccess(res, info);
  } catch (err) {
    next(err);
  }
}

export async function list(req: Request, res: Response, next: NextFunction) {
  try {
    const result = await paymentsService.listPayments(
      req.user!,
      req.query as Record<string, any>,
    );
    return sendSuccess(res, result.items, undefined, 200, result.meta);
  } catch (err) {
    next(err);
  }
}
