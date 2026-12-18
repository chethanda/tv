import { NextFunction, Request, Response } from 'express';
import { Prisma } from '@prisma/client';
import multer from 'multer';
import { logger } from '../config/logger';
import { AppError } from '../utils/errors';

export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction) {
  if (res.headersSent) {
    logger.error('Error occurred after HTTP response headers were already sent', {
      requestId: req.requestId,
      method: req.method,
      path: req.originalUrl?.split('?')[0] ?? req.path,
      error: err,
    });
    if (!res.writableEnded && !res.destroyed) {
      if (typeof res.destroy === 'function') {
        res.destroy(err instanceof Error ? err : undefined);
      } else {
        res.end();
      }
    }
    return;
  }

  // Clear any streaming Content-Type (e.g. image/png) set before a pre-flush stream failure so JSON errors serialize properly.
  if (typeof res.removeHeader === 'function') {
    res.removeHeader('Content-Type');
  }

  if (err instanceof AppError) {
    return res.status(err.statusCode).json({
      success: false,
      error: {
        code: err.code,
        message: err.message,
        ...(err.details !== undefined ? { details: err.details } : {}),
      },
    });
  }

  if (err instanceof multer.MulterError) {
    return res.status(400).json({
      success: false,
      error: {
        code: 'UPLOAD_ERROR',
        message: err.code === 'LIMIT_FILE_SIZE' ? 'Uploaded file exceeds maximum allowed size' : err.message,
      },
    });
  }

  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === 'P2002') {
      return res.status(409).json({
        success: false,
        error: {
          code: 'CONFLICT',
          message: 'A record with the same unique identifier already exists',
          details: err.meta,
        },
      });
    }
    if (err.code === 'P2025') {
      return res.status(404).json({
        success: false,
        error: {
          code: 'NOT_FOUND',
          message: 'Target record was not found',
        },
      });
    }
    if (err.code === 'P2024') {
      logger.warn('Prisma connection pool timeout', {
        requestId: req.requestId,
        prismaCode: err.code,
        statusCode: 503,
      });
      res.setHeader('Retry-After', '2');
      return res.status(503).json({
        success: false,
        error: {
          code: 'POOL_TIMEOUT',
          message: 'Database connection pool is busy, please try again shortly',
        },
      });
    }
    if (err.code === 'P2028') {
      logger.warn('Prisma interactive transaction timeout', {
        requestId: req.requestId,
        prismaCode: err.code,
        statusCode: 504,
      });
      return res.status(504).json({
        success: false,
        error: {
          code: 'TRANSACTION_TIMEOUT',
          message: 'Database transaction timed out before completion',
        },
      });
    }
    if (err.code === 'P2034') {
      return res.status(409).json({
        success: false,
        error: {
          code: 'TX_CONFLICT',
          message: 'Write conflict or deadlock occurred, please retry safely',
        },
      });
    }
    if (err.code === 'P1001' || err.code === 'P1002' || err.code === 'P1008' || err.code === 'P1017') {
      logger.error('Prisma database connectivity error', {
        requestId: req.requestId,
        prismaCode: err.code,
        statusCode: 503,
      });
      res.setHeader('Retry-After', '2');
      return res.status(503).json({
        success: false,
        error: {
          code: 'DB_UNAVAILABLE',
          message: 'Database connection temporarily unavailable, please try again',
        },
      });
    }
    if (err.code === 'P2010') {
      const pgCode = String((err.meta as { code?: unknown } | undefined)?.code ?? '');
      if (pgCode === '57014') {
        return res.status(504).json({
          success: false,
          error: {
            code: 'QUERY_TIMEOUT',
            message: 'Database query exceeded the maximum allowed execution time',
          },
        });
      }
      if (pgCode === '55P03') {
        return res.status(409).json({
          success: false,
          error: {
            code: 'LOCK_CONTENTION',
            message: 'Target records are temporarily locked by another operation, please retry',
          },
        });
      }
      if (pgCode === '53300') {
        res.setHeader('Retry-After', '3');
        return res.status(503).json({
          success: false,
          error: {
            code: 'DB_CONNECTION_LIMIT',
            message: 'Database connection limit reached, please try again shortly',
          },
        });
      }
    }
  }

  if (
    err instanceof Prisma.PrismaClientInitializationError ||
    err instanceof Prisma.PrismaClientRustPanicError
  ) {
    res.setHeader('Retry-After', '2');
    logger.error('Database engine/connectivity error', {
      requestId: req.requestId,
      statusCode: 503,
      error: err,
    });
    return res.status(503).json({
      success: false,
      error: {
        code: 'DB_UNAVAILABLE',
        message: 'Database service temporarily unavailable',
      },
    });
  }

  logger.error('Unhandled API error', {
    requestId: req.requestId,
    statusCode: 500,
    method: req.method,
    path: req.originalUrl?.split('?')[0] ?? req.path,
    error: err,
  });
  return res.status(500).json({
    success: false,
    error: {
      code: 'INTERNAL_ERROR',
      message: process.env.NODE_ENV === 'production' ? 'Internal server error' : String(err),
    },
  });
}
