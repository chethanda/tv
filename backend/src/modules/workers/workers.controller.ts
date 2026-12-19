import { NextFunction, Request, Response } from 'express';
import { sendSuccess } from '../../utils/apiResponse';
import * as workersService from './workers.service';

export async function list(req: Request, res: Response, next: NextFunction) {
  try {
    const result = await workersService.listWorkers(req.user!, req.query as Record<string, string>);
    return sendSuccess(res, result.items, undefined, 200, result.meta);
  } catch (err) {
    next(err);
  }
}

export async function getById(req: Request, res: Response, next: NextFunction) {
  try {
    const worker = await workersService.getWorkerById(req.user!, String(req.params.id));
    return sendSuccess(res, worker);
  } catch (err) {
    next(err);
  }
}

export async function create(req: Request, res: Response, next: NextFunction) {
  try {
    const worker = await workersService.createWorker(req.user!, req.body);
    return sendSuccess(res, worker, 'Worker created successfully', 201);
  } catch (err) {
    next(err);
  }
}

export async function update(req: Request, res: Response, next: NextFunction) {
  try {
    const worker = await workersService.updateWorker(req.user!, String(req.params.id), req.body);
    return sendSuccess(res, worker, 'Worker updated successfully');
  } catch (err) {
    next(err);
  }
}

export async function toggleStatus(req: Request, res: Response, next: NextFunction) {
  try {
    const worker = await workersService.toggleWorkerStatus(
      req.user!,
      String(req.params.id),
      req.body.isActive,
    );
    return sendSuccess(res, worker, `Worker ${req.body.isActive ? 'activated' : 'deactivated'} successfully`);
  } catch (err) {
    next(err);
  }
}

export async function resetPassword(req: Request, res: Response, next: NextFunction) {
  try {
    await workersService.resetWorkerPassword(req.user!, String(req.params.id), req.body.newPassword);
    return sendSuccess(res, null, 'Worker password reset successfully');
  } catch (err) {
    next(err);
  }
}

export async function assignLocalities(req: Request, res: Response, next: NextFunction) {
  try {
    const result = await workersService.assignWorkerLocalities(
      req.user!,
      String(req.params.id),
      req.body.localityIds,
    );
    return sendSuccess(res, result, 'Worker localities updated successfully');
  } catch (err) {
    next(err);
  }
}

export async function removeLocality(req: Request, res: Response, next: NextFunction) {
  try {
    const result = await workersService.removeWorkerLocality(
      req.user!,
      String(req.params.id),
      String(req.params.localityId),
    );
    return sendSuccess(res, result, 'Assigned locality removed from worker');
  } catch (err) {
    next(err);
  }
}
