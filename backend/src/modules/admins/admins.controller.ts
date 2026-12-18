import { NextFunction, Request, Response } from 'express';
import { sendSuccess } from '../../utils/apiResponse';
import * as adminsService from './admins.service';

export async function list(req: Request, res: Response, next: NextFunction) {
  try {
    const result = await adminsService.listAdmins(req.query as Record<string, string>);
    return sendSuccess(res, result.items, undefined, 200, result.meta);
  } catch (err) {
    next(err);
  }
}

export async function getById(req: Request, res: Response, next: NextFunction) {
  try {
    const admin = await adminsService.getAdminById(String(req.params.id));
    return sendSuccess(res, admin);
  } catch (err) {
    next(err);
  }
}

export async function create(req: Request, res: Response, next: NextFunction) {
  try {
    const admin = await adminsService.createAdmin(req.body, req.user!.id);
    return sendSuccess(res, admin, 'Admin created successfully', 201);
  } catch (err) {
    next(err);
  }
}

export async function update(req: Request, res: Response, next: NextFunction) {
  try {
    const admin = await adminsService.updateAdmin(String(req.params.id), req.body, req.user!.id);
    return sendSuccess(res, admin, 'Admin updated successfully');
  } catch (err) {
    next(err);
  }
}

export async function toggleStatus(req: Request, res: Response, next: NextFunction) {
  try {
    const admin = await adminsService.toggleAdminStatus(
      String(req.params.id),
      req.body.isActive,
      req.user!.id,
    );
    return sendSuccess(res, admin, `Admin ${req.body.isActive ? 'activated' : 'deactivated'} successfully`);
  } catch (err) {
    next(err);
  }
}

export async function assignLocalities(req: Request, res: Response, next: NextFunction) {
  try {
    const result = await adminsService.assignAdminLocalities(
      String(req.params.id),
      req.body.localityIds,
      req.body.allowSharedLocalities,
      req.user!.id,
    );
    return sendSuccess(res, result, 'Admin localities updated successfully');
  } catch (err) {
    next(err);
  }
}
