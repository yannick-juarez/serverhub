import { constants, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs/promises';
import { isIP } from 'node:net';
import path from 'node:path';
import { Readable, type Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { checkServerIdentity, type TLSSocket } from 'node:tls';
import { Client as FtpClient, FTPError, type FileInfo } from 'basic-ftp';
import { Client as SshClient, type SFTPWrapper, type Stats } from 'ssh2';
import { ConnectionError } from './connections.service';
import type { FileSource, FileSourceConfig } from './file-sources';
import { reachableHost } from './network';

/** One logged-in connection to an FTP, FTPS or SFTP server. Paths are absolute, on that server. */
export interface FileSession {
  /** The folder the account logs into. */
  readonly home: string;
  readonly closed: boolean;
  /** Entries whose name could not be a file name here ("..", "a/b") are left out: a server must not choose local paths. */
  list(folder: string): Promise<RemoteEntry[]>;
  stat(target: string): Promise<RemoteEntry | null>;
  download(target: string, destination: Writable): Promise<void>;
  /** Writes a local file at `target`, replacing what is there. */
  upload(localFile: string, target: string): Promise<void>;
  mkdir(folder: string): Promise<void>;
  rename(from: string, to: string): Promise<void>;
  removeFile(target: string): Promise<void>;
  removeFolder(folder: string): Promise<void>;
  chmod(target: string, mode: number): Promise<void>;
  ping(): Promise<void>;
  close(): void;
}
export type RemoteEntry = {
  name: string; isDirectory: boolean; isLink: boolean; size: number;
  /** ISO date, or empty when the server does not tell. */
  modified: string;
  /** "755", or "---" when the server does not tell. */
  permissions: string;
};
type Target = FileSourceConfig & { environmentId: string };

const TIMEOUT = 30_000;
const LOGIN_TIMEOUT = 15_000;
const safeName = (name: string) => name !== '' && name !== '.' && name !== '..' && !/[/\x00-\x1f\x7f]/.test(name);
const octal = (mode: number) => (mode & 0o777).toString(8).padStart(3, '0');

/** Rejects when the server stays silent, and drops the session: its state is unknown from there. */
async function withTimeout<T>(operation: Promise<T>, onTimeout: () => void, delay = TIMEOUT): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([operation, new Promise<never>((_, reject) => {
      timer = setTimeout(() => { reject(new ConnectionError('The server did not answer in time.', 504)); onTimeout(); }, delay);
    })]);
  } finally { clearTimeout(timer); }
}

// ── SFTP ──

const SFTP_ERRORS: Record<number, [string, number]> = {
  2: ['Not found on the server.', 404], 3: ['The server refused: permission denied.', 403], 8: ['The server does not support this operation.', 400],
};

class SftpSession implements FileSession {
  closed = false;
  home = '/';
  private constructor(private readonly client: SshClient, private readonly sftp: SFTPWrapper) {}

  static async open(config: Target, host: string): Promise<SftpSession> {
    const client = new SshClient();
    // Stays for the whole life of the connection: a late network error must not crash the process.
    client.on('error', () => undefined);
    client.setMaxListeners(0);
    const expected = Buffer.from(config.hostFingerprint.slice(7), 'base64');
    let refusedKey = false;
    try {
      await new Promise<void>((resolve, reject) => {
        client.once('ready', resolve).once('error', reject).once('close', () => reject(new Error('The server closed the connection.')));
        // Many servers only offer "keyboard-interactive", which asks for the same password.
        client.on('keyboard-interactive', (_name, _instructions, _language, prompts, finish) => finish(prompts.map(() => config.password)));
        client.connect({
          host, port: config.port, username: config.username,
          password: config.password || undefined, privateKey: config.privateKey || undefined, passphrase: config.passphrase || undefined,
          tryKeyboard: !!config.password, readyTimeout: LOGIN_TIMEOUT, keepaliveInterval: 10_000, keepaliveCountMax: 3,
          hostHash: 'sha256',
          hostVerifier: (hash: string) => {
            const actual = Buffer.from(hash, 'hex');
            const accepted = actual.length === expected.length && timingSafeEqual(actual, expected);
            refusedKey = !accepted;
            return accepted;
          },
        });
      });
      const sftp = await withTimeout(new Promise<SFTPWrapper>((resolve, reject) => client.sftp((error, wrapper) => error ? reject(error) : resolve(wrapper))),
        () => client.end(), LOGIN_TIMEOUT);
      sftp.on('error', () => undefined);
      const session = new SftpSession(client, sftp);
      client.once('close', () => { session.closed = true; });
      session.home = await session.call<string>((done) => sftp.realpath('.', done));
      return session;
    } catch (error) {
      client.destroy();
      if (refusedKey) throw new ConnectionError('The host key of the server is not the saved one. If the server was reinstalled, read its fingerprint again in Sources; otherwise someone may be intercepting the connection.', 502);
      throw error;
    }
  }

  private call<T>(run: (done: (error: Error | null | undefined, value?: T) => void) => void): Promise<T> {
    if (this.closed) return Promise.reject(new ConnectionError('The connection to the server was lost.', 502));
    return withTimeout(new Promise<T>((resolve, reject) => {
      const lost = () => reject(new ConnectionError('The connection to the server was lost.', 502));
      this.client.once('close', lost);
      run((error, value) => { this.client.off('close', lost); if (error) reject(error); else resolve(value as T); });
    }), () => this.close());
  }
  private entry(name: string, stats: Stats, isLink: boolean): RemoteEntry {
    return { name, isDirectory: stats.isDirectory(), isLink, size: stats.size ?? 0,
      modified: stats.mtime ? new Date(stats.mtime * 1000).toISOString() : '', permissions: stats.mode === undefined ? '---' : octal(stats.mode) };
  }

  async list(folder: string): Promise<RemoteEntry[]> {
    const items = (await this.call<{ filename: string; attrs: Stats }[]>((done) => this.sftp.readdir(folder, done as never))).filter((item) => safeName(item.filename));
    const entries: RemoteEntry[] = [];
    for (let start = 0; start < items.length; start += 32) {
      entries.push(...await Promise.all(items.slice(start, start + 32).map(async ({ filename, attrs }) => {
        const isLink = attrs.isSymbolicLink();
        // A link shows what it points to; a broken one, itself.
        const stats = isLink ? await this.call<Stats>((done) => this.sftp.stat(path.posix.join(folder, filename), done)).catch(() => attrs) : attrs;
        return this.entry(filename, stats, isLink);
      })));
    }
    return entries;
  }
  async stat(target: string): Promise<RemoteEntry | null> {
    try {
      const own = await this.call<Stats>((done) => this.sftp.lstat(target, done));
      const stats = own.isSymbolicLink() ? await this.call<Stats>((done) => this.sftp.stat(target, done)).catch(() => own) : own;
      return this.entry(path.posix.basename(target), stats, own.isSymbolicLink());
    } catch (error) {
      if ((error as { code?: number }).code === 2) return null;
      throw error;
    }
  }
  async download(target: string, destination: Writable): Promise<void> {
    const lost = () => destination.destroy(new Error('The connection to the server was lost.'));
    this.client.once('close', lost);
    try { await pipeline(this.sftp.createReadStream(target, { highWaterMark: 256 * 1024 }), destination); }
    finally { this.client.off('close', lost); }
  }
  upload(localFile: string, target: string): Promise<void> {
    // No time limit on a transfer: the keepalive ends the session when the server is gone.
    return new Promise((resolve, reject) => {
      const lost = () => reject(new ConnectionError('The connection to the server was lost.', 502));
      this.client.once('close', lost);
      this.sftp.fastPut(localFile, target, (error) => { this.client.off('close', lost); if (error) reject(error); else resolve(); });
    });
  }
  mkdir(folder: string) { return this.call<void>((done) => this.sftp.mkdir(folder, done)); }
  rename(from: string, to: string) { return this.call<void>((done) => this.sftp.rename(from, to, done)); }
  removeFile(target: string) { return this.call<void>((done) => this.sftp.unlink(target, done)); }
  removeFolder(folder: string) { return this.call<void>((done) => this.sftp.rmdir(folder, done)); }
  chmod(target: string, mode: number) { return this.call<void>((done) => this.sftp.chmod(target, mode, done)); }
  async ping() { await this.call<string>((done) => this.sftp.realpath('.', done)); }
  close() { this.closed = true; this.client.end(); }
}

// ── FTP and FTPS ──

class FtpSession implements FileSession {
  home = '/';
  private constructor(private readonly client: FtpClient) {}
  get closed() { return this.client.closed; }

  static async open(config: Target, host: string): Promise<FtpSession> {
    // Data connections only go to the server itself: a server must not send this one to another address (FTP bounce).
    const client = new FtpClient(TIMEOUT, { allowSeparateTransferHost: false });
    try {
      await client.access({
        host, port: config.port, user: config.username, password: config.password,
        // Never falls back to plain FTP: a server without TLS is refused.
        secure: config.protocol === 'ftps' ? (config.implicit ? 'implicit' : true) : false,
        secureOptions: config.protocol !== 'ftps' ? undefined : {
          rejectUnauthorized: config.verifyCertificate,
          // Many servers accept a data connection only with the TLS session of the control one, which they recognise by its
          // identifier: in TLS 1.2 a ticket changes it (curl turns tickets off for the same reason).
          secureOptions: constants.SSL_OP_NO_TICKET,
          ...(isIP(config.host) ? {} : { servername: config.host }),
          ...(config.ca ? { ca: config.ca } : {}),
          // The connection goes to a checked address: the certificate is still the one of the name that was typed.
          checkServerIdentity: (_host, certificate) => checkServerIdentity(config.host, certificate),
        },
      });
      const session = new FtpSession(client);
      session.home = await client.pwd();
      return session;
    } catch (error) { client.close(); throw error; }
  }

  private entry(info: FileInfo, isDirectory = info.isDirectory): RemoteEntry {
    const { permissions, modifiedAt } = info;
    return { name: info.name, isDirectory, isLink: info.isSymbolicLink, size: info.size || 0,
      modified: modifiedAt && !Number.isNaN(modifiedAt.getTime()) ? modifiedAt.toISOString() : '',
      permissions: permissions ? `${permissions.user}${permissions.group}${permissions.world}` : '---' };
  }
  async list(folder: string): Promise<RemoteEntry[]> {
    // From inside the folder: LIST with a path breaks on spaces and dashes on many servers.
    await this.client.cd(folder);
    const items = (await this.client.list()).filter((item) => safeName(item.name));
    const entries: RemoteEntry[] = [];
    let links = 0;
    for (const item of items) {
      // FTP does not tell what a link points to: entering it does. A few are enough, each costs a round trip.
      const folderLink = item.isSymbolicLink && links++ < 50 && await this.client.cd(path.posix.join(folder, item.name)).then(() => true, (error) => {
        if (error instanceof FTPError) return false;
        throw error;
      });
      entries.push(this.entry(item, item.isDirectory || folderLink));
    }
    return entries;
  }
  async stat(target: string): Promise<RemoteEntry | null> {
    if (target === '/') return { name: '', isDirectory: true, isLink: false, size: 0, modified: '', permissions: '---' };
    const name = path.posix.basename(target);
    try { return (await this.list(path.posix.dirname(target))).find((entry) => entry.name === name) ?? null; }
    catch (error) { if (error instanceof FTPError && error.code === 550) return null; throw error; }
  }
  async download(target: string, destination: Writable) {
    // The library does not watch the destination being abandoned (a cancelled download).
    const abandoned = () => { if (!destination.writableFinished) this.close(); };
    destination.once('close', abandoned);
    try { await this.client.downloadTo(destination, target); }
    finally { destination.off('close', abandoned); }
  }
  async upload(localFile: string, target: string) {
    const { client } = this;
    if (!client.ftp.hasTLS || (await fs.stat(localFile)).size) { await client.uploadFrom(localFile, target); return; }
    // An empty file would end the data connection before the last message of its TLS handshake is sent, and the server
    // refuse it: end it once everything is.
    const empty = new Readable({ read() {
      const socket = client.ftp.dataSocket as (TLSSocket & { secureConnecting?: boolean }) | undefined;
      const end = () => { if (!this.destroyed) this.push(null); };
      if (!socket) { end(); return; }
      const flush = () => { socket.write('', end); };
      if (socket.secureConnecting) socket.once('secureConnect', flush); else flush();
    } });
    await client.uploadFrom(empty, target);
  }
  async mkdir(folder: string) { await this.client.send(`MKD ${folder}`); }
  async rename(from: string, to: string) { await this.client.rename(from, to); }
  async removeFile(target: string) { await this.client.remove(target); }
  async removeFolder(folder: string) { await this.client.cd('/').catch(() => undefined); await this.client.send(`RMD ${folder}`); }
  async chmod(target: string, mode: number) { await this.client.send(`SITE CHMOD ${octal(mode)} ${target}`); }
  async ping() { await this.client.send('NOOP'); }
  close() { this.client.close(); }
}

// ── Opening, errors ──

/** What went wrong, for the person reading it, without the secrets a library may quote. */
export function fileSourceError(error: unknown, config: Pick<FileSourceConfig, 'host' | 'password' | 'privateKey' | 'passphrase'>): Error {
  if (error instanceof Error && typeof (error as { statusCode?: unknown }).statusCode === 'number') return error;
  const { code, level } = (error ?? {}) as { code?: number | string; level?: string };
  let message = error instanceof Error ? error.message : 'The server refused the operation.';
  for (const secret of [config.password, config.privateKey, config.passphrase]) if (secret) message = message.split(secret).join('[redacted]');
  message = message.slice(0, 500);
  if (error instanceof FTPError) {
    if (error.code === 530) return new ConnectionError('The server refused the username or the password.', 502);
    if (error.code === 550 || error.code === 553) return new ConnectionError(`The server refused: ${message.replace(/^\d{3}[ -]/, '')}`, /no such|not found|n.existe/i.test(message) ? 404 : 403);
    return new ConnectionError(`The server refused: ${message.replace(/^\d{3}[ -]/, '')}`, 502);
  }
  if (level === 'client-authentication') return new ConnectionError('The server refused the username, the password or the key.', 502);
  if (typeof code === 'number') { const known = SFTP_ERRORS[code]; return new ConnectionError(known?.[0] ?? `The server refused: ${message}`, known?.[1] ?? 502); }
  if (code === 'ECONNREFUSED') return new ConnectionError(`${config.host} refused the connection: check the port and the firewall.`, 502);
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return new ConnectionError(`${config.host} was not found.`, 502);
  if (code === 'ETIMEDOUT' || code === 'EHOSTUNREACH' || code === 'ENETUNREACH' || /timeout|timed out/i.test(message)) return new ConnectionError(`${config.host} did not answer: check the address, the port and the firewall.`, 504);
  if (typeof code === 'string' && (/CERT|SELF_SIGNED|ISSUER|ALTNAME/.test(code))) return new ConnectionError(`The certificate of the server is not trusted: ${message}. Paste its CA certificate in the source, or stop checking it.`, 502);
  return new ConnectionError(message, 502);
}

export async function openFileSession(config: Target): Promise<FileSession> {
  try {
    const host = await reachableHost(config.environmentId, config.host);
    return config.protocol === 'sftp' ? await SftpSession.open(config, host) : await FtpSession.open(config, host);
  } catch (error) { throw fileSourceError(error, config); }
}

/** Reads the host key an SFTP server presents, without logging in, for someone to compare and accept. */
export async function readHostFingerprint(environmentId: string, hostInput: unknown, portInput: unknown): Promise<string> {
  const name = typeof hostInput === 'string' ? hostInput.trim() : '';
  if (!name || name.length > 255 || /[\s/@\x00-\x1f]/.test(name)) throw new ConnectionError('Enter the host first.');
  const port = Number(portInput);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) throw new ConnectionError('Port must be between 1 and 65535.');
  const host = await reachableHost(environmentId, name);
  const client = new SshClient();
  let fingerprint = '';
  try {
    await new Promise<void>((resolve, reject) => {
      client.on('error', (error) => fingerprint ? resolve() : reject(error)).once('close', () => fingerprint ? resolve() : reject(new Error('The server closed the connection.')));
      client.connect({ host, port, username: 'fingerprint', readyTimeout: LOGIN_TIMEOUT, hostHash: 'sha256',
        hostVerifier: (hash: string) => { fingerprint = `SHA256:${Buffer.from(hash, 'hex').toString('base64').replace(/=+$/, '')}`; return false; } });
    });
    return fingerprint;
  } catch (error) { throw fileSourceError(error, { host: name, password: '', privateKey: '', passphrase: '' }); }
  finally { client.destroy(); }
}

// ── Pool: logging in takes seconds on some servers, and many limit the connections of an account ──

const MAX_SESSIONS = 3;
const IDLE_TIME = 60_000;
const MAX_WAIT = 60_000;
type Idle = { session: FileSession; since: number; timer: NodeJS.Timeout };
type Pool = { revision: string; open: number; idle: Idle[]; waiting: (() => void)[] };
const pools = new Map<string, Pool>();

/** Closes the unused sessions of a source that was edited or removed; those at work close when they end. */
export function closeFileSessions(sourceId: string): void {
  const pool = pools.get(sourceId);
  if (!pool) return;
  pools.delete(sourceId);
  for (const { session, timer } of pool.idle.splice(0)) { clearTimeout(timer); session.close(); }
}

function poolOf(source: FileSource): Pool {
  const existing = pools.get(source.id);
  if (existing?.revision === source.revision) return existing;
  closeFileSessions(source.id);
  const pool: Pool = { revision: source.revision, open: 0, idle: [], waiting: [] };
  pools.set(source.id, pool);
  return pool;
}

async function takeSession(source: FileSource, pool: Pool): Promise<FileSession> {
  const deadline = Date.now() + MAX_WAIT;
  while (pool.open >= MAX_SESSIONS) {
    if (Date.now() >= deadline) throw new ConnectionError(`Other transfers are running on ${source.name}: try again when one ends.`, 503);
    await new Promise<void>((resolve) => {
      const timer = setTimeout(wake, deadline - Date.now());
      function wake() { clearTimeout(timer); pool.waiting = pool.waiting.filter((item) => item !== wake); resolve(); }
      pool.waiting.push(wake);
    });
  }
  pool.open++;
  try {
    for (let kept = pool.idle.pop(); kept; kept = pool.idle.pop()) {
      clearTimeout(kept.timer);
      if (kept.session.closed) continue;
      if (Date.now() - kept.since < 3000) return kept.session;
      try { await kept.session.ping(); return kept.session; } catch { kept.session.close(); }
    }
    return await openFileSession(source);
  } catch (error) { pool.open--; pool.waiting[0]?.(); throw error; }
}

/** Runs `work` with a session of the source. A session whose operation ended in an unknown state is not used again. */
export async function withFileSession<T>(source: FileSource, work: (session: FileSession) => Promise<T>): Promise<T> {
  const pool = poolOf(source);
  const session = await takeSession(source, pool);
  let reusable = true;
  try {
    return await work(session);
  } catch (error) {
    // The server answered "no": the session is fine. Anything else (network, cancelled transfer) leaves it in the middle of something.
    reusable = error instanceof FTPError || typeof (error as { code?: unknown }).code === 'number'
      || [400, 403, 404, 409, 413].includes((error as { statusCode?: number }).statusCode ?? 0);
    throw fileSourceError(error, source);
  } finally {
    pool.open--;
    if (!reusable || session.closed || pools.get(source.id) !== pool) session.close();
    else {
      const idle: Idle = { session, since: Date.now(), timer: setTimeout(() => { pool.idle = pool.idle.filter((item) => item !== idle); session.close(); }, IDLE_TIME) };
      idle.timer.unref();
      pool.idle.push(idle);
    }
    pool.waiting[0]?.();
  }
}
