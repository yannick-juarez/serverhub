/** Watches whether the platform can be reached. No Electron here: see tests/. */

export type Health = 'online' | 'offline' | 'unreachable' | 'maintenance';

const HEALTHY_MS = 30_000;
const FIRST_RETRY_MS = 1_500;
const SLOWEST_RETRY_MS = 15_000;

export const retryDelay = (attempt: number): number => Math.min(SLOWEST_RETRY_MS, FIRST_RETRY_MS * 1.6 ** attempt);

type Options = {
  /** HTTP status of the platform; rejects when it does not answer. */
  request: () => Promise<number>;
  /** Whether this computer has a network at all. */
  hasNetwork: () => boolean;
  /** After every check. Return true to be called again soon although the platform answers (a page still has to load). */
  onCheck: (health: Health) => boolean | Promise<boolean>;
};

export class ConnectionMonitor {
  health: Health = 'online';
  private timer: NodeJS.Timeout | undefined;
  private failures = 0;
  private attempt = 0;
  private running: Promise<void> | null = null;
  private again = false;
  private stopped = false;

  constructor(private readonly options: Options) {}

  /** Checks now. Called during a check, runs another one after it: what happened meanwhile must not be missed. */
  check(): Promise<void> {
    if (this.stopped) return Promise.resolve();
    if (this.running) {
      this.again = true;
      return this.running;
    }
    clearTimeout(this.timer);
    this.running = this.run().finally(() => {
      this.running = null;
      if (this.again) {
        this.again = false;
        void this.check();
      }
    });
    return this.running;
  }

  /** The user is waiting: start again from the shortest delay. */
  retryNow(): Promise<void> {
    this.attempt = 0;
    return this.check();
  }

  stop(): void {
    this.stopped = true;
    clearTimeout(this.timer);
  }

  private async measure(): Promise<Health> {
    if (!this.options.hasNetwork()) return 'offline';
    try {
      return await this.options.request() >= 500 ? 'maintenance' : 'online';
    } catch {
      return this.options.hasNetwork() ? 'unreachable' : 'offline';
    }
  }

  private async run(): Promise<void> {
    const measured = await this.measure();
    if (this.stopped) return;
    this.failures = measured === 'online' ? 0 : this.failures + 1;
    // One lost request is not an outage: ask again before saying anything. Without a network there is no doubt.
    const doubtful = this.failures === 1 && measured !== 'offline' && this.health === 'online';
    if (!doubtful) this.health = measured;
    const pending = await this.options.onCheck(this.health);
    if (this.stopped) return;
    const settled = measured === 'online' && !pending;
    if (settled) this.attempt = 0;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.check(), settled ? HEALTHY_MS : retryDelay(this.attempt++));
  }
}
