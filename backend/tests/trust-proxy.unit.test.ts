import express from 'express';
import rateLimit from 'express-rate-limit';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';

function createProxyTestApp(trustProxyHops: number, maxPerWindow: number) {
  const app = express();
  app.set('trust proxy', trustProxyHops);

  const limiter = rateLimit({
    windowMs: 60_000,
    max: maxPerWindow,
    standardHeaders: true,
    legacyHeaders: false,
    message: { success: false, error: { code: 'RATE_LIMITED', message: 'Too many requests' } },
  });

  app.get('/probe', limiter, (req, res) => {
    res.json({ ip: req.ip, ips: req.ips });
  });

  return app;
}

describe('Express trust proxy & Cloud Run rate-limit IP resolution', () => {
  it('resolves real client IP on 1-hop Cloud Run GFE without express-rate-limit validation errors', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const app = createProxyTestApp(1, 5);
      const res = await request(app)
        .get('/probe')
        .set('X-Forwarded-For', '203.0.113.10');

      expect(res.status).toBe(200);
      expect(res.body.ip).toBe('203.0.113.10');
      expect(errorSpy).not.toHaveBeenCalled();
      expect(warnSpy).not.toHaveBeenCalled();
    } finally {
      errorSpy.mockRestore();
      warnSpy.mockRestore();
    }
  });

  it('prevents rate-limit bypass via spoofed leftmost X-Forwarded-For headers', async () => {
    const app = createProxyTestApp(1, 2);

    // Same real client IP (203.0.113.50) spoofing different leftmost XFF entries behind 1 GFE hop
    const r1 = await request(app).get('/probe').set('X-Forwarded-For', '10.0.0.1, 203.0.113.50');
    const r2 = await request(app).get('/probe').set('X-Forwarded-For', '192.168.1.99, 203.0.113.50');
    const r3 = await request(app).get('/probe').set('X-Forwarded-For', '8.8.8.8, 203.0.113.50');

    expect(r1.status).toBe(200);
    expect(r1.body.ip).toBe('203.0.113.50');
    expect(r2.status).toBe(200);
    expect(r2.body.ip).toBe('203.0.113.50');
    expect(r3.status).toBe(429);
  });

  it('tracks separate Cloud Run users independently instead of sharing one bucket', async () => {
    const app = createProxyTestApp(1, 1);

    const userA1 = await request(app).get('/probe').set('X-Forwarded-For', '198.51.100.1');
    const userB1 = await request(app).get('/probe').set('X-Forwarded-For', '198.51.100.2');
    const userA2 = await request(app).get('/probe').set('X-Forwarded-For', '198.51.100.1');

    expect(userA1.status).toBe(200);
    expect(userB1.status).toBe(200);
    expect(userA2.status).toBe(429);
  });

  it('supports 2-hop External Application Load Balancer + Cloud Run chain without trusting spoofed headers', async () => {
    const app = createProxyTestApp(2, 2);

    const res = await request(app)
      .get('/probe')
      .set('X-Forwarded-For', '1.1.1.1, 203.0.113.77, 35.191.0.10');

    expect(res.status).toBe(200);
    expect(res.body.ip).toBe('203.0.113.77');
  });
});
