import { app, ipcMain, powerMonitor, session, shell } from 'electron';
import { browserUrl, deepLinkToUrl, parseBanner, PROTOCOL } from './links';
import { keepSignedIn, setupDownloads, setupPermissions } from './session';
import { readState, writeState } from './state';
import { getStrings } from './strings';
import { MainWindow } from './window';

/** POLARSTAR_URL points a development run at another server; an installed app always uses production. */
const ORIGIN = new URL((!app.isPackaged && process.env.POLARSTAR_URL) || 'https://polarstar.eu.com').origin;

let main: MainWindow | null = null;
let quitting = false;
/** A polarstar:// link received before the window exists. */
let pendingLink: string | null = null;

const findLink = (args: string[]) => args.map((arg) => deepLinkToUrl(arg, ORIGIN)).find((url) => url !== null) ?? null;

function openLink(url: string): void {
  if (main) main.open(url);
  else pendingLink = url;
}

async function start(): Promise<void> {
  const strings = getStrings();
  const state = readState();
  const { defaultSession } = session;
  setupPermissions(defaultSession, ORIGIN);
  keepSignedIn(defaultSession, ORIGIN);
  setupDownloads(defaultSession, () => main?.window ?? null, strings);
  if (process.platform !== 'darwin') defaultSession.setSpellCheckerLanguages(['fr', 'en-US']);
  app.setAboutPanelOptions({ applicationName: 'Polarstar', applicationVersion: app.getVersion(), copyright: `© ${new Date().getFullYear()} Polarstar` });

  const createWindow = async () => {
    // Signed in: back to the last page. Otherwise straight to the login rather than the public presentation page.
    const signedIn = (await defaultSession.cookies.get({ url: ORIGIN, name: 'token' })).length > 0;
    const url = pendingLink ?? `${ORIGIN}${signedIn ? state.lastPath ?? '/' : '/login'}`;
    pendingLink = null;
    main = new MainWindow(ORIGIN, url, state, strings, { isQuitting: () => quitting, cancelQuit: () => { quitting = false; } });
    main.window.once('closed', () => {
      main = null;
      writeState(state);
      if (process.platform !== 'darwin' || quitting) app.quit();
    });
  };

  // From the platform's own page only, not from a site shown in a window it opened.
  const fromPage = (event: Electron.IpcMainEvent) => main?.isPage(event.sender) && event.senderFrame?.origin === ORIGIN;
  // Always answered: the preload waits for it.
  ipcMain.on('page:is-main', (event) => { event.returnValue = main?.isPage(event.sender) ?? false; });
  ipcMain.on('page:banner', (event, banner) => { if (fromPage(event)) main?.setBanner(parseBanner(banner)); });
  ipcMain.on('page:open-in-browser', (event, path) => {
    const url = fromPage(event) ? browserUrl(path, ORIGIN) : null;
    if (url) void shell.openExternal(url);
  });
  ipcMain.on('page:focus', (event) => { if (fromPage(event)) main?.focus(); });
  ipcMain.on('page:notified', (event) => {
    if (!fromPage(event) || !main || main.window.isFocused()) return;
    app.setBadgeCount(app.getBadgeCount() + 1);
    if (process.platform !== 'darwin') main.window.flashFrame(true);
  });
  powerMonitor.on('resume', () => main?.checkConnection());
  app.on('activate', () => { if (main) main.focus(); else void createWindow(); });
  await createWindow();
}

app.setName('Polarstar');
if (process.platform === 'win32') app.setAppUserModelId('eu.com.polarstar.desktop');

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  if (app.isPackaged) app.setAsDefaultProtocolClient(PROTOCOL);
  pendingLink = findLink(process.argv);
  // macOS sends links through open-url, the other systems start the app again with the link as an argument.
  app.on('open-url', (event, link) => {
    event.preventDefault();
    const url = deepLinkToUrl(link, ORIGIN);
    if (url) openLink(url);
  });
  app.on('second-instance', (_event, args) => {
    const url = findLink(args);
    if (url) openLink(url);
    else main?.focus();
  });
  app.on('before-quit', () => { quitting = true; });
  // The window quits the app itself, after saving its state.
  app.on('window-all-closed', () => undefined);
  app.on('will-quit', () => { void session.defaultSession.cookies.flushStore(); });
  void app.whenReady().then(start);
}
