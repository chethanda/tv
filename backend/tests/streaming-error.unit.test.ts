import { Readable } from 'stream';
import express from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { errorHandler } from '../src/middleware/errorHandler';
import { AppError } from '../src/utils/errors';

describe('Streaming error handling after headersSent', () => {
  it('does not write JSON error body or invoke next when res.headersSent is true', () => {
    const stderrSpy = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    try {
      const nextMock = vi.fn();
      const statusMock = vi.fn();
      const jsonMock = vi.fn();
      const destroyMock = vi.fn();

      const resMock: any = {
        headersSent: true,
        writableEnded: false,
        destroyed: false,
        status: statusMock,
        json: jsonMock,
        destroy: destroyMock,
        end: vi.fn(),
      };
      const reqMock: any = {
        requestId: 'req-stream-1',
        method: 'GET',
        originalUrl: '/api/payments/123/photo',
        path: '/api/payments/123/photo',
      };

      errorHandler(new Error('GCS connection dropped mid-stream'), reqMock, resMock, nextMock);

      expect(statusMock).not.toHaveBeenCalled();
      expect(jsonMock).not.toHaveBeenCalled();
      expect(nextMock).not.toHaveBeenCalled();
      expect(destroyMock).toHaveBeenCalledTimes(1);

      const logged = stderrSpy.mock.calls.map((c) => String(c[0])).join('');
      expect(logged).toContain('req-stream-1');
      expect(logged).toContain('after HTTP response headers were already sent');
    } finally {
      stderrSpy.mockRestore();
    }
  });

  it('preserves existing JSON error contracts when headersSent is false', () => {
    const nextMock = vi.fn();
    let sentStatus = 0;
    let sentBody: unknown;
    const resMock: any = {
      headersSent: false,
      status: (c: number) => {
        sentStatus = c;
        return resMock;
      },
      json: (b: unknown) => {
        sentBody = b;
        return resMock;
      },
    };
    const reqMock: any = { requestId: 'req-pre-1', method: 'GET', path: '/test' };

    errorHandler(new AppError('Invalid input', 400, 'BAD_INPUT'), reqMock, resMock, nextMock);

    expect(sentStatus).toBe(400);
    expect(sentBody).toEqual({
      success: false,
      error: { code: 'BAD_INPUT', message: 'Invalid input' },
    });
    expect(nextMock).not.toHaveBeenCalled();
  });

  it('handles mid-stream failures cleanly for payment photo & UPI QR streaming endpoints', async () => {
    const stderrSpy = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    try {
      const app = express();
      app.use((req, _res, next) => {
        req.requestId = 'req-stream-e2e';
        next();
      });

      const makeStreamRoute = (failAfterBytes: boolean) =>
        (_req: express.Request, res: express.Response, next: express.NextFunction) => {
          const stream = new Readable({
            read() {
              if (failAfterBytes) {
                this.push(Buffer.from('partial-png-header'));
                process.nextTick(() => this.destroy(new Error('Simulated GCS mid-stream failure')));
              } else {
                process.nextTick(() => this.destroy(new Error('Simulated stream open failure')));
              }
            },
          });
          res.setHeader('Content-Type', 'image/png');
          res.setHeader('Cache-Control', 'private, max-age=0, no-store');
          if (failAfterBytes) {
            res.flushHeaders();
          }
          stream.on('error', next);
          stream.pipe(res);
        };

      app.get('/api/payments/:id/photo', makeStreamRoute(true));
      app.get('/api/auth/upi-qr/:userId', makeStreamRoute(true));
      app.get('/api/payments/:id/photo-pre-error', makeStreamRoute(false));
      app.use(errorHandler);

      // Mid-stream error after headers flushed must terminate socket cleanly without crashing server
      await expect(request(app).get('/api/payments/p1/photo')).rejects.toThrow();
      await expect(request(app).get('/api/auth/upi-qr/u1')).rejects.toThrow();

      // Pre-header stream open error still returns structured 500 JSON cleanly
      const preErrRes = await request(app).get('/api/payments/p1/photo-pre-error');
      expect(preErrRes.status).toBe(500);
      expect(preErrRes.body.success).toBe(false);

      const stderrOutput = stderrSpy.mock.calls.map((c) => String(c[0])).join('');
      expect(stderrOutput).not.toContain('ERR_HTTP_HEADERS_SENT');
    } finally {
      stderrSpy.mockRestore();
    }
  });
});
