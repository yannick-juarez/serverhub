import { app, BrowserWindow, dialog, ipcMain, Menu, net, shell, WebContentsView, type WebContents } from 'electron';
import path from 'node:path';
import { ConnectionMonitor, type Health } from './connection';
import { isExternalUrl, isPlatformUrl, resumablePath, type Banner } from './links';
import { buildMenu, showContextMenu } from './menu';
import { visibleBounds, type State } from './state';
import type { Strings } from './strings';

const BAR_HEIGHT = 32;
const BAR_COLORS = { color: '#000000', symbolColor: '#d1d5db' };
const SLOW_AFTER_MS = 8_000;
const RESTORED_MS = 6_000;
/** A page that breaks again this soon after being reloaded would reload forever: show it as broken. */
const RELOAD_LOOP_MS = 30_000;
const ABORTED = -3;

/** What covers the platform, or null when its page is visible. */
type Screen = 'splash' | Exclude<Health, 'online'> | 'crashed' | null;

const root = path.join(__dirname, '..', '..');
const pagePreferences = { preload: path.join(__dirname, 'page-preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false };

/**
 * The window. Its own page (shell/) draws the title bar and the splash, offline, update and crash screens; the platform
 * runs in a view below the bar. Hiding that view reveals the screens, and the platform's page stays alive underneath.
 */
export class MainWindow {
  readonly window: BrowserWindow;
  private readonly view: WebContentsView;
  private readonly page: WebContents;
  private readonly monitor: ConnectionMonitor;
  private screen: Screen = 'splash';
  /** Address to load again once the platform answers; null when the current page loaded. */
  private failedUrl: string | null = null;
  private restored = false;
  private banner: Banner | null = null;
  private slow = false;
  private htmlFullscreen = false;
  private closing = false;
  private brokenAt = 0;
  private slowTimer: NodeJS.Timeout | undefined;
  private restoredTimer: NodeJS.Timeout | undefined;

  constructor(
    private readonly origin: string, startUrl: string, private readonly state: State, private readonly strings: Strings,
    private readonly hooks: { isQuitting: () => boolean; cancelQuit: () => void },
  ) {
    const mac = process.platform === 'darwin';
    this.window = new BrowserWindow({
      width: 1440, height: 900, ...visibleBounds(state.bounds), minWidth: 480, minHeight: 360,
      show: false, title: 'Polarstar', backgroundColor: '#000000',
      icon: mac ? undefined : path.join(root, 'assets', 'icon.png'),
      titleBarStyle: mac ? 'hiddenInset' : 'hidden',
      trafficLightPosition: { x: 12, y: 9 },
      titleBarOverlay: mac ? true : { ...BAR_COLORS, height: BAR_HEIGHT },
      webPreferences: { preload: path.join(__dirname, 'shell-preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false },
    });
    this.view = new WebContentsView({ webPreferences: pagePreferences });
    this.page = this.view.webContents;
    this.view.setBackgroundColor('#000000');
    this.view.setVisible(false);
    this.window.contentView.addChildView(this.view);

    this.monitor = new ConnectionMonitor({
      request: async () => (await net.fetch(`${origin}/login`, { method: 'HEAD', cache: 'no-store', credentials: 'omit', signal: AbortSignal.timeout(8_000) })).status,
      hasNetwork: () => net.isOnline(),
      onCheck: (health) => this.onCheck(health),
    });

    this.setupWindow();
    this.setupPage();
    Menu.setApplicationMenu(buildMenu(strings, {
      back: () => this.page.navigationHistory.goBack(), forward: () => this.page.navigationHistory.goForward(),
      home: () => this.load(`${origin}/`), reload: () => this.reload(), hardReload: () => this.reload(true),
      zoom: (change) => this.zoom(change), devtools: () => this.page.toggleDevTools(),
      openInBrowser: () => void shell.openExternal(isPlatformUrl(this.page.getURL(), origin) ? this.page.getURL() : origin),
    }));

    void this.window.loadFile(path.join(root, 'shell', 'index.html'));
    this.load(startUrl);
    void this.monitor.check();
  }

  /** Opens an address of the platform (deep link). */
  open(url: string): void {
    this.load(url);
    this.focus();
  }

  focus(): void {
    if (this.window.isMinimized()) this.window.restore();
    this.window.show();
    this.window.focus();
  }

  isPage(contents: WebContents): boolean {
    return contents === this.page;
  }

  /** The environment's banner, asked by the page. */
  setBanner(banner: Banner | null): void {
    this.banner = banner;
    this.render();
  }

  /** The banner while the page it belongs to is visible. */
  private get shownBanner(): Banner | null {
    return this.screen === null ? this.banner : null;
  }

  /** After a wake-up, or when the system reports a network change. */
  checkConnection(): void {
    void this.monitor.retryNow();
  }

  // ── The platform's page ────────────────────────────────────────────────────

  private load(url: string): void {
    this.failedUrl = null;
    if (this.screen) this.show('splash');
    // Failures arrive through did-fail-load.
    this.page.loadURL(url).catch(() => undefined);
  }

  private reload(ignoreCache = false): void {
    this.setRestored(false);
    if (this.failedUrl || this.screen === 'crashed') {
      this.load(this.failedUrl ?? this.currentUrl());
      void this.monitor.retryNow();
    } else if (ignoreCache) this.page.reloadIgnoringCache();
    else this.page.reload();
  }

  private currentUrl(): string {
    const url = this.page.getURL();
    return isPlatformUrl(url, this.origin) ? url : `${this.origin}/`;
  }

  private setupPage(): void {
    const { page } = this;
    this.guard(page);

    page.on('did-start-navigation', ({ isMainFrame, isSameDocument }) => {
      if (!isMainFrame || isSameDocument) return;
      this.slow = false;
      clearTimeout(this.slowTimer);
      this.slowTimer = setTimeout(() => { this.slow = true; this.render(); }, SLOW_AFTER_MS);
    });
    page.on('did-navigate', (_event, url, status) => {
      this.banner = null; // the new page asks for its own
      if (status >= 500) this.fail(url, 'maintenance');
      else this.remember(url);
    });
    page.on('did-navigate-in-page', (_event, url, isMainFrame) => { if (isMainFrame) this.remember(url); });
    page.on('did-fail-load', (_event, code, _description, url, isMainFrame) => {
      if (isMainFrame && code !== ABORTED) this.fail(url, net.isOnline() ? 'unreachable' : 'offline');
    });
    page.on('dom-ready', () => {
      clearTimeout(this.slowTimer);
      if (this.failedUrl || !isPlatformUrl(page.getURL(), this.origin)) return;
      if (this.state.zoomLevel) page.setZoomLevel(this.state.zoomLevel);
      this.show(null);
    });
    for (const event of ['did-start-loading', 'did-stop-loading', 'page-title-updated'] as const) page.on(event as 'did-stop-loading', () => this.render());

    page.on('render-process-gone', (_event, { reason }) => {
      if (reason === 'clean-exit' || this.closing) return;
      this.onBroken();
    });
    // An app whose code could not be downloaded (offline, or replaced by an update) leaves an empty page.
    page.on('console-message', ({ level }) => { if (level === 'error') setTimeout(() => void this.recoverBlankPage(), 400); });
    page.on('unresponsive', () => void this.onUnresponsive());
    page.on('will-prevent-unload', (event) => {
      const leave = dialog.showMessageBoxSync(this.window, {
        type: 'question', message: this.strings.leaveTitle, detail: this.strings.leaveDetail,
        buttons: [this.strings.leave, this.strings.stay], defaultId: 1, cancelId: 1, noLink: true,
      }) === 0;
      if (leave) { event.preventDefault(); return; }
      this.closing = false;
      this.hooks.cancelQuit();
    });
    page.once('destroyed', () => { if (!this.window.isDestroyed()) this.window.destroy(); });

    // Full screen asked by the page (video, View menu): the page takes the whole window.
    page.on('enter-html-full-screen', () => { this.htmlFullscreen = true; this.window.setFullScreen(true); this.layout(); });
    page.on('leave-html-full-screen', () => { this.htmlFullscreen = false; this.window.setFullScreen(false); this.layout(); });
  }

  /** Where links and new windows may go, for the page and the windows it opens. */
  private guard(contents: WebContents, popup = false): void {
    const openOutside = (url: string) => { if (isExternalUrl(url)) void shell.openExternal(url); };
    contents.setWindowOpenHandler(({ url }) => {
      if (url !== 'about:blank' && !isPlatformUrl(url, this.origin)) {
        openOutside(url);
        return { action: 'deny' };
      }
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: 1100, height: 760, parent: undefined, backgroundColor: '#000000', autoHideMenuBar: true,
          icon: process.platform === 'darwin' ? undefined : path.join(root, 'assets', 'icon.png'), webPreferences: pagePreferences,
        },
      };
    });
    contents.on('did-create-window', (window) => this.guard(window.webContents, true));
    const stayInside = (event: { url: string; isMainFrame: boolean; preventDefault: () => void }) => {
      if (!event.isMainFrame || isPlatformUrl(event.url, this.origin)) return;
      // A window opened by the platform may visit another site: that is how a service asks to approve a connection.
      if (popup && event.url.startsWith('https:')) return;
      event.preventDefault();
      openOutside(event.url);
    };
    contents.on('will-navigate', stayInside);
    contents.on('will-redirect', stayInside);
    contents.on('context-menu', (_event, params) => showContextMenu(contents, params, this.strings));
  }

  private remember(url: string): void {
    const resumable = resumablePath(url, this.origin);
    if (resumable) this.state.lastPath = resumable;
    this.render();
  }

  private zoom(change: number | null): void {
    const level = change === null ? 0 : Math.min(4, Math.max(-3, this.page.getZoomLevel() + change));
    this.page.setZoomLevel(level);
    this.state.zoomLevel = level;
  }

  // ── Failures ───────────────────────────────────────────────────────────────

  private fail(url: string, screen: Screen): void {
    clearTimeout(this.slowTimer);
    this.brokenAt = 0; // the connection explains it, not the page
    this.failedUrl = isPlatformUrl(url, this.origin) ? url : `${this.origin}/`;
    this.show(screen);
    void this.monitor.check();
  }

  /** After every check of the connection. Returns whether a page still has to load. */
  private async onCheck(health: Health): Promise<boolean> {
    if (this.window.isDestroyed()) return false;
    if (this.failedUrl) {
      if (health === 'online') this.load(this.failedUrl);
      else this.show(health);
      return true;
    }
    if (this.screen === 'splash') return true;
    if (health !== 'online') this.setRestored(false);
    else if (this.lastHealth !== 'online') this.setRestored(true);
    this.lastHealth = health;
    if (this.screen === null) await this.recoverBlankPage();
    this.render();
    return this.failedUrl !== null;
  }
  private lastHealth: Health = 'online';

  /** The connection came back while the page was open: say so for a moment, without reloading what the user is doing. */
  private setRestored(restored: boolean): void {
    clearTimeout(this.restoredTimer);
    this.restored = restored;
    if (restored) this.restoredTimer = setTimeout(() => { this.restored = false; this.render(); }, RESTORED_MS);
    this.render();
  }

  private async recoverBlankPage(): Promise<void> {
    if (this.screen !== null || this.page.isDestroyed() || this.page.isLoadingMainFrame()) return;
    const blank = await this.page.executeJavaScript('document.getElementById("root")?.childElementCount === 0').catch(() => false) as boolean;
    if (!blank || this.screen !== null) return;
    if (this.monitor.health === 'online' && net.isOnline()) this.onBroken();
    else this.fail(this.currentUrl(), this.monitor.health === 'online' ? 'offline' : this.monitor.health);
  }

  /** Reloads a broken page once; when it breaks again right away, leaves the choice to the user. */
  private onBroken(): void {
    const looping = Date.now() - this.brokenAt < RELOAD_LOOP_MS;
    this.brokenAt = Date.now();
    if (looping) { this.show('crashed'); return; }
    this.show('splash');
    this.load(this.currentUrl());
  }

  private async onUnresponsive(): Promise<void> {
    const { response } = await dialog.showMessageBox(this.window, {
      type: 'warning', message: this.strings.hungTitle, detail: this.strings.hungDetail,
      buttons: [this.strings.wait, this.strings.reload], defaultId: 0, cancelId: 0, noLink: true,
    });
    // The crash is then handled like any other: the page loads again.
    if (response === 1 && !this.page.isDestroyed()) this.page.forcefullyCrashRenderer();
  }

  // ── The window ─────────────────────────────────────────────────────────────

  private setupWindow(): void {
    const { window } = this;
    window.webContents.on('will-navigate', (event) => event.preventDefault());
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('did-finish-load', () => this.render());
    window.once('ready-to-show', () => {
      if (this.state.maximized) window.maximize();
      window.show();
    });
    for (const event of ['resize', 'enter-full-screen', 'leave-full-screen'] as const) window.on(event as 'resize', () => this.layout());
    window.on('focus', () => {
      app.setBadgeCount(0);
      window.flashFrame(false);
      if (this.screen === null) this.page.focus();
    });
    window.on('leave-full-screen', () => {
      if (this.htmlFullscreen) void this.page.executeJavaScript('document.exitFullscreen()').catch(() => undefined);
    });
    // Mouse and keyboard back / forward buttons, and the three-finger swipe of macOS.
    window.on('app-command', (_event, command) => {
      if (command === 'browser-backward') this.page.navigationHistory.goBack();
      if (command === 'browser-forward') this.page.navigationHistory.goForward();
    });
    window.on('swipe', (_event, direction) => {
      if (direction === 'left') this.page.navigationHistory.goBack();
      if (direction === 'right') this.page.navigationHistory.goForward();
    });

    window.on('close', (event) => {
      this.state.maximized = window.isMaximized();
      this.state.bounds = window.getNormalBounds();
      if (this.page.isDestroyed()) return;
      event.preventDefault();
      // As on every Mac app, closing the window leaves the app running.
      if (process.platform === 'darwin' && !this.hooks.isQuitting()) {
        if (window.isFullScreen()) { window.once('leave-full-screen', () => window.hide()); window.setFullScreen(false); } else window.hide();
        return;
      }
      if (this.closing) return;
      // The page may still ask to stay (unsaved changes); once closed, it takes the window with it.
      this.closing = true;
      this.page.close({ waitForBeforeUnload: true });
    });
    window.once('closed', () => {
      this.monitor.stop();
      clearTimeout(this.slowTimer);
      clearTimeout(this.restoredTimer);
      ipcMain.removeListener('shell:command', onCommand);
    });

    const onCommand = (event: Electron.IpcMainEvent, command: unknown) => {
      if (event.sender !== window.webContents) return;
      if (command === 'back') this.page.navigationHistory.goBack();
      else if (command === 'forward') this.page.navigationHistory.goForward();
      else if (command === 'reload') this.reload();
      else if (command === 'network') this.checkConnection();
      else if (command === 'menu') Menu.getApplicationMenu()?.popup({ window, x: 6, y: BAR_HEIGHT });
    };
    ipcMain.on('shell:command', onCommand);
  }

  private show(screen: Screen): void {
    if (this.window.isDestroyed() || this.page.isDestroyed()) return;
    const changed = this.screen !== screen;
    this.screen = screen;
    if (changed) {
      this.view.setVisible(screen === null);
      if (this.window.isFocused()) (screen === null ? this.page : this.window.webContents).focus();
    }
    this.layout();
  }

  private layout(): void {
    if (this.window.isDestroyed()) return;
    const { width, height } = this.window.getContentBounds();
    // In full screen the bar only stays for a banner, or comes back to report a problem.
    const hidden = this.htmlFullscreen || (this.window.isFullScreen() && this.monitor.health === 'online' && !this.restored && !this.shownBanner);
    const top = hidden ? 0 : BAR_HEIGHT;
    this.view.setBounds({ x: 0, y: top, width, height: Math.max(0, height - top) });
    this.sendState();
  }

  private render(): void {
    this.layout();
  }

  /** Behind the window buttons on Windows and Linux, which the system draws. */
  private barColor = BAR_COLORS.color;

  private sendState(): void {
    if (this.page.isDestroyed() || this.window.webContents.isDestroyed()) return;
    const title = this.screen === null ? this.page.getTitle() : '';
    this.window.setTitle(title || 'Polarstar');
    const banner = this.shownBanner;
    const barColor = banner?.background ?? BAR_COLORS.color;
    if (process.platform !== 'darwin' && barColor !== this.barColor) {
      this.barColor = barColor;
      this.window.setTitleBarOverlay(banner ? { color: banner.background, symbolColor: banner.foreground } : BAR_COLORS);
    }
    this.window.webContents.send('shell:state', {
      platform: process.platform, strings: this.strings, screen: this.screen, slow: this.slow,
      title: title || 'Polarstar', banner, fullscreen: this.window.isFullScreen(),
      loading: this.page.isLoadingMainFrame(),
      canGoBack: this.page.navigationHistory.canGoBack(), canGoForward: this.page.navigationHistory.canGoForward(),
      notice: this.screen !== null ? null : this.monitor.health !== 'online' ? this.monitor.health : this.restored ? 'restored' : null,
    });
  }
}
