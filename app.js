const express = require('express');
const adminRouter = require('./modules/admin/route.controller');
const donorsRouter = require('./modules/donors/route.controller');
const requestsRouter = require('./modules/requests/route.controller');
const connectionsRouter = require('./modules/connections/route.controller');
const messagesRouter = require('./modules/messages/route.controller');
const chatRouter = require('./modules/chat/route.controller');

const app = express();

app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, PUT, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }
  return next();
});

app.use(express.json({ limit: '5mb' }));
app.use(express.urlencoded({ extended: true, limit: '5mb' }));

app.get('/health', (req, res) => {
  res.json({ ok: true, uptime: Math.floor(process.uptime()) });
});

app.use('/api/admin', adminRouter);
app.use('/api/donors', donorsRouter);
app.use('/api/requests/:id/messages', messagesRouter);
app.use('/api/requests', requestsRouter);
app.use('/api/connections', connectionsRouter);

app.use((req, res) => {
  res.status(404).json({ error: 'Route not found' });
});

app.use((err, req, res, next) => {
  if (res.headersSent) {
    return next(err);
  }

  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Invalid JSON payload' });
  }

  if (err.type === 'entity.too.large') {
    return res.status(413).json({ error: 'Payload too large' });
  }

  const status = Number.isInteger(err.statusCode || err.status)
    ? err.statusCode || err.status
    : 500;

  if (status >= 500) {
    console.error('[error]', err);
  }

  const message =
    status >= 500 && process.env.NODE_ENV === 'production'
      ? 'Internal server error'
      : err.message || 'Internal server error';

  return res.status(status).json({ error: message });
});

module.exports = app;
