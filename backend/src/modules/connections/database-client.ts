import mysql from 'mysql2/promise';
import { Pool, types as pgTypes } from 'pg';
import { Client as SshClient } from 'ssh2';
import { createConnection, createServer, type Socket } from 'node:net';
import { checkServerIdentity } from 'node:tls';
import { timingSafeEqual } from 'node:crypto';
import { reachableHost } from './network';
import { ConnectionError, recordConnectionCheck, requireDbConnection, validateDbInput, type DbConnectionInput } from './connections.service';

// Temporal and binary PostgreSQL values are returned as the server's text so the browser
// shows them exactly and generated UPDATE/DELETE statements match them without time-zone drift.
const RAW_PG_TYPES = new Set([
  1082, 1083, 1114, 1184, 1186, 1266, // date, time, timestamp, timestamptz, interval, timetz
  1182, 1183, 1115, 1185, 1187, 1270, // their arrays
  17, 1001, // bytea (hex text "\\x..."), bytea[]
]);
const pgTypeParsers = {
  getTypeParser: ((oid: number, format?: 'text' | 'binary') =>
    RAW_PG_TYPES.has(oid) ? (value: string) => value : pgTypes.getTypeParser(oid, format as 'text')) as typeof pgTypes.getTypeParser,
};

type Session = { engine: DbConnectionInput['engine']; mysqlConn?: mysql.Connection; pgPool?: Pool };

async function openTunnel(config: DbConnectionInput, sshHost: string) {
  const ssh = config.ssh!;
  const client = new SshClient();
  const sockets = new Set<Socket>();
  let tunnelError: Error | undefined;
  const server = createServer((socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => socket.destroy());
    if (tunnelError) { socket.destroy(tunnelError); return; }
    try {
      client.forwardOut('127.0.0.1', 0, config.host, config.port, (error, channel) => {
        if (error) { socket.destroy(error); return; }
        if (socket.destroyed) { channel.destroy(); return; }
        channel.on('error', (error: Error) => socket.destroy(error));
        socket.on('close', () => channel.destroy());
        socket.pipe(channel).pipe(socket);
      });
    } catch (error) {
      socket.destroy(error instanceof Error ? error : new Error('SSH forwarding failed.'));
    }
  });
  const close = () => {
    for (const socket of sockets) socket.destroy();
    server.close();
    client.end();
  };
  client.on('close', () => {
    tunnelError ??= new Error('SSH tunnel closed.');
    for (const socket of sockets) socket.destroy(tunnelError);
    server.close();
  });
  try {
    await new Promise<void>((resolve, reject) => {
      client.once('ready', resolve);
      client.once('close', () => reject(new Error('SSH connection closed before it was ready.')));
      client.on('error', (error: Error) => {
        tunnelError = error;
        for (const socket of sockets) socket.destroy(error);
        reject(error);
      });
      const expected = Buffer.from(ssh.hostFingerprint.slice(7), 'base64');
      client.connect({
        host: sshHost, port: ssh.port, username: ssh.username,
        password: ssh.password, privateKey: ssh.privateKey, passphrase: ssh.passphrase,
        readyTimeout: 10000, keepaliveInterval: 10000, keepaliveCountMax: 2,
        hostHash: 'sha256',
        hostVerifier: (hash: string) => {
          const actual = Buffer.from(hash, 'hex');
          return actual.length === expected.length && timingSafeEqual(actual, expected);
        },
      });
    });
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    const address = server.address();
    if (tunnelError) throw tunnelError;
    if (!address || typeof address === 'string') throw new Error('Unable to open SSH forwarding port.');
    return { host: '127.0.0.1', port: address.port, close };
  } catch (error) {
    close();
    throw error;
  }
}

function safeError(error: unknown, config: DbConnectionInput): ConnectionError {
  let message = error instanceof Error ? error.message : 'Database connection failed.';
  for (const secret of [config.password, config.ssh?.password, config.ssh?.privateKey, config.ssh?.passphrase]) {
    if (secret) message = message.split(secret).join('[redacted]');
  }
  return new ConnectionError(message.slice(0, 1000), 502);
}

export async function withDatabase<T>(config: DbConnectionInput & { environment_id: string }, fn: (session: Session) => Promise<T>, databaseName?: string): Promise<T> {
  // Behind a tunnel, the database is on the network of the SSH server: only that one is reached from here.
  const host = await reachableHost(config.environment_id, config.ssh ? config.ssh.host : config.host);
  let tunnel: Awaited<ReturnType<typeof openTunnel>> | undefined;
  let mysqlConn: mysql.Connection | undefined;
  let pgPool: Pool | undefined;
  let socket: Socket | undefined;
  try {
    if (config.ssh) tunnel = await openTunnel(config, host);
    const target = tunnel ?? { host, port: config.port };
    const ssl = config.tls === 'verify' ? {
      rejectUnauthorized: true, ...(config.ca ? { ca: config.ca } : {}),
      servername: config.host, checkServerIdentity: (_hostname: string, cert: Parameters<typeof checkServerIdentity>[1]) => checkServerIdentity(config.host, cert),
    } : undefined;
    if (config.engine === 'mysql') {
      mysqlConn = await mysql.createConnection({
        host: config.host, port: config.port, user: config.username, password: config.password,
        database: databaseName || config.default_database || undefined,
        connectTimeout: 10000, multipleStatements: false,
        // Dates as the server's text, like PostgreSQL: no time-zone conversion on read or round-trip.
        dateStrings: true, supportBigNumbers: true, bigNumberStrings: true,
        ssl: ssl ? { ...ssl, verifyIdentity: true } : undefined,
        stream: () => {
          socket = createConnection(target.port, target.host);
          socket.setTimeout(30000, () => socket?.destroy(new Error('Database operation timed out.')));
          return socket;
        },
      });
      return await fn({ engine: config.engine, mysqlConn });
    }

    pgPool = new Pool({
      host: target.host, port: target.port, user: config.username, password: config.password,
      database: databaseName || config.default_database || 'postgres',
      max: 1, connectionTimeoutMillis: 10000, idleTimeoutMillis: 10000,
      statement_timeout: 30000, query_timeout: 30000, ssl,
      application_name: 'serverhub', types: pgTypeParsers,
    });
    // An idle-client error (e.g. server restart, SSH tunnel drop) must not crash the process.
    pgPool.on('error', () => undefined);
    return await fn({ engine: config.engine, pgPool });
  } catch (error) {
    throw safeError(error, config);
  } finally {
    try {
      if (mysqlConn) await mysqlConn.end();
      if (pgPool) await pgPool.end();
    } finally {
      socket?.destroy();
      tunnel?.close();
    }
  }
}

export async function testDatabaseConnection(environmentId: string, dbId?: string, draft?: unknown): Promise<{ reachable: true; durationMs: number }> {
  const connection = dbId ? await requireDbConnection(dbId, environmentId) : null;
  const hasDraft = draft !== undefined && (typeof draft !== 'object' || draft === null || Array.isArray(draft) || Object.keys(draft).length > 0);
  const config = hasDraft || !connection ? validateDbInput(draft, connection ?? undefined) : connection;
  const started = Date.now();
  try {
    await withDatabase({ ...config, environment_id: environmentId }, async ({ engine, mysqlConn, pgPool }) => {
      if (engine === 'mysql') await mysqlConn!.query('SELECT 1');
      else await pgPool!.query('SELECT 1');
    });
    if (connection && !hasDraft) recordConnectionCheck(connection, true, null);
    return { reachable: true, durationMs: Date.now() - started };
  } catch (error) {
    if (connection && !hasDraft) recordConnectionCheck(connection, false, error instanceof Error ? error.message : 'Connection failed.');
    throw error;
  }
}
