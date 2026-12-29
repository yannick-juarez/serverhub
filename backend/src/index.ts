import http from 'http';
import { app } from './app';
import { config } from './config/env';
import { setupWebSocketServer } from './middleware/websocket';
import { startRemoteFileRefresh } from './modules/files/remote-files.service';
import { checkRemoteFilePath } from './modules/files/files.service';
import { warmStorageCache } from './modules/monitoring/storage.service';
import { startMetricsSampler } from './modules/monitoring/metrics.service';
import { startTaskAutomations } from './modules/graphs/graphs.automations';
import { startGraphSchedules } from './modules/graphs/graphs.runs';

const server = http.createServer(app);
const stopRemoteRefresh = startRemoteFileRefresh(checkRemoteFilePath);
const stopMetricsSampler = startMetricsSampler();
const stopTaskAutomations = startTaskAutomations();
const stopGraphSchedules = startGraphSchedules();

// Setup WebSocket server
setupWebSocketServer(server);

server.listen(config.port, () => {
  console.log(`[ServerHub] Running on http://localhost:${config.port} (${config.nodeEnv})`);
  // Disk scans take tens of seconds: run them at low priority shortly after start-up so Monitoring > Storage opens at once.
  setTimeout(() => void warmStorageCache(), 20_000).unref();
});

server.on('error', (err) => {
  console.error('[ServerHub] Server error:', err);
  process.exit(1);
});

process.on('SIGTERM', () => {
  console.log('[ServerHub] SIGTERM received – shutting down gracefully');
  stopRemoteRefresh();
  stopMetricsSampler();
  stopTaskAutomations();
  stopGraphSchedules();
  server.close(() => process.exit(0));
});
