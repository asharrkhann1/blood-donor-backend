const http = require('node:http');

// Load .env natively in Node 20.12+ / 24 without crashing if absent
try {
  process.loadEnvFile();
} catch (err) {
  if (err.code !== 'ENOENT') {
    console.warn('[env] Failed to load .env:', err.message);
  }
}

const app = require('./app');

const PORT = Number(process.env.PORT) || 3000;
const server = http.createServer(app);

// Sensible HTTP timeouts to prevent hung sockets
server.requestTimeout = 30000;
server.headersTimeout = 35000;
server.keepAliveTimeout = 65000;

server.on('clientError', (err, socket) => {
  if (err.code === 'ECONNRESET' || !socket.writable) return;
  socket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
});

server.on('error', (err) => {
  console.error('[server] HTTP server error:', err);
});

// Keep process alive on transient unhandled errors; pair with PM2/systemd in production
process.on('unhandledRejection', (reason) => {
  console.error('[process] Unhandled rejection:', reason);
});

process.on('uncaughtException', (err) => {
  console.error('[process] Uncaught exception:', err);
});

function shutdown(signal) {
  console.log(`[server] ${signal} received, closing HTTP server...`);
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(1), 5000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

if (require.main === module) {
  server.listen(PORT, () => {
    console.log(`[server] Listening on http://localhost:${PORT}`);
  });
}

module.exports = { server, app };
