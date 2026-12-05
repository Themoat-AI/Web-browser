'use strict';
/**
 * Nova Browser — main process.
 * Windows, sessions, storage, downloads, permissions, network settings,
 * keyboard shortcuts, context menus, Chrome import, passwords, extensions
 * and auto-update.
 */
const {
  app, BrowserWindow, ipcMain, Menu, session, shell, clipboard,
  dialog, nativeTheme, webContents, nativeImage, screen
} = require('electron');
const path = require('path');
const fs = require('fs');
const store = require('./store');
const passwords = require('./passwords');
const importer = require('./importer');
const { isTrackerOrAd } = require('./shield');
const { SHORTCUTS, matchShortcut } = require('./shortcuts');

const isMac = process.platform === 'darwin';
const MAIN_PARTITION = 'persist:nova';
const WEBVIEW_PRELOAD = path.join(__dirname, 'webview-preload.js');
let privateCounter = 0;
const configuredSessions = new WeakSet();
const privateSessions = new WeakSet();
const chromeIds = new Set();      // webContents ids of our browser windows' UI
const shieldStats = new Map();    // webContentsId -> blocked count
const downloads = new Map();      // id -> { item, info }
const pendingLogins = new Map();  // offer id -> { url, username, password }
let downloadSeq = 0;
let offerSeq = 0;
let extensionsDir = null;

// ---------------------------------------------------------------- crash safety
process.on('uncaughtException', (e) => console.error('[nova] uncaught:', e));
process.on('unhandledRejection', (e) => console.error('[nova] unhandled:', e));

// ---------------------------------------------------------------- startup flags
app.commandLine.appendSwitch('enable-features', 'ParallelDownloading,BackForwardCache,WebUIDarkMode');
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.commandLine.appendSwitch('ignore-gpu-blocklist');
app.commandLine.appendSwitch('enable-gpu-rasterization');
app.commandLine.appendSwitch('enable-zero-copy');
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
app.setAppUserModelId && app.setAppUserModelId('com.nova.browser');

// ---------------------------------------------------------------- user agent
const CHROME_VER = process.versions.chrome;
const CHROME_MAJOR = CHROME_VER.split('.')[0];
const platformToken = isMac ? 'Macintosh; Intel Mac OS X 10_15_7'
  : process.platform === 'win32' ? 'Windows NT 10.0; Win64; x64' : 'X11; Linux x86_64';
// Real Chrome reports a frozen "major.0.0.0" version in its user agent.
const CHROME_UA = `Mozilla/5.0 (${platformToken}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${CHROME_MAJOR}.0.0.0 Safari/537.36`;
const FIREFOX_UA = `Mozilla/5.0 (${platformToken.replace('Intel Mac OS X 10_15_7', 'Intel Mac OS X 10.15')}; rv:140.0) Gecko/20100101 Firefox/140.0`;

const UA_PRESETS = {
  default: () => CHROME_UA,
  'chrome-windows': () => `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${CHROME_MAJOR}.0.0.0 Safari/537.36`,
  'chrome-mac': () => `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${CHROME_MAJOR}.0.0.0 Safari/537.36`,
  firefox: () => FIREFOX_UA,
  'safari-iphone': () => 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
  android: () => `Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${CHROME_MAJOR}.0.0.0 Mobile Safari/537.36`
};
function currentUA() {
  const s = store.getSettings();
  if (s.userAgent === 'custom' && s.customUserAgent) return s.customUserAgent;
  return (UA_PRESETS[s.userAgent] || UA_PRESETS.default)();
}
app.userAgentFallback = CHROME_UA;

// Google refuses sign-in from "embedded" Chromium browsers; presenting as Firefox on
// its login pages is the standard fix used by alternative browsers.
const isGoogleLogin = (url) => { try { return new URL(url).hostname === 'accounts.google.com'; } catch { return false; } };

// ---------------------------------------------------------------- helpers
function broadcast(channel, payload) {
  for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed() && chromeIds.has(w.webContents.id)) w.webContents.send(channel, payload);
}
function chromeWindows() { return BrowserWindow.getAllWindows().filter(w => !w.isDestroyed() && chromeIds.has(w.webContents.id)); }
function focusedChrome() {
  const f = BrowserWindow.getFocusedWindow();
  if (f && chromeIds.has(f.webContents.id)) return f;
  return chromeWindows()[0] || null;
}
function hostFor(contents) {
  if (contents.hostWebContents && !contents.hostWebContents.isDestroyed()) return contents.hostWebContents;
  const w = focusedChrome();
  return w ? w.webContents : null;
}

// ---------------------------------------------------------------- networking
async function applyNetworkSettings() {
  const s = store.getSettings();
  try {
    if (s.secureDns === 'off') app.configureHostResolver({ secureDnsMode: 'off' });
    else app.configureHostResolver({
      secureDnsMode: s.secureDns === 'secure' ? 'secure' : 'automatic',
      secureDnsServers: [(s.dohServer || '').trim() || 'https://cloudflare-dns.com/dns-query']
    });
  } catch (e) { console.warn('DNS config failed:', e.message); }
  const proxy = proxyConfig();
  const sessions = new Set([session.fromPartition(MAIN_PARTITION)]);
  for (const wc of webContents.getAllWebContents()) if (wc.session) sessions.add(wc.session);
  for (const ses of sessions) {
    try { await ses.setProxy(proxy); } catch (e) { console.warn('Proxy failed:', e.message); }
    ses.setUserAgent(currentUA());
  }
}
function proxyConfig() {
  const r = (store.getSettings().proxyRules || '').trim();
  return r ? { proxyRules: r, proxyBypassRules: '<local>' } : { mode: 'system' };
}

function configureSession(ses, { isPrivate }) {
  if (configuredSessions.has(ses)) return;
  configuredSessions.add(ses);
  if (isPrivate) privateSessions.add(ses);
  ses.setUserAgent(currentUA());
  ses.setProxy(proxyConfig()).catch(() => {});
  ses.setSpellCheckerLanguages && (() => { try { ses.setSpellCheckerLanguages([app.getLocale() || 'en-US']); } catch {} })();

  // Permissions: allowed by default (configurable).
  ses.setPermissionRequestHandler((wc, permission, callback, details) => {
    const policy = store.getSettings().permissions;
    if (policy === 'deny') return callback(false);
    if (policy === 'allow' || permission === 'fullscreen' || permission === 'clipboard-sanitized-write') return callback(true);
    const win = BrowserWindow.fromWebContents((wc && wc.hostWebContents) || wc) || focusedChrome();
    let origin = details.requestingUrl || '';
    try { origin = new URL(origin).host; } catch {}
    dialog.showMessageBox(win, {
      type: 'question', buttons: ['Allow', 'Block'], defaultId: 0, cancelId: 1,
      message: `${origin} wants to use: ${permission}`
    }).then(r => callback(r.response === 0)).catch(() => callback(false));
  });
  ses.setPermissionCheckHandler(() => store.getSettings().permissions !== 'deny');
  if (ses.setDevicePermissionHandler) ses.setDevicePermissionHandler(() => store.getSettings().permissions !== 'deny');

  ses.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (details, cb) => {
    const st = store.getSettings();
    if (st.shield && details.resourceType !== 'mainFrame' && isTrackerOrAd(details.url)) {
      if (details.webContentsId) {
        const n = (shieldStats.get(details.webContentsId) || 0) + 1;
        shieldStats.set(details.webContentsId, n);
        const wc = webContents.fromId(details.webContentsId);
        const host = wc && hostFor(wc);
        if (host && !host.isDestroyed()) host.send('shield-count', { webContentsId: details.webContentsId, count: n });
      }
      return cb({ cancel: true });
    }
    if (st.httpsUpgrade && details.resourceType === 'mainFrame' && details.url.startsWith('http://')) {
      const host = new URL(details.url).hostname;
      if (host !== 'localhost' && !/^[\d.]+$/.test(host) && !/\.(local|lan|internal|home)$/.test(host)) {
        return cb({ redirectURL: 'https://' + details.url.slice(7) });
      }
    }
    cb({});
  });

  ses.webRequest.onBeforeSendHeaders((details, cb) => {
    const st = store.getSettings();
    const headers = details.requestHeaders;
    if (st.doNotTrack) { headers['DNT'] = '1'; headers['Sec-GPC'] = '1'; }
    if ((st.userAgent || 'default') === 'default' && isGoogleLogin(details.url)) {
      headers['User-Agent'] = FIREFOX_UA;
      for (const k of Object.keys(headers)) if (/^sec-ch-ua/i.test(k)) delete headers[k];
    }
    cb({ requestHeaders: headers });
  });

  ses.on('will-download', (_event, item) => {
    const id = ++downloadSeq;
    const st = store.getSettings();
    const dir = st.downloadDir && fs.existsSync(st.downloadDir) ? st.downloadDir : app.getPath('downloads');
    if (!st.askWhereToSave) item.setSavePath(uniquePath(path.join(dir, item.getFilename())));
    const info = {
      id, filename: item.getFilename(), url: item.getURL(), total: item.getTotalBytes(),
      received: 0, state: 'progressing', savePath: item.getSavePath(), startTime: Date.now(), paused: false, isPrivate
    };
    downloads.set(id, { item, info });
    broadcast('download-updated', info);
    let last = 0;
    item.on('updated', (_e, state) => {
      info.state = state; info.received = item.getReceivedBytes(); info.total = item.getTotalBytes();
      info.paused = item.isPaused(); info.savePath = item.getSavePath(); info.filename = path.basename(info.savePath || info.filename);
      const now = Date.now(); if (now - last > 250) { last = now; broadcast('download-updated', info); }
    });
    item.once('done', (_e, state) => {
      info.state = state; info.received = item.getReceivedBytes(); info.savePath = item.getSavePath();
      info.filename = path.basename(info.savePath || info.filename);
      broadcast('download-updated', info);
      if (!isPrivate) store.addDownload(info);
      if (state === 'completed' && isMac) app.dock && app.dock.downloadFinished(info.savePath);
    });
  });
}

function uniquePath(p) {
  if (!fs.existsSync(p)) return p;
  const ext = path.extname(p); const base = p.slice(0, p.length - ext.length);
  for (let i = 1; ; i++) { const c = `${base} (${i})${ext}`; if (!fs.existsSync(c)) return c; }
}

// ---------------------------------------------------------------- windows
function validBounds(b) {
  if (!b || !b.width || !b.height) return null;
  const visible = screen.getAllDisplays().some(d => {
    const a = d.workArea;
    return b.x + 100 < a.x + a.width && b.x + b.width - 100 > a.x && b.y >= a.y - 20 && b.y + 60 < a.y + a.height;
  });
  return visible ? b : null;
}

function titleBarColors(isPrivate) {
  const s = store.getSettings();
  const light = !isPrivate && (s.theme === 'light' || (s.theme === 'system' && !nativeTheme.shouldUseDarkColors));
  if (isPrivate) return { color: '#170e2a', symbolColor: '#e8eaf0' };
  return light ? { color: '#eef0f4', symbolColor: '#1a1d24' } : { color: '#111318', symbolColor: '#e8eaf0' };
}

function createWindow({ isPrivate = false, urls = null } = {}) {
  const partition = isPrivate ? `private-${++privateCounter}` : MAIN_PARTITION;
  configureSession(session.fromPartition(partition), { isPrivate });

  const s = store.getSettings();
  const saved = !isPrivate && chromeWindows().length === 0 ? validBounds(s.windowState) : null;
  const offset = chromeWindows().length * 24;
  const colors = titleBarColors(isPrivate);
  const win = new BrowserWindow({
    width: saved ? saved.width : 1360, height: saved ? saved.height : 880,
    x: saved ? saved.x : undefined, y: saved ? saved.y : undefined,
    minWidth: 520, minHeight: 360, show: false,
    title: isPrivate ? 'Nova Browser — Private' : 'Nova Browser',
    backgroundColor: colors.color,
    titleBarStyle: 'hidden',
    ...(isMac ? { trafficLightPosition: { x: 14, y: 13 } } : { titleBarOverlay: { ...colors, height: 40 } }),
    icon: path.join(__dirname, 'renderer', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: true,
      webviewTag: true, spellcheck: true
    }
  });
  if (!saved && offset) { const [x, y] = win.getPosition(); win.setPosition(x + offset, y + offset); }
  chromeIds.add(win.webContents.id);
  win.isPrivate = isPrivate;
  const chromeId = win.webContents.id;
  let shown = false;
  const reveal = () => { if (shown || win.isDestroyed()) return; shown = true; if (saved && saved.maximized) win.maximize(); win.show(); };
  win.once('ready-to-show', reveal);
  setTimeout(reveal, 1500); // never leave a window invisible if the first paint is slow
  win.on('closed', () => chromeIds.delete(chromeId));

  // Remember size/position of normal windows.
  if (!isPrivate) {
    const saveState = () => {
      if (win.isDestroyed() || win.isFullScreen()) return;
      const b = win.getNormalBounds();
      store.setSettings({ windowState: { ...b, maximized: win.isMaximized() } });
    };
    let t; const later = () => { clearTimeout(t); t = setTimeout(saveState, 500); };
    win.on('resize', later); win.on('move', later); win.on('close', saveState);
  }

  // Browser UI never navigates away; webviews get our safe preload only.
  win.webContents.on('will-navigate', (ev) => ev.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-attach-webview', (_ev, wp, params) => {
    wp.preload = WEBVIEW_PRELOAD;
    wp.nodeIntegration = false;
    wp.nodeIntegrationInSubFrames = false;
    wp.contextIsolation = true;
    wp.sandbox = true;
    wp.plugins = true;
    wp.spellcheck = true;
    if (params.src && /^(javascript|data:text\/html)/i.test(params.src) === false) { /* any http(s)/file src is fine */ }
  });
  win.webContents.on('before-input-event', (e, input) => handleShortcut(e, input, win.webContents));
  win.webContents.on('render-process-gone', (_e, d) => {
    console.error('UI process gone', d.reason);
    if (d.reason !== 'clean-exit' && !win.isDestroyed()) win.webContents.reload();
  });

  win.on('app-command', (_e, cmd) => {
    if (cmd === 'browser-backward') win.webContents.send('command', { cmd: 'back' });
    if (cmd === 'browser-forward') win.webContents.send('command', { cmd: 'forward' });
  });
  win.on('swipe', (_e, dir) => {
    if (dir === 'left') win.webContents.send('command', { cmd: 'back' });
    if (dir === 'right') win.webContents.send('command', { cmd: 'forward' });
  });
  win.on('enter-full-screen', () => win.webContents.send('window-state', 'fullscreen'));
  win.on('leave-full-screen', () => win.webContents.send('window-state', win.isMaximized() ? 'maximized' : 'normal'));
  win.on('maximize', () => win.webContents.send('window-state', 'maximized'));
  win.on('unmaximize', () => win.webContents.send('window-state', 'normal'));

  win.loadFile(path.join(__dirname, 'renderer', 'index.html'), {
    query: { private: isPrivate ? '1' : '0', partition, urls: urls ? JSON.stringify(urls) : '' }
  });
  return win;
}

// ---------------------------------------------------------------- keyboard shortcuts
// Handled here (before the page sees the key) so they work everywhere, on every OS,
// even when a web page has focus — and never fire twice.
function handleShortcut(event, input, contents) {
  if (input.type !== 'keyDown') return;
  const hit = matchShortcut(input, isMac);
  if (!hit) return;
  const isPopup = contents.getType() !== 'webview' && !chromeIds.has(contents.id);
  if (isPopup) {
    if (hit.cmd === 'close-tab') { event.preventDefault(); const w = BrowserWindow.fromWebContents(contents); w && w.close(); }
    return;
  }
  // Non-reserved shortcuts go to the web page first (see webview-preload 'nova:key').
  if (contents.getType() === 'webview' && !hit.reserved) return;
  event.preventDefault();
  runShortcut(hit, contents);
}

function runShortcut(hit, contents) {
  const host = contents.getType() === 'webview' ? contents.hostWebContents : contents;
  const win = host && BrowserWindow.fromWebContents(host);
  switch (hit.cmd) {
    case 'new-window': return createWindow();
    case 'new-private': return createWindow({ isPrivate: true });
    case 'close-window': return win && win.close();
    case 'fullscreen': return win && win.setFullScreen(!win.isFullScreen());
    default: if (host && !host.isDestroyed()) host.send('command', { cmd: hit.cmd, arg: hit.arg });
  }
}

// A key the web page did not handle (defaultPrevented == false): run the browser shortcut.
ipcMain.on('nova:key', (e, input) => {
  if (e.sender.getType() !== 'webview') return;
  const hit = matchShortcut(input, isMac);
  if (hit && !hit.reserved) runShortcut(hit, e.sender);
});

// ---------------------------------------------------------------- page contents
app.on('web-contents-created', (_e, contents) => {
  const type = contents.getType();
  if (type === 'webview') return setupPageContents(contents);
  if (type === 'window') setImmediate(() => { if (!contents.isDestroyed() && !chromeIds.has(contents.id)) setupPageContents(contents); });
  if (type === 'backgroundPage') contents.setUserAgent(CHROME_UA);
});

function setupPageContents(contents) {
  contents.setUserAgent(currentUA());
  contents.on('before-input-event', (e, input) => handleShortcut(e, input, contents));
  contents.on('did-start-navigation', (d) => {
    if (!d.isMainFrame || (store.getSettings().userAgent || 'default') !== 'default') return;
    const want = isGoogleLogin(d.url) ? FIREFOX_UA : currentUA();
    if (contents.getUserAgent() !== want) contents.setUserAgent(want);
  });
  contents.setWindowOpenHandler(({ url, disposition }) => {
    // Sized popups (e.g. "Sign in with Google/Apple/Microsoft") open as real windows so
    // window.opener keeps working. Nothing is blocked.
    if (disposition === 'new-window') {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: 520, height: 700, autoHideMenuBar: true, backgroundColor: '#ffffff',
          icon: path.join(__dirname, 'renderer', 'icon.png'),
          webPreferences: { preload: WEBVIEW_PRELOAD, contextIsolation: true, nodeIntegration: false, sandbox: true }
        }
      };
    }
    const host = hostFor(contents);
    if (host) host.send('open-tab', { url, background: disposition === 'background-tab', openerId: contents.id });
    return { action: 'deny' };
  });
  contents.on('context-menu', (_ev, params) => buildContextMenu(contents, params));
}

function buildContextMenu(contents, params) {
  const host = hostFor(contents);
  const send = (cmd, arg) => host && !host.isDestroyed() && host.send('command', { cmd, arg });
  const nav = contents.navigationHistory;
  const t = [];
  if (params.linkURL) {
    t.push(
      { label: 'Open Link in New Tab', click: () => send('open-url-bg', params.linkURL) },
      { label: 'Open Link in Split View', click: () => send('open-split', params.linkURL) },
      { label: 'Open Link in New Window', click: () => createWindow({ urls: [params.linkURL] }) },
      { label: 'Open Link in Private Window', click: () => createWindow({ isPrivate: true, urls: [params.linkURL] }) },
      { type: 'separator' },
      { label: 'Save Link As…', click: () => contents.downloadURL(params.linkURL) },
      { label: 'Copy Link Address', click: () => clipboard.writeText(params.linkURL) },
      { type: 'separator' }
    );
  }
  if (params.mediaType === 'image') {
    t.push(
      { label: 'Open Image in New Tab', click: () => send('open-url-bg', params.srcURL) },
      { label: 'Save Image As…', click: () => contents.downloadURL(params.srcURL) },
      { label: 'Copy Image', click: () => contents.copyImageAt(params.x, params.y) },
      { label: 'Copy Image Address', click: () => clipboard.writeText(params.srcURL) },
      { label: 'Search Image with Google Lens', click: () => send('open-url', 'https://lens.google.com/uploadbyurl?url=' + encodeURIComponent(params.srcURL)) },
      { type: 'separator' }
    );
  }
  if (params.mediaType === 'video' || params.mediaType === 'audio') {
    t.push(
      { label: 'Save Media As…', click: () => contents.downloadURL(params.srcURL), enabled: /^https?:/.test(params.srcURL) },
      { label: 'Copy Media Address', click: () => clipboard.writeText(params.srcURL) },
      { label: 'Picture in Picture', click: () => send('pip') },
      { label: 'Loop', type: 'checkbox', checked: !!(params.mediaFlags && params.mediaFlags.isLooping), click: () => contents.executeJavaScript(`(()=>{const v=document.elementFromPoint(${params.x},${params.y});if(v&&'loop' in v)v.loop=!v.loop})()`) },
      { type: 'separator' }
    );
  }
  if (params.selectionText && !params.isEditable) {
    const sel = params.selectionText.trim();
    const short = sel.length > 30 ? sel.slice(0, 30) + '…' : sel;
    t.push(
      { label: 'Copy', role: 'copy' },
      ...(/^(https?:\/\/)?[\w-]+(\.[\w-]+)+\S*$/.test(sel) ? [{ label: `Go to ${short}`, click: () => send('open-url', /^https?:/.test(sel) ? sel : 'https://' + sel) }] : []),
      { label: `Search for “${short}”`, click: () => send('search-bg', sel) },
      { label: `Translate “${short}”`, click: () => send('open-url', 'https://translate.google.com/?sl=auto&tl=en&op=translate&text=' + encodeURIComponent(sel)) },
      { type: 'separator' }
    );
  }
  if (params.isEditable) {
    for (const s of (params.dictionarySuggestions || []).slice(0, 5)) t.push({ label: s, click: () => contents.replaceMisspelling(s) });
    if (params.misspelledWord) t.push({ label: 'Add to Dictionary', click: () => contents.session.addWordToSpellCheckerDictionary(params.misspelledWord) }, { type: 'separator' });
    t.push({ role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' },
      { role: 'pasteAndMatchStyle' }, { role: 'selectAll' }, { type: 'separator' });
    if (params.formControlType === 'input-password' || /password/i.test(params.inputFieldType || '')) {
      t.push({ label: 'Generate Strong Password', click: () => {
        const pw = require('crypto').randomBytes(18).toString('base64').replace(/[+/=]/g, '').slice(0, 18) + '!7a';
        contents.insertText(pw); clipboard.writeText(pw);
      } }, { type: 'separator' });
    }
  }
  if (!params.linkURL && !params.selectionText && !params.isEditable && params.mediaType === 'none') {
    t.push(
      { label: 'Back', enabled: nav.canGoBack(), click: () => nav.goBack() },
      { label: 'Forward', enabled: nav.canGoForward(), click: () => nav.goForward() },
      { label: 'Reload', click: () => contents.reload() },
      { type: 'separator' },
      { label: 'Save Page As…', click: () => send('save-page') },
      { label: 'Print…', click: () => contents.print() },
      { label: 'Screenshot Page', click: () => send('screenshot') },
      { label: 'Reader Mode', click: () => send('reader') },
      { label: 'Translate Page', click: () => send('translate') },
      { label: 'View Page Source', click: () => send('open-url', 'view-source:' + contents.getURL()) },
      { type: 'separator' }
    );
  }
  t.push({ label: 'Inspect', click: () => contents.inspectElement(params.x, params.y) });
  Menu.buildFromTemplate(t).popup();
}

// ---------------------------------------------------------------- app menu
// Mainly for the macOS menu bar. Shortcuts are handled in handleShortcut(), which
// runs first and swallows the key, so menu accelerators never double-fire.
function buildAppMenu() {
  const c = (cmd, arg) => () => { const w = focusedChrome(); w && w.webContents.send('command', { cmd, arg }); };
  const acc = Object.fromEntries(SHORTCUTS.map(s => [s.cmd + (s.arg != null ? ':' + s.arg : ''), s.keys[0]]));
  const item = (label, cmd, arg, click) => ({ label, accelerator: acc[cmd + (arg != null ? ':' + arg : '')], click: click || c(cmd, arg), registerAccelerator: false });
  const template = [
    ...(isMac ? [{ role: 'appMenu' }] : []),
    { label: 'File', submenu: [
      item('New Tab', 'new-tab'), item('New Window', 'new-window', null, () => createWindow()),
      item('New Private Window', 'new-private', null, () => createWindow({ isPrivate: true })),
      item('Reopen Closed Tab', 'reopen-tab'), item('Open Location', 'focus-address'), item('Open File…', 'open-file'),
      item('Save Page As…', 'save-page'), item('Print…', 'print'), { type: 'separator' },
      item('Import from Chrome…', 'import'), { type: 'separator' },
      item('Close Tab', 'close-tab'), item('Close Window', 'close-window', null, () => { const w = focusedChrome(); w && w.close(); }),
      ...(isMac ? [] : [{ type: 'separator' }, { role: 'quit' }])
    ] },
    { label: 'Edit', submenu: [
      { role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' },
      { role: 'pasteAndMatchStyle' }, { role: 'selectAll' }, { type: 'separator' },
      item('Find in Page', 'find'), item('Command Palette', 'palette')
    ] },
    { label: 'View', submenu: [
      item('Reload', 'reload'), item('Hard Reload', 'hard-reload'), { type: 'separator' },
      item('Zoom In', 'zoom-in'), item('Zoom Out', 'zoom-out'), item('Actual Size', 'zoom-reset'), { type: 'separator' },
      item('Reader Mode', 'reader'), item('Split View', 'split'), item('Toggle Sidebar', 'sidebar'),
      item('Toggle Bookmarks Bar', 'bookmarks-bar'), item('Focus Mode', 'focus-mode'),
      item('Full Screen', 'fullscreen', null, () => { const w = focusedChrome(); w && w.setFullScreen(!w.isFullScreen()); }), { type: 'separator' },
      item('Developer Tools', 'devtools'), item('View Source', 'view-source')
    ] },
    { label: 'History', submenu: [item('Back', 'back'), item('Forward', 'forward'), item('Show History', 'panel', 'history'), item('Clear Browsing Data…', 'clear-data')] },
    { label: 'Bookmarks', submenu: [item('Bookmark This Page', 'bookmark'), item('Show Bookmarks', 'panel', 'bookmarks')] },
    { label: 'Tools', submenu: [
      item('Downloads', 'panel', 'downloads'), item('Passwords', 'panel', 'passwords'), item('Notes', 'panel', 'notes'),
      item('Screenshot Page', 'screenshot'), item('Picture in Picture', 'pip'), item('Mute / Unmute Tab', 'mute'),
      item('Settings', 'settings')
    ] },
    { role: 'windowMenu' }
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// ---------------------------------------------------------------- extensions
function extApi(ses) { return ses.extensions || ses; }
async function loadExtension(dir) {
  const ses = session.fromPartition(MAIN_PARTITION);
  const ext = await extApi(ses).loadExtension(dir, { allowFileAccess: true });
  return ext;
}
function extensionInfo(ext) {
  const m = ext.manifest || {};
  const action = m.action || m.browser_action || {};
  const icons = action.default_icon || m.icons || {};
  const iconRel = typeof icons === 'string' ? icons : icons[Object.keys(icons).sort((a, b) => b - a).find(k => +k <= 48) || Object.keys(icons)[0]];
  return {
    id: ext.id, folder: path.basename(ext.path), name: importer.resolveMsg(ext.path, m, m.name) || ext.name, version: ext.version,
    popup: action.default_popup || null, icon: iconRel ? 'file://' + path.join(ext.path, iconRel).replace(/\\/g, '/') : null,
    options: m.options_page || (m.options_ui && m.options_ui.page) || null
  };
}
async function loadAllExtensions() {
  if (!fs.existsSync(extensionsDir)) return;
  const disabled = new Set(store.getSettings().disabledExtensions || []);
  for (const id of fs.readdirSync(extensionsDir)) {
    if (disabled.has(id)) continue;
    try { await loadExtension(path.join(extensionsDir, id)); }
    catch (e) { console.warn('Extension failed to load', id, e.message); }
  }
}
function listExtensions() {
  const ses = session.fromPartition(MAIN_PARTITION);
  const loaded = extApi(ses).getAllExtensions().map(e => ({ ...extensionInfo(e), enabled: true }));
  const disabled = (store.getSettings().disabledExtensions || []).filter(f => !loaded.some(l => l.folder === f) && fs.existsSync(path.join(extensionsDir, f)))
    .map(id => { const m = importer.readJson(path.join(extensionsDir, id, 'manifest.json')) || {}; return { id, folder: id, name: importer.resolveMsg(path.join(extensionsDir, id), m, m.name) || id, version: m.version, enabled: false }; });
  return [...loaded, ...disabled];
}

// ---------------------------------------------------------------- IPC: settings & data
ipcMain.handle('store:get-settings', () => store.getSettings());
ipcMain.handle('store:set-settings', async (_e, patch) => {
  const s = store.setSettings(patch);
  if (patch.theme) nativeTheme.themeSource = patch.theme;
  if ('secureDns' in patch || 'dohServer' in patch || 'proxyRules' in patch || 'userAgent' in patch || 'customUserAgent' in patch) {
    await applyNetworkSettings();
    for (const wc of webContents.getAllWebContents()) if (wc.getType() === 'webview') wc.setUserAgent(currentUA());
  }
  if ('theme' in patch) for (const w of chromeWindows()) { try { w.setTitleBarOverlay && !isMac && w.setTitleBarOverlay(titleBarColors(w.isPrivate)); } catch {} }
  broadcast('settings-changed', s);
  return s;
});
ipcMain.handle('store:get-bookmarks', () => store.getBookmarks());
ipcMain.handle('store:add-bookmark', (_e, b) => { const r = store.addBookmark(b); broadcast('bookmarks-changed', r); return r; });
ipcMain.handle('store:remove-bookmark', (_e, url) => { const r = store.removeBookmark(url); broadcast('bookmarks-changed', r); return r; });
ipcMain.handle('store:update-bookmark', (_e, url, patch) => { const r = store.updateBookmark(url, patch); broadcast('bookmarks-changed', r); return r; });
ipcMain.handle('store:get-history', (_e, q, limit) => store.getHistory(q, limit));
ipcMain.handle('store:add-history', (_e, entry) => store.addHistory(entry));
ipcMain.handle('store:remove-history', (_e, url) => store.removeHistory(url));
ipcMain.handle('store:top-sites', (_e, n) => store.topSites(n));
ipcMain.handle('store:get-notes', () => store.getNotes());
ipcMain.handle('store:set-notes', (_e, text) => store.setNotes(text));
ipcMain.handle('store:get-session', () => store.getSession());
ipcMain.handle('store:set-session', (_e, data) => store.setSession(data));
ipcMain.handle('store:get-downloads', () => {
  const live = [...downloads.values()].map(d => d.info);
  const paths = new Set(live.map(d => d.savePath));
  return [...live.reverse(), ...store.getDownloads().filter(d => !paths.has(d.savePath))];
});
ipcMain.handle('store:clear-downloads', () => { store.clearDownloads(); for (const [k, d] of downloads) if (d.info.state !== 'progressing') downloads.delete(k); });

ipcMain.handle('download:action', (_e, id, action) => {
  const d = downloads.get(id);
  if (action === 'open' || action === 'show') {
    const p = d ? d.info.savePath : id;
    if (!p || typeof p !== 'string') return;
    return action === 'open' ? shell.openPath(p) : shell.showItemInFolder(p);
  }
  if (!d) return;
  if (action === 'pause') d.item.pause();
  if (action === 'resume' && d.item.canResume()) d.item.resume();
  if (action === 'cancel') d.item.cancel();
});

ipcMain.handle('clear-data', async (_e, what) => {
  const ses = session.fromPartition(MAIN_PARTITION);
  if (what.history) store.clearHistory();
  if (what.cache) await ses.clearCache();
  if (what.cookies) await ses.clearStorageData();
  if (what.downloads) store.clearDownloads();
  return true;
});

ipcMain.handle('window:action', (e, action) => {
  const w = BrowserWindow.fromWebContents(e.sender);
  if (action === 'new-window') return void createWindow();
  if (action === 'new-private') return void createWindow({ isPrivate: true });
  if (!w) return;
  if (action === 'minimize') w.minimize();
  if (action === 'maximize') w.isMaximized() ? w.unmaximize() : w.maximize();
  if (action === 'close') w.close();
  if (action === 'fullscreen') w.setFullScreen(!w.isFullScreen());
  if (action === 'enter-fullscreen') { w.htmlFs = !w.isFullScreen(); if (w.htmlFs) w.setFullScreen(true); }
  if (action === 'leave-fullscreen') { if (w.htmlFs) w.setFullScreen(false); w.htmlFs = false; }
});

ipcMain.handle('capture-page', async (_e, wcId, full) => {
  const wc = webContents.fromId(wcId);
  if (!wc) return null;
  if (full) {
    const dbg = wc.debugger; let attached = false;
    try {
      if (!dbg.isAttached()) { dbg.attach('1.3'); attached = true; }
      const m = await dbg.sendCommand('Page.getLayoutMetrics');
      const size = m.cssContentSize || m.contentSize;
      const r = await dbg.sendCommand('Page.captureScreenshot', {
        format: 'png', captureBeyondViewport: true,
        clip: { x: 0, y: 0, width: Math.ceil(size.width), height: Math.min(Math.ceil(size.height), 16000), scale: 1 }
      });
      return 'data:image/png;base64,' + r.data;
    } catch { /* fall back to visible area */ }
    finally { if (attached) try { dbg.detach(); } catch {} }
  }
  return (await wc.capturePage()).toDataURL();
});

ipcMain.handle('save-screenshot', async (e, dataUrl, name) => {
  const w = BrowserWindow.fromWebContents(e.sender);
  const { canceled, filePath } = await dialog.showSaveDialog(w, {
    defaultPath: path.join(app.getPath('pictures'), (name || 'screenshot').replace(/[\\/:*?"<>|]/g, '_').slice(0, 80) + '.png'),
    filters: [{ name: 'PNG', extensions: ['png'] }]
  });
  if (canceled || !filePath) return null;
  fs.writeFileSync(filePath, nativeImage.createFromDataURL(dataUrl).toPNG());
  return filePath;
});
ipcMain.handle('copy-image', (_e, dataUrl) => { clipboard.writeImage(nativeImage.createFromDataURL(dataUrl)); return true; });
ipcMain.handle('save-page', async (e, wcId, title) => {
  const wc = webContents.fromId(wcId);
  if (!wc) return;
  const w = BrowserWindow.fromWebContents(e.sender);
  const { canceled, filePath } = await dialog.showSaveDialog(w, {
    defaultPath: path.join(app.getPath('downloads'), (title || 'page').replace(/[\\/:*?"<>|]/g, '_').slice(0, 80) + '.html'),
    filters: [{ name: 'Web Page, Complete', extensions: ['html'] }]
  });
  if (canceled || !filePath) return;
  await wc.savePage(filePath, 'HTMLComplete');
  return filePath;
});
ipcMain.handle('open-file-dialog', async (e) => {
  const w = BrowserWindow.fromWebContents(e.sender);
  const { canceled, filePaths } = await dialog.showOpenDialog(w, { properties: ['openFile', 'multiSelections'] });
  return canceled ? [] : filePaths.map(p => require('url').pathToFileURL(p).href);
});
ipcMain.handle('choose-folder', async (e) => {
  const w = BrowserWindow.fromWebContents(e.sender);
  const { canceled, filePaths } = await dialog.showOpenDialog(w, { properties: ['openDirectory', 'createDirectory'] });
  return canceled ? null : filePaths[0];
});
ipcMain.handle('shield-count', (_e, wcId) => shieldStats.get(wcId) || 0);
ipcMain.on('shield-reset', (_e, wcId) => shieldStats.delete(wcId));
ipcMain.handle('app-info', () => ({
  version: app.getVersion(), chrome: process.versions.chrome, electron: process.versions.electron,
  node: process.versions.node, v8: process.versions.v8, platform: process.platform, arch: process.arch,
  userData: app.getPath('userData'), packaged: app.isPackaged, encryption: passwords.canEncrypt()
}));
ipcMain.handle('set-default-browser', () => {
  const ok = app.setAsDefaultProtocolClient('http') && app.setAsDefaultProtocolClient('https');
  if (process.platform === 'win32') shell.openExternal('ms-settings:defaultapps');
  return ok;
});

// ---------------------------------------------------------------- IPC: passwords
const senderIsPrivate = (wc) => privateSessions.has(wc.session);
ipcMain.handle('pw:get', (e, url) => {
  if (!store.getSettings().passwordManager) return [];
  return passwords.forUrl(url);
});
ipcMain.on('pw:used', (_e, id) => passwords.markUsed(id));
ipcMain.on('pw:captured', (e, { url, username, password }) => {
  const st = store.getSettings();
  if (!st.passwordManager || senderIsPrivate(e.sender) || !password) return;
  let host; try { host = new URL(url).hostname.replace(/^www\./, ''); } catch { return; }
  if ((st.neverSavePasswords || []).includes(passwords.siteKey(url))) return;
  const kind = passwords.classify(url, username, password);
  if (kind === 'same') return;
  const id = ++offerSeq;
  pendingLogins.set(id, { url, username, password });
  setTimeout(() => pendingLogins.delete(id), 10 * 60000);
  const h = hostFor(e.sender);
  if (h && !h.isDestroyed()) h.send('pw-offer', { id, host, username, update: kind === 'update' });
});
ipcMain.handle('pw:respond', (_e, id, action) => {
  const p = pendingLogins.get(id); pendingLogins.delete(id);
  if (!p) return false;
  if (action === 'save') passwords.upsert(p);
  if (action === 'never') {
    const st = store.getSettings();
    store.setSettings({ neverSavePasswords: [...new Set([...(st.neverSavePasswords || []), passwords.siteKey(p.url)])] });
  }
  return true;
});
ipcMain.handle('pw:list', () => passwords.list());
ipcMain.handle('pw:reveal', (_e, id) => passwords.reveal(id));
ipcMain.handle('pw:remove', (_e, id) => passwords.remove(id));
ipcMain.handle('pw:add', (_e, entry) => passwords.upsert(entry));
ipcMain.handle('pw:import-csv', async (e) => {
  const w = BrowserWindow.fromWebContents(e.sender);
  const { canceled, filePaths } = await dialog.showOpenDialog(w, {
    title: 'Choose the passwords CSV you exported from Chrome',
    properties: ['openFile'], filters: [{ name: 'CSV', extensions: ['csv'] }]
  });
  if (canceled || !filePaths[0]) return null;
  const result = passwords.importCsv(fs.readFileSync(filePaths[0], 'utf8'));
  const del = await dialog.showMessageBox(w, {
    type: 'question', buttons: ['Delete the CSV file', 'Keep it'], defaultId: 0, cancelId: 1,
    message: `Imported ${result.added + result.updated} passwords.`,
    detail: 'The CSV file contains your passwords in plain text. Nova recommends deleting it now that they are stored safely.'
  });
  if (del.response === 0) try { await shell.trashItem(filePaths[0]); } catch { try { fs.unlinkSync(filePaths[0]); } catch {} }
  return result;
});
ipcMain.handle('pw:export-csv', async (e) => {
  const w = BrowserWindow.fromWebContents(e.sender);
  const { canceled, filePath } = await dialog.showSaveDialog(w, { defaultPath: path.join(app.getPath('documents'), 'Nova Passwords.csv'), filters: [{ name: 'CSV', extensions: ['csv'] }] });
  if (canceled || !filePath) return null;
  fs.writeFileSync(filePath, passwords.exportCsv(), { mode: 0o600 });
  return filePath;
});

// ---------------------------------------------------------------- IPC: import
ipcMain.handle('import:detect', () => importer.detect().map(p => ({
  ...p,
  hasBookmarks: fs.existsSync(path.join(p.dir, 'Bookmarks')),
  hasHistory: fs.existsSync(path.join(p.dir, 'History')),
  extensions: importer.listExtensions(p.dir).length
})));
ipcMain.handle('import:run', async (_e, { dir, bookmarks, history, extensions, settings: prefs }) => {
  const profile = importer.detect().find(p => p.dir === dir);
  if (!profile) throw new Error('That browser profile no longer exists.');
  const res = { bookmarks: 0, history: 0, extensions: 0, extensionErrors: [], errors: [] };
  if (bookmarks) {
    try { res.bookmarks = store.importBookmarks(importer.readBookmarks(dir)); broadcast('bookmarks-changed', store.getBookmarks()); }
    catch (e) { res.errors.push('Bookmarks: ' + e.message); }
  }
  if (history) {
    try { res.history = store.importHistory(importer.readHistory(dir)); }
    catch (e) { res.errors.push('History: ' + e.message); }
  }
  if (extensions) {
    for (const ext of importer.listExtensions(dir)) {
      try { const dest = importer.copyExtension(ext, extensionsDir); await loadExtension(dest); res.extensions++; }
      catch (e) { res.extensionErrors.push(`${ext.name}: ${e.message.split('\n')[0]}`); }
    }
    broadcast('extensions-changed', listExtensions());
  }
  if (prefs) {
    const p = importer.readSearchAndHome(dir);
    if (p.homepage) store.setSettings({ homepage: p.homepage });
  }
  store.setSettings({ importedFrom: profile.name, firstRunDone: true });
  return res;
});

// ---------------------------------------------------------------- IPC: extensions
ipcMain.handle('ext:list', () => listExtensions());
ipcMain.handle('ext:load-unpacked', async (e) => {
  const w = BrowserWindow.fromWebContents(e.sender);
  const { canceled, filePaths } = await dialog.showOpenDialog(w, { title: 'Select an unpacked extension folder (with manifest.json)', properties: ['openDirectory'] });
  if (canceled || !filePaths[0]) return null;
  const src = filePaths[0];
  if (!fs.existsSync(path.join(src, 'manifest.json'))) throw new Error('That folder has no manifest.json.');
  const folder = (path.basename(src).replace(/[^\w.-]+/g, '_') || 'extension') + '-' + Date.now().toString(36);
  const dest = path.join(extensionsDir, folder);
  fs.cpSync(src, dest, { recursive: true });
  let ext;
  try { ext = await loadExtension(dest); } catch (err) { fs.rmSync(dest, { recursive: true, force: true }); throw err; }
  broadcast('extensions-changed', listExtensions());
  return ext.name;
});
const safeFolder = (f) => path.basename(String(f || ''));
const loadedByFolder = (folder) => extApi(session.fromPartition(MAIN_PARTITION)).getAllExtensions().find(e => path.basename(e.path) === folder);
ipcMain.handle('ext:toggle', async (_e, folder, enable) => {
  folder = safeFolder(folder);
  const set = new Set(store.getSettings().disabledExtensions || []);
  if (enable) { set.delete(folder); if (!loadedByFolder(folder)) await loadExtension(path.join(extensionsDir, folder)); }
  else { set.add(folder); const ext = loadedByFolder(folder); if (ext) try { extApi(session.fromPartition(MAIN_PARTITION)).removeExtension(ext.id); } catch {} }
  store.setSettings({ disabledExtensions: [...set] });
  broadcast('extensions-changed', listExtensions());
});
ipcMain.handle('ext:remove', async (_e, folder) => {
  folder = safeFolder(folder);
  if (!folder) return;
  const ext = loadedByFolder(folder);
  if (ext) try { extApi(session.fromPartition(MAIN_PARTITION)).removeExtension(ext.id); } catch {}
  fs.rmSync(path.join(extensionsDir, folder), { recursive: true, force: true });
  store.setSettings({ disabledExtensions: (store.getSettings().disabledExtensions || []).filter(x => x !== folder) });
  broadcast('extensions-changed', listExtensions());
});
ipcMain.handle('ext:open', (e, id, page, x, y) => {
  const parent = BrowserWindow.fromWebContents(e.sender);
  const pw = new BrowserWindow({
    width: page === 'options' ? 820 : 400, height: page === 'options' ? 640 : 560,
    parent: page === 'options' ? undefined : parent, autoHideMenuBar: true, show: false,
    frame: page === 'options', resizable: page === 'options',
    x: page === 'options' ? undefined : Math.round(x) - 400, y: page === 'options' ? undefined : Math.round(y),
    webPreferences: { partition: MAIN_PARTITION, contextIsolation: true, sandbox: true }
  });
  const ext = listExtensions().find(x => x.id === id);
  const target = page === 'options' ? ext && ext.options : ext && ext.popup;
  if (!target) { pw.destroy(); return false; }
  pw.loadURL(`chrome-extension://${id}/${target.replace(/^\//, '')}`);
  pw.once('ready-to-show', () => pw.show());
  if (page !== 'options') {
    let hadFocus = false;
    pw.on('focus', () => { hadFocus = true; });
    pw.on('blur', () => { if (hadFocus && !pw.isDestroyed() && !pw.webContents.isDevToolsOpened()) pw.close(); });
    // fit the popup to its content
    pw.webContents.on('did-finish-load', async () => {
      try {
        const [w, h] = await pw.webContents.executeJavaScript('[Math.max(document.documentElement.scrollWidth, document.body ? document.body.scrollWidth : 0), Math.max(document.documentElement.scrollHeight, document.body ? document.body.scrollHeight : 0)]');
        const W = Math.min(Math.max(w, 200), 800), H = Math.min(Math.max(h, 80), 600);
        pw.setBounds({ x: Math.round(x) - W, y: Math.round(y), width: W, height: H });
      } catch {}
    });
  }
  return true;
});

// ---------------------------------------------------------------- auto-update
let updater = null;
function initUpdater() {
  if (!app.isPackaged || process.env.NOVA_NO_UPDATE) return;
  try {
    ({ autoUpdater: updater } = require('electron-updater'));
    updater.autoDownload = true;
    updater.autoInstallOnAppQuit = true;
    updater.on('update-downloaded', (info) => broadcast('update-ready', info.version));
    updater.on('error', (e) => console.warn('update error:', e && e.message));
    const check = () => updater.checkForUpdates().catch(() => {});
    setTimeout(check, 10000);
    setInterval(check, 4 * 3600 * 1000);
  } catch (e) { console.warn('updater unavailable', e.message); }
}
ipcMain.handle('update:install', () => { if (updater) updater.quitAndInstall(); });
ipcMain.handle('update:check', async () => {
  if (!updater) return { status: app.isPackaged ? 'unavailable' : 'dev' };
  try { const r = await updater.checkForUpdates(); return { status: 'ok', version: r && r.updateInfo && r.updateInfo.version }; }
  catch (e) { return { status: 'error', message: e.message }; }
});

// ---------------------------------------------------------------- lifecycle
function urlsFromArgv(argv) {
  return argv.slice(app.isPackaged ? 1 : 2)
    .filter(a => !a.startsWith('-'))
    .filter(a => /^(https?|file|ftp):/i.test(a) || (fs.existsSync(a) && fs.statSync(a).isFile()))
    .map(a => /^(https?|file|ftp):/i.test(a) ? a : require('url').pathToFileURL(path.resolve(a)).href);
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', (_e, argv) => {
    const urls = urlsFromArgv(argv);
    const w = focusedChrome();
    if (w) {
      if (w.isMinimized()) w.restore();
      w.focus();
      for (const u of urls) w.webContents.send('open-tab', { url: u });
      if (!urls.length) w.webContents.send('command', { cmd: 'new-tab' });
    } else createWindow({ urls });
  });

  const pendingUrls = [];
  app.on('open-url', (e, url) => { // macOS
    e.preventDefault();
    const w = focusedChrome();
    if (w) w.webContents.send('open-tab', { url }); else pendingUrls.push(url);
  });
  app.on('open-file', (e, file) => {
    e.preventDefault();
    const url = require('url').pathToFileURL(file).href;
    const w = focusedChrome();
    if (w) w.webContents.send('open-tab', { url }); else pendingUrls.push(url);
  });

  app.whenReady().then(async () => {
    // Optional DRM (Netflix, Spotify…): only present in Widevine-enabled Electron builds.
    try { const { components } = require('electron'); if (components && components.whenReady) await components.whenReady(); } catch (e) { console.warn('Widevine not available:', e.message); }
    store.init(app.getPath('userData'));
    passwords.init(path.join(app.getPath('userData'), 'nova-data'));
    extensionsDir = path.join(app.getPath('userData'), 'nova-data', 'extensions');
    fs.mkdirSync(extensionsDir, { recursive: true });
    const s = store.getSettings();
    nativeTheme.themeSource = s.theme || 'dark';
    await applyNetworkSettings();
    configureSession(session.fromPartition(MAIN_PARTITION), { isPrivate: false });
    await loadAllExtensions();
    buildAppMenu();
    const urls = [...urlsFromArgv(process.argv), ...pendingUrls];
    createWindow({ urls: urls.length ? urls : null });
    initUpdater();
    app.on('activate', () => { if (chromeWindows().length === 0) createWindow(); });
  });

  nativeTheme.on('updated', () => {
    for (const w of chromeWindows()) { try { !isMac && w.setTitleBarOverlay(titleBarColors(w.isPrivate)); } catch {} }
  });
  app.on('window-all-closed', () => { if (!isMac) app.quit(); });
  app.on('before-quit', () => store.flush());
}
