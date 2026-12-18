import { NextFunction, Request, Response } from 'express';
import { sendSuccess } from '../../utils/apiResponse';
import * as localitiesService from './localities.service';

export async function listAreas(_req: Request, res: Response, next: NextFunction) {
  try {
    const areas = await localitiesService.listAreas();
    return sendSuccess(res, areas);
  } catch (err) {
    next(err);
  }
}

export async function createArea(req: Request, res: Response, next: NextFunction) {
  try {
    const area = await localitiesService.createArea(req.body.name, req.user!);
    return sendSuccess(res, area, 'Area created successfully', 201);
  } catch (err) {
    next(err);
  }
}

export async function list(req: Request, res: Response, next: NextFunction) {
  try {
    const items = await localitiesService.listLocalities(
      req.user!,
      req.query as Record<string, string>,
    );
    return sendSuccess(res, items);
  } catch (err) {
    next(err);
  }
}

export async function create(req: Request, res: Response, next: NextFunction) {
  try {
    const locality = await localitiesService.createLocality(req.body, req.user!);
    return sendSuccess(res, locality, 'Locality created successfully', 201);
  } catch (err) {
    next(err);
  }
}

export async function update(req: Request, res: Response, next: NextFunction) {
  try {
    const locality = await localitiesService.updateLocality(
      String(req.params.id),
      req.body,
      req.user!,
    );
    return sendSuccess(res, locality, 'Locality updated successfully');
  } catch (err) {
    next(err);
  }
}

export async function toggleStatus(req: Request, res: Response, next: NextFunction) {
  try {
    const locality = await localitiesService.toggleLocalityStatus(
      String(req.params.id),
      req.body.isActive,
      req.user!,
    );
    return sendSuccess(
      res,
      locality,
      `Locality ${req.body.isActive ? 'activated' : 'deactivated'} successfully`,
    );
  } catch (err) {
    next(err);
  }
}
