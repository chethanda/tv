import { NextFunction, Request, Response } from 'express';
import { sendSuccess } from '../../utils/apiResponse';
import * as customersService from './customers.service';

export async function groupedByLocality(req: Request, res: Response, next: NextFunction) {
  try {
    const items = await customersService.getCustomersGroupedByLocality(
      req.user!,
      req.query as Record<string, string>,
    );
    return sendSuccess(res, items);
  } catch (err) {
    next(err);
  }
}

export async function list(req: Request, res: Response, next: NextFunction) {
  try {
    const result = await customersService.listCustomers(
      req.user!,
      req.query as Record<string, any>,
    );
    return sendSuccess(res, result.items, undefined, 200, result.meta);
  } catch (err) {
    next(err);
  }
}

export async function getById(req: Request, res: Response, next: NextFunction) {
  try {
    const customer = await customersService.getCustomerById(
      req.user!,
      String(req.params.id),
      req.query as Record<string, string>,
    );
    return sendSuccess(res, customer);
  } catch (err) {
    next(err);
  }
}

export async function create(req: Request, res: Response, next: NextFunction) {
  try {
    const customer = await customersService.createCustomer(req.user!, req.body);
    return sendSuccess(res, customer, 'Customer created successfully', 201);
  } catch (err) {
    next(err);
  }
}

export async function update(req: Request, res: Response, next: NextFunction) {
  try {
    const customer = await customersService.updateCustomer(
      req.user!,
      String(req.params.id),
      req.body,
    );
    return sendSuccess(res, customer, 'Customer updated successfully');
  } catch (err) {
    next(err);
  }
}

export async function auditHistory(req: Request, res: Response, next: NextFunction) {
  try {
    const logs = await customersService.getCustomerAuditHistory(
      req.user!,
      String(req.params.id),
    );
    return sendSuccess(res, logs);
  } catch (err) {
    next(err);
  }
}

export async function freeze(req: Request, res: Response, next: NextFunction) {
  try {
    const result = await customersService.freezeCustomer(
      req.user!,
      String(req.params.id),
      req.body?.reason,
    );
    return sendSuccess(res, result, 'Customer frozen successfully');
  } catch (err) {
    next(err);
  }
}

export async function unfreeze(req: Request, res: Response, next: NextFunction) {
  try {
    const result = await customersService.unfreezeCustomer(req.user!, String(req.params.id));
    return sendSuccess(res, result, 'Customer unfrozen and billing resumed');
  } catch (err) {
    next(err);
  }
}

export async function removeConnection(req: Request, res: Response, next: NextFunction) {
  try {
    const result = await customersService.removeCustomerConnection(
      req.user!,
      String(req.params.id),
      req.body?.reason,
    );
    return sendSuccess(res, result, 'Customer connection removed and VC freed');
  } catch (err) {
    next(err);
  }
}

export async function restoreConnection(req: Request, res: Response, next: NextFunction) {
  try {
    const result = await customersService.restoreCustomerConnection(
      req.user!,
      String(req.params.id),
    );
    return sendSuccess(res, result, 'Customer connection restored successfully');
  } catch (err) {
    next(err);
  }
}
