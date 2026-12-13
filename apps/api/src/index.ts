import { Hono } from 'hono';
import { cors } from 'hono/cors';
import type { AppEnv } from './env';
import { demoSession, requestContext } from './middleware/context';
import { bookingRoutes } from './modules/booking/routes';
import { paymentRoutes } from './modules/payments/routes';
import { publicRoutes } from './modules/public/routes';

const app = new Hono<AppEnv>();

app.use('*', requestContext);
app.get('/health', (c) =>
  c.json({ ok: true, backend: c.env?.DATA_BACKEND ?? 'memory', environment: c.env?.ENVIRONMENT ?? 'development' }),
);

app.use('/api/*', demoSession);
app.route('/api/v1', bookingRoutes);
app.route('/api/v1', paymentRoutes);

app.use('/public/*', cors({ origin: '*', allowHeaders: ['content-type', 'idempotency-key'] }));
app.route('/public/v1', publicRoutes);

app.onError((err, c) => {
  console.error(JSON.stringify({ level: 'error', requestId: c.get('requestId'), message: err.message, stack: err.stack }));
  return c.json({ error: 'internal_error', requestId: c.get('requestId') }, 500);
});

export default app;
