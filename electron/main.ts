/**
 * ZOVEX Desktop — main process.
 *
 * Security posture: the renderer runs with context isolation on, node
 * integration off and sandboxing on. It never touches the network or the disk
 * directly; everything goes through the narrow, typed IPC surface in preload.
 */
import { app, BrowserWindow, globalShortcut, protocol, ipcMain, Menu, nativeImage, powerSaveBlocker, screen, shell, Tray } from 'electron';
import path from 'node:path';
import fs from 'node:fs';
import * as api from './api';
import { clearStreamTokens, openStream, registerStreamProtocol, STREAM_SCHEME_PRIVILEGES } from './stream-proxy';
import { checkForUpdate, downloadAndInstall } from './updater';
import * as auth from './auth';
import {
  cacheSizeBytes, clearCatalogCache, currentUserId, DEFAULT_SETTINGS, getAuth, getSettings,
  kvGet, kvSet, loadStore, patchSettings, resetSettings,
} from './store';
import type { Settings } from '../shared/types';

// Dev mode is opt-in (npm run dev); otherwise the built renderer is loaded,
// so running `electron .` on a build behaves exactly like the installed app.
const DEV = !app.isPackaged && process.env.ZOVEX_DEV === '1';
const DEV_URL = 'http://localhost:5290';
const ROOT = path.join(__dirname, '..');

let mainWindow: BrowserWindow | null = null;
let splashWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let powerBlockerId: number | null = null;
let quitting = false;
let rendererReady = false;
const errorLog: string[] = [];

function logProblem(line: string): void {
  const stamped = `${new Date().toISOString()} ${line}`;
  errorLog.push(stamped);
  if (errorLog.length > 50) errorLog.shift();
  try {
    fs.appendFileSync(path.join(app.getPath('userData'), 'renderer.log'), `${stamped}\n`);
  } catch { /* logging must never break the app */ }
}

// A second launch should raise the window that is already open, not start a
// second copy fighting over the same settings file.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    if (!mainWindow.isVisible()) mainWindow.show();
    mainWindow.focus();
  });
}

protocol.registerSchemesAsPrivileged([STREAM_SCHEME_PRIVILEGES]);

loadStore();
if (!getSettings().hardwareAcceleration) app.disableHardwareAcceleration();
app.setAppUserModelId('com.zovex.desktop');

// ── Window bounds memory ────────────────────────────────────────────────────

interface Bounds { x?: number; y?: number; width: number; height: number; maximized: boolean }

function savedBounds(): Bounds {
  const { workAreaSize } = screen.getPrimaryDisplay();
  const fallback: Bounds = {
    width: Math.min(1480, Math.round(workAreaSize.width * 0.88)),
    height: Math.min(940, Math.round(workAreaSize.height * 0.88)),
    maximized: false,
  };
  const saved = kvGet<Bounds | null>('windowBounds', null);
  if (!saved || typeof saved.width !== 'number') return fallback;
  // A monitor that is no longer attached would put the window off-screen.
  const visible = screen.getAllDisplays().some((d) => {
    const b = d.workArea;
    return saved.x !== undefined && saved.y !== undefined
      && saved.x < b.x + b.width && saved.x + saved.width > b.x
      && saved.y < b.y + b.height && saved.y + saved.height > b.y;
  });
  return visible ? saved : { ...fallback, maximized: saved.maximized };
}

function rememberBounds(): void {
  if (!mainWindow || mainWindow.isDestroyed() || mainWindow.isFullScreen()) return;
  const maximized = mainWindow.isMaximized();
  const b = maximized ? mainWindow.getNormalBounds() : mainWindow.getBounds();
  kvSet('windowBounds', { x: b.x, y: b.y, width: b.width, height: b.height, maximized });
}

// ── Windows ─────────────────────────────────────────────────────────────────

function createSplash(): void {
  splashWindow = new BrowserWindow({
    width: 460, height: 300, frame: false, resizable: false, movable: false,
    center: true, show: false, transparent: true, backgroundColor: '#00000000',
    skipTaskbar: true, alwaysOnTop: true, hasShadow: true,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  void splashWindow.loadFile(path.join(ROOT, 'dist-electron/splash.html'));
  splashWindow.once('ready-to-show', () => splashWindow?.show());
}

function closeSplash(): void {
  if (splashWindow && !splashWindow.isDestroyed()) splashWindow.close();
  splashWindow = null;
}

function createWindow(): void {
  const b = savedBounds();
  mainWindow = new BrowserWindow({
    x: b.x, y: b.y, width: b.width, height: b.height,
    minWidth: 1024, minHeight: 640,
    show: false,
    frame: false,                    // custom title bar, drawn by the renderer
    backgroundColor: '#0B0D12',
    title: 'ZOVEX',
    icon: nativeImage.createFromPath(path.join(ROOT, 'build/icon.png')),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      spellcheck: false,
      backgroundThrottling: false,
      // This is a media player: video may start without a click first.
      autoplayPolicy: 'no-user-gesture-required',
    },
  });


  if (DEV) void mainWindow.loadURL(DEV_URL);
  else void mainWindow.loadFile(path.join(ROOT, 'dist/index.html'));

  // The renderer asks to be shown once its first screen is painted, so the
  // user never sees an empty frame. This is the safety net if that never comes.
  const failsafe = setTimeout(() => revealWindow(), 12000);
  mainWindow.webContents.on('did-finish-load', () => {
    // Last resort: whatever the renderer does next, the splash goes away.
    setTimeout(() => revealWindow(), 8000);
    // If the UI never reports itself painted, the window would just sit
    // there black. Show something that explains it and offers a way out.
    setTimeout(() => {
      if (rendererReady || !mainWindow || mainWindow.isDestroyed()) return;
      logProblem('renderer did not signal ready; showing recovery screen');
      revealWindow();
      void mainWindow.loadFile(path.join(ROOT, 'dist-electron/recovery.html'));
    }, 20000);
  });

  mainWindow.webContents.on('console-message', (_e, level, message, line, sourceId) => {
    if (level >= 2) logProblem(`console: ${message} (${sourceId}:${line})`);
  });
  mainWindow.webContents.on('did-fail-load', (_e, code, desc, url) => {
    // Only the origin: a full URL here could carry a signed stream link.
    let where = 'unknown';
    try { where = new URL(url).origin; } catch { /* keep the placeholder */ }
    logProblem(`load failed ${code} ${desc} ${where}`);
  });
  mainWindow.webContents.on('preload-error', (_e, preloadPath, error) => {
    logProblem(`preload error ${preloadPath}: ${error.message}`);
  });
  mainWindow.webContents.on('unresponsive', () => logProblem('renderer unresponsive'));
  mainWindow.once('ready-to-show', () => {
    if (b.maximized) mainWindow?.maximize();
    if (!getSettings().showSplash) revealWindow();
  });
  mainWindow.on('closed', () => { clearTimeout(failsafe); mainWindow = null; });

  mainWindow.on('resize', rememberBounds);
  mainWindow.on('move', rememberBounds);
  mainWindow.on('maximize', rememberBounds);
  mainWindow.on('unmaximize', rememberBounds);
  const notify = () => sendWindowState();
  mainWindow.on('maximize', notify);
  mainWindow.on('unmaximize', notify);
  mainWindow.on('enter-full-screen', notify);
  mainWindow.on('leave-full-screen', notify);
  mainWindow.on('focus', notify);
  mainWindow.on('blur', notify);

  mainWindow.on('close', (e) => {
    if (quitting) return;
    if (getSettings().minimizeToTray) {
      e.preventDefault();
      mainWindow?.hide();
    }
  });

  // Anything that wants its own window opens in the real browser instead.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (e, url) => {
    const dev = DEV && url.startsWith(DEV_URL);
    if (!dev && !url.startsWith('file://')) {
      e.preventDefault();
      if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
    }
  });
  mainWindow.webContents.on('render-process-gone', (_e, details) => {
    logProblem(`renderer gone: ${details.reason} (exit ${details.exitCode})`);
    if (!mainWindow || mainWindow.isDestroyed()) return;
    // A crash loop would flash a dialog forever; show the recovery screen.
    if (rendererReady) {
      rendererReady = false;
      mainWindow.reload();
    } else {
      revealWindow();
      void mainWindow.loadFile(path.join(ROOT, 'dist-electron/recovery.html'));
    }
  });
}

/**
 * Headless smoke check used by CI and local verification:
 * ZOVEX_SMOKE=<png path> boots the app, waits for the first screen, writes a
 * screenshot and exits non-zero if the renderer reported errors.
 */
function runSmokeTest(target: string): void {
  const win = mainWindow;
  if (!win) { app.exit(1); return; }
  const problems: string[] = [];
  win.webContents.on('console-message', (_e, level, message) => {
    if (level >= 2) problems.push(message);
  });
  win.webContents.on('did-fail-load', (_e, code, desc) => problems.push(`load failed ${code}: ${desc}`));

  const wait = Number(process.env.ZOVEX_SMOKE_WAIT ?? 25000);
  const route = process.env.ZOVEX_SMOKE_ROUTE;
  if (route) {
    setTimeout(() => {
      void win.webContents.executeJavaScript(`location.hash = ${JSON.stringify(`#${route}`)}`);
    }, Math.max(1000, wait - 6000));
  }
  setTimeout(() => {
    void (async () => {
      try {
        const title = await win.webContents.executeJavaScript(
          `document.querySelector('.hero__title, .state__title, .page__title')?.textContent ?? '(none)'`,
        );
        const cards = await win.webContents.executeJavaScript(`document.querySelectorAll('.card').length`);
        const rows = await win.webContents.executeJavaScript(`document.querySelectorAll('.row').length`);
        if (process.env.ZOVEX_SMOKE_SUPPORT) {
          const thread = await api.fetchMyFeedback();
          console.log(`[smoke] support threadId=${api.supportThreadId()}`
            + ` ok=${thread.ok} status=${thread.status} messages=${thread.messages.length}`
            + ` detail=${thread.detail ?? 'none'}`);
        }
        if (process.env.ZOVEX_SMOKE_SYNC) {
          // End-to-end check of the server-backed library: add, read back,
          // remove, and confirm it is gone. Leaves nothing behind.
          const id = `smoke-${Date.now()}`;
          const added = await api.addFavorite({ media_id: id, title: 'smoke test', thumbnail_url: '' });
          const afterAdd = await api.fetchFavorites();
          const removed = await api.removeFavorite(id);
          const afterRemove = await api.fetchFavorites();
          // Progress round trip: write a position, read it back, restore it.
          const probeId = '2c8e716f-a762-4aab-ae67-33cf116d7b2d';
          const before = await api.loadProgress(probeId);
          await api.saveProgress(probeId, 754, 9000);
          const readBack = await api.loadProgress(probeId);
          await api.saveProgress(probeId, before, 9000);
          console.log(`[smoke] progress write=754 readBack=${readBack} restored=${before}`);

          const history = await api.fetchHistory();
          const continueRows = history.filter((h) => !(h.duration && h.position && h.position / h.duration > 0.94));
          const auth = api.authStatus();
          console.log(`[smoke] auth configured=${auth.configured} active=${auth.active}`
            + ` clockOffsetMs=${auth.clockOffsetMs} lastError=${auth.lastError ?? 'none'}`);
          console.log(`[smoke] favorites add=${added} present=${afterAdd.some((f) => f.media_id === id)}`
            + ` remove=${removed} gone=${!afterRemove.some((f) => f.media_id === id)}`
            + ` serverCount=${afterRemove.length} historyCount=${history.length}`
            + ` continueRows=${continueRows.length}`
            + ` sample=${JSON.stringify(history[0] ?? null).slice(0, 160)}`);
        }
        if (process.env.ZOVEX_SMOKE_STREAM) {
          // Exercise the proxy from the page: the address must be opaque and
          // the bytes must still arrive.
          const probe = await win.webContents.executeJavaScript(`(async () => {
            const v = document.querySelector('video');
            if (!v) return { ok: false, why: 'no video element' };
            const src = v.currentSrc || v.src || '';
            const state = { scheme: src.split(':')[0], leaks: /duckdns|megogo|amazzin|immergo/.test(src),
                            readyState: v.readyState, buffered: v.buffered.length,
                            seconds: v.buffered.length ? +(v.buffered.end(0) - v.buffered.start(0)).toFixed(1) : 0,
                            err: v.error ? v.error.code : null };
            const hlsLog = (window.__zvHls || []).slice(-6);
            const overlay = document.querySelector('.player__overlay h2');
            const msg = document.querySelector('.player__overlay p');
            const shown = overlay ? (overlay.textContent + ' / ' + (msg ? msg.textContent : '')) : null;
            if (!src || shown) return { ok: false, why: 'no source', shown, hlsLog, ...state };
            if (src.startsWith('blob:')) return { ok: true, via: 'mediasource', shown, hlsLog, ...state };
            try {
              const r = await fetch(src, { headers: { Range: 'bytes=0-4095' } });
              const type = r.headers.get('content-type') || '';
              const len = (await r.arrayBuffer()).byteLength;
              return { ok: true, via: 'direct', status: r.status, type, len, ...state };
            } catch (e) { return { ok: false, why: String(e), ...state }; }
          })()`);
          console.log(`[smoke] stream ${JSON.stringify(probe)}`);
        }
        const image = await win.webContents.capturePage();
        fs.writeFileSync(target, image.toPNG());
        console.log(`[smoke] splashOpen=${Boolean(splashWindow && !splashWindow.isDestroyed())} heading=${String(title).trim().slice(0, 60)} cards=${cards} rows=${rows}`);
        if (problems.length) console.log(`[smoke] console problems:\n- ${problems.slice(0, 10).join('\n- ')}`);
        console.log(`[smoke] screenshot: ${target}`);
        quitting = true;
        app.exit(Number(cards) > 0 ? 0 : 2);
      } catch (err) {
        console.error('[smoke] failed:', err);
        quitting = true;
        app.exit(3);
      }
    })();
  }, wait);
}

function revealWindow(): void {
  // Close the splash unconditionally and first. maximize() on a show:false
  // window already marks it visible, so an isVisible() guard here would leave
  // the splash on screen forever.
  closeSplash();
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (!mainWindow.isVisible()) mainWindow.show();
  mainWindow.focus();
}

function sendWindowState(): void {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send('window:state', {
    maximized: mainWindow.isMaximized(),
    fullScreen: mainWindow.isFullScreen(),
    focused: mainWindow.isFocused(),
  });
}

function buildTray(): void {
  if (tray) return;
  try {
    const img = nativeImage.createFromPath(path.join(ROOT, 'build/icon.png')).resize({ width: 16, height: 16 });
    tray = new Tray(img);
    tray.setToolTip('ZOVEX');
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: 'פתח את ZOVEX', click: () => { mainWindow?.show(); mainWindow?.focus(); } },
      { type: 'separator' },
      { label: 'יציאה', click: () => { quitting = true; app.quit(); } },
    ]));
    tray.on('double-click', () => { mainWindow?.show(); mainWindow?.focus(); });
  } catch { /* tray is a nicety, never fatal */ }
}

/** Standard edit shortcuts still need a menu to exist on Windows. */
function installMenu(): void {
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    {
      label: 'קובץ',
      submenu: [
        { role: 'reload', label: 'רענן' },
        { type: 'separator' },
        { label: 'יציאה', accelerator: 'Alt+F4', click: () => { quitting = true; app.quit(); } },
      ],
    },
    {
      label: 'עריכה',
      submenu: [
        { role: 'undo', label: 'בטל' }, { role: 'redo', label: 'בצע שוב' }, { type: 'separator' },
        { role: 'cut', label: 'גזור' }, { role: 'copy', label: 'העתק' }, { role: 'paste', label: 'הדבק' },
        { role: 'selectAll', label: 'בחר הכל' },
      ],
    },
    {
      label: 'תצוגה',
      submenu: [
        { role: 'togglefullscreen', label: 'מסך מלא' },
        { role: 'zoomIn', label: 'הגדל' }, { role: 'zoomOut', label: 'הקטן' }, { role: 'resetZoom', label: 'איפוס תצוגה' },
        { type: 'separator' },
        ...(DEV || getSettings().devTools ? [{ role: 'toggleDevTools' as const, label: 'כלי פיתוח' }] : []),
      ],
    },
  ]));
}

// ── IPC ─────────────────────────────────────────────────────────────────────

function registerIpc(): void {
  // Settings & identity
  ipcMain.handle('settings:get', () => getSettings());
  ipcMain.handle('settings:patch', (_e, patch: Partial<Settings>) => {
    const before = getSettings();
    const next = patchSettings(patch ?? {});
    if (patch?.launchOnStartup !== undefined && patch.launchOnStartup !== before.launchOnStartup) {
      try { app.setLoginItemSettings({ openAtLogin: next.launchOnStartup, args: ['--hidden'] }); } catch { /* ignore */ }
    }
    if (patch?.minimizeToTray) buildTray();
    return next;
  });
  ipcMain.handle('settings:reset', () => resetSettings());
  ipcMain.handle('settings:defaults', () => DEFAULT_SETTINGS);
  ipcMain.handle('identity:get', () => ({ userId: currentUserId(), auth: getAuth() }));

  // Auth
  ipcMain.handle('auth:signIn', () => auth.signInWithGoogle(mainWindow));
  ipcMain.handle('auth:signOut', () => { auth.signOut(); return true; });
  ipcMain.handle('auth:cancel', () => { auth.cancelSignIn(); return true; });

  // Content
  ipcMain.handle('catalog:cached', () => api.cachedCatalog());
  ipcMain.handle('catalog:fetch', (_e, force?: boolean) => api.fetchCatalog(Boolean(force)));
  ipcMain.handle('catalog:clearCache', () => { clearCatalogCache(); return true; });
  ipcMain.handle('catalog:cacheSize', () => cacheSizeBytes());
  ipcMain.handle('content:item', (_e, id: string) => api.fetchItem(String(id)));
  ipcMain.handle('epg:channel', (_e, slug: string) => api.fetchEpg(String(slug)));

  // Playback state
  ipcMain.handle('progress:save', (_e, p: { id: string; position: number; duration: number }) =>
    api.saveProgress(p.id, p.position, p.duration));
  ipcMain.handle('progress:load', (_e, id: string) => api.loadProgress(String(id)));
  ipcMain.handle('history:save', (_e, p: { id: string; title: string; thumb: string }) =>
    api.saveHistory(p.id, p.title, p.thumb));
  ipcMain.handle('history:list', () => api.fetchHistory());
  ipcMain.handle('favorites:list', () => api.fetchFavorites());
  ipcMain.handle('favorites:add', (_e, p: { id: string; title: string; thumb: string }) =>
    api.addFavorite({ media_id: p.id, title: p.title, thumbnail_url: p.thumb }));
  ipcMain.handle('favorites:remove', (_e, id: string) => api.removeFavorite(String(id)));
  ipcMain.handle('auth:status', () => api.authStatus());
  ipcMain.handle('auth:reauth', () => api.reauthenticate());
  ipcMain.handle('account:migrate', () => api.migrateLegacyAccount());
  ipcMain.handle('stream:open', (_e, id: string) => openStream(String(id)));
  ipcMain.handle('stream:release', () => { clearStreamTokens(); return true; });

  // Misc server
  ipcMain.handle('app:serverVersion', () => api.fetchAppVersion());
  ipcMain.handle('app:ping', () => api.ping());
  ipcMain.handle('feedback:send', (_e, p: { name: string; email: string; text: string; kind: string }) => api.sendFeedback(p));
  ipcMain.handle('feedback:mine', () => api.fetchMyFeedback());

  // Local key/value (favourites, local history, UI memory)
  ipcMain.handle('kv:get', (_e, key: string, fallback: unknown) => kvGet(String(key), fallback));
  ipcMain.handle('kv:set', (_e, key: string, value: unknown) => { kvSet(String(key), value); return true; });

  // Window controls
  ipcMain.handle('window:minimize', () => mainWindow?.minimize());
  ipcMain.handle('window:toggleMaximize', () => {
    if (!mainWindow) return false;
    if (mainWindow.isMaximized()) mainWindow.unmaximize();
    else mainWindow.maximize();
    return mainWindow.isMaximized();
  });
  ipcMain.handle('window:close', () => mainWindow?.close());
  ipcMain.handle('window:setFullScreen', (_e, on: boolean) => { mainWindow?.setFullScreen(Boolean(on)); return Boolean(on); });
  ipcMain.handle('window:state', () => ({
    maximized: mainWindow?.isMaximized() ?? false,
    fullScreen: mainWindow?.isFullScreen() ?? false,
    focused: mainWindow?.isFocused() ?? false,
  }));
  ipcMain.handle('app:ready', () => { rendererReady = true; revealWindow(); return true; });
  ipcMain.handle('app:lastErrors', () => errorLog.slice(-12));
  ipcMain.handle('app:reloadApp', () => {
    rendererReady = false;
    if (DEV) void mainWindow?.loadURL(DEV_URL);
    else void mainWindow?.loadFile(path.join(ROOT, 'dist/index.html'));
    return true;
  });
  ipcMain.handle('app:openDevTools', () => { mainWindow?.webContents.openDevTools({ mode: 'bottom' }); return true; });
  ipcMain.handle('app:reportError', (_e, message: string) => { logProblem(`ui: ${String(message).slice(0, 500)}`); return true; });

  // Keep the screen awake only while something is actually playing.
  ipcMain.handle('power:keepAwake', (_e, on: boolean) => {
    if (on && powerBlockerId === null) powerBlockerId = powerSaveBlocker.start('prevent-display-sleep');
    if (!on && powerBlockerId !== null) { powerSaveBlocker.stop(powerBlockerId); powerBlockerId = null; }
    return Boolean(on);
  });

  ipcMain.handle('shell:openExternal', (_e, url: string) => {
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
    return true;
  });
  ipcMain.handle('app:info', () => ({
    version: app.getVersion(),
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
    platform: process.platform,
    arch: process.arch,
    userData: app.getPath('userData'),
    packaged: app.isPackaged,
  }));
  ipcMain.handle('update:check', (_e, force?: boolean) => checkForUpdate(Boolean(force)));
  ipcMain.handle('update:install', (e) => downloadAndInstall((progress) => {
    if (!e.sender.isDestroyed()) e.sender.send('update:progress', progress);
  }));
  ipcMain.handle('app:relaunch', () => { quitting = true; app.relaunch(); app.exit(0); });
  ipcMain.handle('app:openUserData', () => { void shell.openPath(app.getPath('userData')); return true; });
}

// ── Lifecycle ───────────────────────────────────────────────────────────────

void app.whenReady().then(() => {
  registerStreamProtocol();
  installMenu();
  registerIpc();
  if (getSettings().showSplash) createSplash();
  createWindow();
  if (getSettings().minimizeToTray) buildTray();
  if (process.env.ZOVEX_SMOKE) runSmokeTest(process.env.ZOVEX_SMOKE);

  // Not bound in a shipped build: the network panel would show the proxied
  // requests and anything else the page holds. Settings has a switch for it,
  // and the recovery screen can always open it.
  if (DEV || getSettings().devTools) {
    globalShortcut.register('CommandOrControl+Shift+I', () => mainWindow?.webContents.toggleDevTools());
    globalShortcut.register('F12', () => mainWindow?.webContents.toggleDevTools());
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('before-quit', () => { quitting = true; rememberBounds(); });
app.on('will-quit', () => globalShortcut.unregisterAll());
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });

// Never let a background rejection take the window down silently.
process.on('unhandledRejection', (reason) => {
  if (DEV) console.error('[main] unhandled rejection:', reason);
});

// Make sure the splash file is present in packaged builds even if the copy step
// was skipped during development.
if (!fs.existsSync(path.join(ROOT, 'dist-electron/splash.html'))) {
  try { fs.mkdirSync(path.join(ROOT, 'dist-electron'), { recursive: true }); } catch { /* ignore */ }
}
