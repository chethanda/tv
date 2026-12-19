import { NextFunction, Request, Response } from 'express';
import { sendSuccess } from '../../utils/apiResponse';
import * as handoversService from './handovers.service';

export async function summary(req: Request, res: Response, next: NextFunction) {
  try {
    const data = await handoversService.getHandoverSummary(
      req.user!,
      req.query as Record<string, string>,
    );
    return sendSuccess(res, data);
  } catch (err) {
    next(err);
  }
}

export async function list(req: Request, res: Response, next: NextFunction) {
  try {
    const result = await handoversService.listHandovers(
      req.user!,
      req.query as Record<string, string>,
    );
    return sendSuccess(res, result.items, undefined, 200, result.meta);
  } catch (err) {
    next(err);
  }
}

export async function submit(req: Request, res: Response, next: NextFunction) {
  try {
    const result = await handoversService.submitHandover(req.user!, req.body);
    return sendSuccess(res, result, 'Handover submitted for Admin confirmation', 201);
  } catch (err) {
    next(err);
  }
}

export async function review(req: Request, res: Response, next: NextFunction) {
  try {
    const result = await handoversService.reviewHandover(
      req.user!,
      String(req.params.id),
      req.body,
    );
    const msg =
      req.body.action === 'CONFIRM'
        ? 'Handover receipt confirmed'
        : 'Handover request rejected';
    return sendSuccess(res, result, msg);
  } catch (err) {
    next(err);
  }
}
