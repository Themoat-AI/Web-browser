'use strict';
/**
 * Nova Browser — main process.
 * Owns windows, sessions, persistent storage, downloads, permissions,
 * secure DNS / proxy, the optional ad & tracker shield, context menus
 * and the application menu (which carries all keyboard shortcuts).
 */
const {
  app, BrowserWindow, ipcMain, Menu, session, shell, clipboard,
  dialog, nativeTheme, webContents, nativeImage
} = require('electron');
const path = require('path');
const fs = require('fs');
const store = require('./store');
const { isTrackerOrAd } = require('./shield');

const isMac = process.platform === 'darwin';
const MAIN_PARTITION = 'persist:nova';
let privateCounter = 0;
const configuredSessions = new WeakSet();
const shieldStats = new Map(); // webContentsId -> blocked count
const downloads = new Map();   // id -> { item, info }
let downloadSeq = 0;

// ---------------------------------------------------------------- startup flags
// Keep things unrestricted and fast.
app.commandLine.appendSwitch('enable-features', 'ParallelDownloading,BackForwardCache');
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.commandLine.appendSwitch('ignore-gpu-blocklist');
app.commandLine.appendSwitch('enable-gpu-rasterization');
app.commandLine.appendSwitch('enable-zero-copy');

// ---------------------------------------------------------------- helpers
function chromeUA() {
  // Present as plain Chrome so sites never block or degrade for "Electron".
  return session.defaultSession.getUserAgent()
    .replace(/\sElectron\/[\d.]+/, '')
    .replace(/\snova-browser\/[\d.]+/, '');
}

const UA_PRESETS = {
  default: () => chromeUA(),
  'chrome-windows': () => 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/' + process.versions.chrome + ' Safari/537.36',
  'chrome-mac': () => 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/' + process.versions.chrome + ' Safari/537.36',
  'firefox': () => 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0',
  'safari-iphone': () => 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
  'android': () => 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/' + process.versions.chrome + ' Mobile Safari/537.36'
};

function currentUA() {
  const s = store.getSettings();
  if (s.userAgent === 'custom' && s.customUserAgent) return s.customUserAgent;
  return (UA_PRESETS[s.userAgent] || UA_PRESETS.default)();
}

function broadcast(channel, payload) {
  for (const w of BrowserWindow.getAllWindows()) {
    if (!w.isDestroyed()) w.webContents.send(channel, payload);
  }
}

function focusedChrome() {
  return BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0];
}

function sendToFocused(cmd, arg) {
  const w = focusedChrome();
  if (w) w.webContents.send('command', { cmd, arg });
}

// ---------------------------------------------------------------- networking
async function applyNetworkSettings() {
  const s = store.getSettings();
  // Secure DNS (DNS-over-HTTPS) sidesteps DNS-level blocking and snooping.
  try {
    if (s.secureDns === 'off') {
      app.configureHostResolver({ secureDnsMode: 'off' });
    } else {
      const servers = (s.dohServer || '').trim() ? [s.dohServer.trim()] : ['https://cloudflare-dns.com/dns-query'];
      app.configureHostResolver({ secureDnsMode: s.secureDns === 'secure' ? 'secure' : 'automatic', secureDnsServers: servers });
    }
  } catch (e) { console.warn('DNS config failed:', e.message); }

  const proxyConfig = s.proxyRules && s.proxyRules.trim()
    ? { proxyRules: s.proxyRules.trim(), proxyBypassRules: '<local>' }
    : { mode: 'system' };
  const sessions = [session.fromPartition(MAIN_PARTITION)];
  for (const wc of webContents.getAllWebContents()) {
    if (wc.session && !sessions.includes(wc.session)) sessions.push(wc.session);
  }
  for (const ses of sessions) {
    try { await ses.setProxy(proxyConfig); } catch (e) { console.warn('Proxy failed:', e.message); }
    ses.setUserAgent(currentUA());
  }
}

function configureSession(ses, { isPrivate }) {
  if (configuredSessions.has(ses)) return;
  configuredSessions.add(ses);
  ses.setUserAgent(currentUA());
  const s = store.getSettings();
  if (s.proxyRules && s.proxyRules.trim()) ses.setProxy({ proxyRules: s.proxyRules.trim(), proxyBypassRules: '<local>' });

  // Permissions: nothing blocked by default (configurable in Settings).
  ses.setPermissionRequestHandler((wc, permission, callback, details) => {
    const policy = store.getSettings().permissions;
    if (policy === 'deny') return callback(false);
    if (policy === 'allow') return callback(true);
    const win = BrowserWindow.fromWebContents(wc.hostWebContents || wc) || focusedChrome();
    let origin = details.requestingUrl || '';
    try { origin = new URL(origin).origin; } catch {}
    dialog.showMessageBox(win, {
      type: 'question', buttons: ['Allow', 'Block'], defaultId: 0, cancelId: 1,
      message: `${origin} wants to use: ${permission}`
    }).then(r => callback(r.response === 0));
  });
  ses.setPermissionCheckHandler(() => store.getSettings().permissions !== 'deny');
  if (ses.setDevicePermissionHandler) ses.setDevicePermissionHandler(() => store.getSettings().permissions !== 'deny');

  // Optional ad & tracker shield (OFF by default — nothing is blocked unless you opt in).
  ses.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (details, cb) => {
    const st = store.getSettings();
    if (st.shield && details.resourceType !== 'mainFrame' && isTrackerOrAd(details.url)) {
      if (details.webContentsId) {
        const n = (shieldStats.get(details.webContentsId) || 0) + 1;
        shieldStats.set(details.webContentsId, n);
        const wc = webContents.fromId(details.webContentsId);
        if (wc && wc.hostWebContents && !wc.hostWebContents.isDestroyed()) {
          wc.hostWebContents.send('shield-count', { webContentsId: details.webContentsId, count: n });
        }
      }
      return cb({ cancel: true });
    }
    if (st.httpsUpgrade && details.resourceType === 'mainFrame' && details.url.startsWith('http://')) {
      const host = new URL(details.url).hostname;
      if (host !== 'localhost' && !/^\d+\.\d+\.\d+\.\d+$/.test(host) && !host.endsWith('.local')) {
        return cb({ redirectURL: 'https://' + details.url.slice(7) });
      }
    }
    cb({});
  });

  ses.webRequest.onBeforeSendHeaders((details, cb) => {
    const st = store.getSettings();
    const headers = details.requestHeaders;
    if (st.doNotTrack) { headers['DNT'] = '1'; headers['Sec-GPC'] = '1'; }
    cb({ requestHeaders: headers });
  });

  // Downloads
  ses.on('will-download', (event, item, wc) => {
    const id = ++downloadSeq;
    const st = store.getSettings();
    const dir = st.downloadDir || app.getPath('downloads');
    if (!st.askWhereToSave) {
      item.setSavePath(uniquePath(path.join(dir, item.getFilename())));
    }
    const info = {
      id, filename: item.getFilename(), url: item.getURL(), total: item.getTotalBytes(),
      received: 0, state: 'progressing', savePath: item.getSavePath(), startTime: Date.now(), paused: false,
      isPrivate
    };
    downloads.set(id, { item, info });
    broadcast('download-updated', info);
    item.on('updated', (_e, state) => {
      info.state = state; info.received = item.getReceivedBytes(); info.total = item.getTotalBytes();
      info.paused = item.isPaused(); info.savePath = item.getSavePath(); info.filename = path.basename(info.savePath || info.filename);
      broadcast('download-updated', info);
    });
    item.once('done', (_e, state) => {
      info.state = state; info.received = item.getReceivedBytes(); info.savePath = item.getSavePath();
      info.filename = path.basename(info.savePath || info.filename);
      broadcast('download-updated', info);
      if (!isPrivate) store.addDownload(info);
    });
  });
}

function uniquePath(p) {
  if (!fs.existsSync(p)) return p;
  const ext = path.extname(p); const base = p.slice(0, p.length - ext.length);
  for (let i = 1; ; i++) { const c = `${base} (${i})${ext}`; if (!fs.existsSync(c)) return c; }
}

// ---------------------------------------------------------------- windows
function createWindow({ isPrivate = false, urls = null } = {}) {
  const partition = isPrivate ? `private-${++privateCounter}` : MAIN_PARTITION;
  configureSession(session.fromPartition(partition), { isPrivate });

  const s = store.getSettings();
  const win = new BrowserWindow({
    width: 1400, height: 900, minWidth: 560, minHeight: 400,
    title: isPrivate ? 'Nova Browser — Private' : 'Nova Browser',
    backgroundColor: isPrivate ? '#1b1030' : '#111318',
    frame: isMac ? true : false,
    titleBarStyle: isMac ? 'hiddenInset' : undefined,
    icon: path.join(__dirname, 'renderer', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: true,
      spellcheck: true
    }
  });
  chromeIds.add(win.webContents.id);
  const chromeId = win.webContents.id;
  win.on('closed', () => chromeIds.delete(chromeId));
  // The browser chrome itself must never navigate away; webviews are locked down.
  win.webContents.on('will-navigate', (ev) => ev.preventDefault());
  win.webContents.on('will-attach-webview', (_ev, webPreferences) => {
    delete webPreferences.preload;
    webPreferences.nodeIntegration = false;
    webPreferences.contextIsolation = true;
    webPreferences.plugins = true;
  });
  // Mouse back/forward buttons (Windows / some Linux setups)
  win.on('app-command', (_e, cmd) => {
    if (cmd === 'browser-backward') win.webContents.send('command', { cmd: 'back' });
    if (cmd === 'browser-forward') win.webContents.send('command', { cmd: 'forward' });
  });
  win.on('swipe', (_e, dir) => {
    if (dir === 'left') win.webContents.send('command', { cmd: 'back' });
    if (dir === 'right') win.webContents.send('command', { cmd: 'forward' });
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'), {
    query: { private: isPrivate ? '1' : '0', partition, urls: urls ? JSON.stringify(urls) : '' }
  });
  win.on('maximize', () => win.webContents.send('window-state', 'maximized'));
  win.on('unmaximize', () => win.webContents.send('window-state', 'normal'));
  win.on('enter-full-screen', () => win.webContents.send('window-state', 'fullscreen'));
  win.on('leave-full-screen', () => win.webContents.send('window-state', win.isMaximized() ? 'maximized' : 'normal'));
  if (s.theme && s.theme !== 'system') nativeTheme.themeSource = s.theme;
  return win;
}

// Every page (tab webview or site popup) gets: links → tabs, context menu, Chrome UA.
const chromeIds = new Set();
app.on('web-contents-created', (_e, contents) => {
  const type = contents.getType();
  if (type === 'webview') return setupPageContents(contents);
  if (type === 'window') setImmediate(() => { if (!contents.isDestroyed() && !chromeIds.has(contents.id)) setupPageContents(contents); });
});

function hostFor(contents) {
  if (contents.hostWebContents && !contents.hostWebContents.isDestroyed()) return contents.hostWebContents;
  const w = BrowserWindow.getAllWindows().find(x => chromeIds.has(x.webContents.id) && !x.isDestroyed());
  return w ? w.webContents : null;
}

function setupPageContents(contents) {
  contents.setUserAgent(currentUA());
  contents.setWindowOpenHandler(({ url, disposition }) => {
    // Real popups (window.open with features — e.g. "Sign in with Google") stay real windows,
    // so login flows that need window.opener keep working. Popups are never blocked.
    if (disposition === 'new-window') {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: 520, height: 680, autoHideMenuBar: true, backgroundColor: '#ffffff',
          webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true }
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
  const t = [];
  if (params.linkURL) {
    t.push(
      { label: 'Open Link in New Tab', click: () => send('open-url-bg', params.linkURL) },
      { label: 'Open Link in New Window', click: () => createWindow({ urls: [params.linkURL] }) },
      { label: 'Open Link in Private Window', click: () => createWindow({ isPrivate: true, urls: [params.linkURL] }) },
      { label: 'Save Link As…', click: () => contents.downloadURL(params.linkURL) },
      { label: 'Copy Link Address', click: () => clipboard.writeText(params.linkURL) },
      { type: 'separator' }
    );
  }
  if (params.hasImageContents || params.mediaType === 'image') {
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
      { label: 'Save Media As…', click: () => contents.downloadURL(params.srcURL) },
      { label: 'Copy Media Address', click: () => clipboard.writeText(params.srcURL) },
      { label: 'Picture in Picture', click: () => send('pip') },
      { label: 'Loop', type: 'checkbox', checked: !!(params.mediaFlags && params.mediaFlags.isLooping), click: () => contents.executeJavaScript(`(()=>{const v=document.elementFromPoint(${params.x},${params.y});if(v&&v.loop!==undefined)v.loop=!v.loop})()`) },
      { type: 'separator' }
    );
  }
  if (params.selectionText) {
    const sel = params.selectionText.trim();
    const short = sel.length > 30 ? sel.slice(0, 30) + '…' : sel;
    t.push(
      { label: 'Copy', role: 'copy' },
      { label: `Search for “${short}”`, click: () => send('search-bg', sel) },
      { label: `Translate “${short}”`, click: () => send('open-url', 'https://translate.google.com/?sl=auto&tl=en&op=translate&text=' + encodeURIComponent(sel)) },
      { type: 'separator' }
    );
  }
  if (params.isEditable) {
    for (const s of (params.dictionarySuggestions || []).slice(0, 5)) {
      t.push({ label: s, click: () => contents.replaceMisspelling(s) });
    }
    if (params.misspelledWord) {
      t.push({ label: 'Add to Dictionary', click: () => contents.session.addWordToSpellCheckerDictionary(params.misspelledWord) }, { type: 'separator' });
    }
    t.push({ role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' },
      { role: 'pasteAndMatchStyle' }, { role: 'selectAll' }, { type: 'separator' });
  }
  if (!params.linkURL && !params.selectionText && !params.isEditable && !params.hasImageContents) {
    t.push(
      { label: 'Back', enabled: contents.navigationHistory ? contents.navigationHistory.canGoBack() : contents.canGoBack(), click: () => send('back') },
      { label: 'Forward', enabled: contents.navigationHistory ? contents.navigationHistory.canGoForward() : contents.canGoForward(), click: () => send('forward') },
      { label: 'Reload', click: () => send('reload') },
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
  t.push({ label: 'Inspect Element', click: () => { contents.inspectElement(params.x, params.y); if (contents.isDevToolsOpened()) contents.devToolsWebContents && contents.devToolsWebContents.focus(); } });
  Menu.buildFromTemplate(t).popup();
}

// ---------------------------------------------------------------- app menu (shortcuts)
function buildAppMenu() {
  const c = (cmd, arg) => () => sendToFocused(cmd, arg);
  const template = [
    ...(isMac ? [{ role: 'appMenu' }] : []),
    {
      label: 'File', submenu: [
        { label: 'New Tab', accelerator: 'CmdOrCtrl+T', click: c('new-tab') },
        { label: 'New Window', accelerator: 'CmdOrCtrl+N', click: () => createWindow() },
        { label: 'New Private Window', accelerator: 'CmdOrCtrl+Shift+N', click: () => createWindow({ isPrivate: true }) },
        { label: 'Reopen Closed Tab', accelerator: 'CmdOrCtrl+Shift+T', click: c('reopen-tab') },
        { label: 'Open Location', accelerator: 'CmdOrCtrl+L', click: c('focus-address') },
        { label: 'Open Location (alt)', accelerator: 'Alt+D', visible: false, click: c('focus-address') },
        { label: 'Open File…', accelerator: 'CmdOrCtrl+O', click: c('open-file') },
        { label: 'Save Page As…', accelerator: 'CmdOrCtrl+S', click: c('save-page') },
        { label: 'Print…', accelerator: 'CmdOrCtrl+P', click: c('print') },
        { type: 'separator' },
        { label: 'Close Tab', accelerator: 'CmdOrCtrl+W', click: c('close-tab') },
        { label: 'Close Tab (alt)', accelerator: 'CmdOrCtrl+F4', visible: false, click: c('close-tab') },
        { label: 'Close Window', accelerator: 'CmdOrCtrl+Shift+W', click: () => { const w = focusedChrome(); w && w.close(); } },
        ...(isMac ? [] : [{ type: 'separator' }, { role: 'quit' }])
      ]
    },
    {
      label: 'Edit', submenu: [
        { role: 'undo' }, { role: 'redo' }, { type: 'separator' },
        { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'pasteAndMatchStyle' }, { role: 'selectAll' },
        { type: 'separator' },
        { label: 'Find in Page', accelerator: 'CmdOrCtrl+F', click: c('find') },
        { label: 'Find Next', accelerator: 'F3', click: c('find-next') },
        { label: 'Find Previous', accelerator: 'Shift+F3', click: c('find-prev') },
        { label: 'Command Palette', accelerator: 'CmdOrCtrl+K', click: c('palette') },
        { label: 'Search Tabs', accelerator: 'CmdOrCtrl+Shift+A', click: c('palette', '>') }
      ]
    },
    {
      label: 'View', submenu: [
        { label: 'Reload', accelerator: 'CmdOrCtrl+R', click: c('reload') },
        { label: 'Reload (F5)', accelerator: 'F5', visible: false, click: c('reload') },
        { label: 'Hard Reload', accelerator: 'CmdOrCtrl+Shift+R', click: c('hard-reload') },
        { type: 'separator' },
        { label: 'Zoom In', accelerator: 'CmdOrCtrl+=', click: c('zoom-in') },
        { label: 'Zoom In (+)', accelerator: 'CmdOrCtrl+Plus', visible: false, click: c('zoom-in') },
        { label: 'Zoom Out', accelerator: 'CmdOrCtrl+-', click: c('zoom-out') },
        { label: 'Actual Size', accelerator: 'CmdOrCtrl+0', click: c('zoom-reset') },
        { type: 'separator' },
        { label: 'Reader Mode', accelerator: 'CmdOrCtrl+Shift+E', click: c('reader') },
        { label: 'Split View', accelerator: 'CmdOrCtrl+Shift+S', click: c('split') },
        { label: 'Toggle Sidebar', accelerator: 'CmdOrCtrl+B', click: c('sidebar') },
        { label: 'Toggle Bookmarks Bar', accelerator: 'CmdOrCtrl+Shift+B', click: c('bookmarks-bar') },
        { label: 'Focus Mode', accelerator: 'CmdOrCtrl+Shift+F', click: c('focus-mode') },
        { label: 'Full Screen', accelerator: isMac ? 'Ctrl+Cmd+F' : 'F11', click: () => { const w = focusedChrome(); w && w.setFullScreen(!w.isFullScreen()); } },
        { type: 'separator' },
        { label: 'Developer Tools', accelerator: 'F12', click: c('devtools') },
        { label: 'Developer Tools (alt)', accelerator: 'CmdOrCtrl+Shift+I', visible: false, click: c('devtools') },
        { label: 'View Source', accelerator: 'CmdOrCtrl+U', click: c('view-source') },
        { label: 'Browser UI DevTools', click: () => { const w = focusedChrome(); w && w.webContents.openDevTools({ mode: 'detach' }); } }
      ]
    },
    {
      label: 'History', submenu: [
        { label: 'Back', accelerator: 'Alt+Left', click: c('back') },
        { label: 'Forward', accelerator: 'Alt+Right', click: c('forward') },
        { label: 'Home', accelerator: 'Alt+Home', click: c('home') },
        { label: 'Show History', accelerator: 'CmdOrCtrl+H', click: c('panel', 'history') },
        { label: 'Clear Browsing Data…', accelerator: 'CmdOrCtrl+Shift+Delete', click: c('clear-data') }
      ]
    },
    {
      label: 'Bookmarks', submenu: [
        { label: 'Bookmark This Page', accelerator: 'CmdOrCtrl+D', click: c('bookmark') },
        { label: 'Show Bookmarks', accelerator: 'CmdOrCtrl+Shift+O', click: c('panel', 'bookmarks') }
      ]
    },
    {
      label: 'Tools', submenu: [
        { label: 'Downloads', accelerator: 'CmdOrCtrl+J', click: c('panel', 'downloads') },
        { label: 'Notes', accelerator: 'CmdOrCtrl+Shift+K', click: c('panel', 'notes') },
        { label: 'Screenshot Page', accelerator: 'CmdOrCtrl+Shift+X', click: c('screenshot') },
        { label: 'Picture in Picture', accelerator: 'CmdOrCtrl+Shift+P', click: c('pip') },
        { label: 'Mute / Unmute Tab', accelerator: 'CmdOrCtrl+M', click: c('mute') },
        { label: 'Duplicate Tab', accelerator: 'CmdOrCtrl+Shift+D', click: c('duplicate') },
        { label: 'Pin / Unpin Tab', accelerator: 'CmdOrCtrl+Shift+L', click: c('pin') },
        { label: 'Settings', accelerator: 'CmdOrCtrl+,', click: c('settings') }
      ]
    },
    {
      label: 'Tabs', submenu: [
        { label: 'Next Tab', accelerator: 'Ctrl+Tab', click: c('next-tab') },
        { label: 'Previous Tab', accelerator: 'Ctrl+Shift+Tab', click: c('prev-tab') },
        { label: 'Next Tab (PgDn)', accelerator: 'CmdOrCtrl+PageDown', visible: false, click: c('next-tab') },
        { label: 'Previous Tab (PgUp)', accelerator: 'CmdOrCtrl+PageUp', visible: false, click: c('prev-tab') },
        ...[1, 2, 3, 4, 5, 6, 7, 8].map(n => ({ label: `Tab ${n}`, accelerator: `CmdOrCtrl+${n}`, visible: false, click: c('goto-tab', n - 1) })),
        { label: 'Last Tab', accelerator: 'CmdOrCtrl+9', visible: false, click: c('goto-tab', -1) }
      ]
    },
    { role: 'windowMenu' }
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// ---------------------------------------------------------------- IPC
ipcMain.handle('store:get-settings', () => store.getSettings());
ipcMain.handle('store:set-settings', async (_e, patch) => {
  const s = store.setSettings(patch);
  if (patch.theme) nativeTheme.themeSource = patch.theme;
  if ('secureDns' in patch || 'dohServer' in patch || 'proxyRules' in patch || 'userAgent' in patch || 'customUserAgent' in patch) {
    await applyNetworkSettings();
    for (const wc of webContents.getAllWebContents()) if (wc.getType() === 'webview') wc.setUserAgent(currentUA());
  }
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
  const liveIds = new Set(live.map(d => d.savePath));
  return [...live.reverse(), ...store.getDownloads().filter(d => !liveIds.has(d.savePath))];
});
ipcMain.handle('store:clear-downloads', () => { store.clearDownloads(); for (const [k, d] of downloads) if (d.info.state !== 'progressing') downloads.delete(k); });

ipcMain.handle('download:action', (_e, id, action) => {
  const d = downloads.get(id);
  if (action === 'open' || action === 'show') {
    const p = d ? d.info.savePath : id;
    if (!p) return;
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
  if (!w) return;
  if (action === 'minimize') w.minimize();
  if (action === 'maximize') w.isMaximized() ? w.unmaximize() : w.maximize();
  if (action === 'close') w.close();
  if (action === 'new-window') createWindow();
  if (action === 'new-private') createWindow({ isPrivate: true });
  if (action === 'fullscreen') w.setFullScreen(!w.isFullScreen());
});

ipcMain.handle('save-screenshot', async (e, dataUrl, name) => {
  const w = BrowserWindow.fromWebContents(e.sender);
  const { canceled, filePath } = await dialog.showSaveDialog(w, {
    defaultPath: path.join(app.getPath('pictures'), (name || 'screenshot').replace(/[\\/:*?"<>|]/g, '_') + '.png'),
    filters: [{ name: 'PNG', extensions: ['png'] }]
  });
  if (canceled || !filePath) return null;
  fs.writeFileSync(filePath, nativeImage.createFromDataURL(dataUrl).toPNG());
  return filePath;
});

ipcMain.handle('capture-page', async (_e, wcId, full) => {
  const wc = webContents.fromId(wcId);
  if (!wc) return null;
  if (full) {
    // Full-page capture via the DevTools protocol (falls back to the visible area).
    const dbg = wc.debugger;
    let attached = false;
    try {
      if (!dbg.isAttached()) { dbg.attach('1.3'); attached = true; }
      const m = await dbg.sendCommand('Page.getLayoutMetrics');
      const size = m.cssContentSize || m.contentSize;
      const r = await dbg.sendCommand('Page.captureScreenshot', {
        format: 'png', captureBeyondViewport: true,
        clip: { x: 0, y: 0, width: Math.ceil(size.width), height: Math.min(Math.ceil(size.height), 16000), scale: 1 }
      });
      return 'data:image/png;base64,' + r.data;
    } catch (e) { /* fall through */ }
    finally { if (attached) try { dbg.detach(); } catch {} }
  }
  return (await wc.capturePage()).toDataURL();
});

ipcMain.handle('copy-image', (_e, dataUrl) => { clipboard.writeImage(nativeImage.createFromDataURL(dataUrl)); return true; });

ipcMain.handle('save-page', async (e, wcId, title) => {
  const wc = webContents.fromId(wcId);
  if (!wc) return;
  const w = BrowserWindow.fromWebContents(e.sender);
  const { canceled, filePath } = await dialog.showSaveDialog(w, {
    defaultPath: path.join(app.getPath('downloads'), (title || 'page').replace(/[\\/:*?"<>|]/g, '_') + '.html'),
    filters: [{ name: 'Web Page, Complete', extensions: ['html'] }]
  });
  if (canceled || !filePath) return;
  await wc.savePage(filePath, 'HTMLComplete');
  return filePath;
});

ipcMain.handle('open-file-dialog', async (e) => {
  const w = BrowserWindow.fromWebContents(e.sender);
  const { canceled, filePaths } = await dialog.showOpenDialog(w, { properties: ['openFile', 'multiSelections'] });
  return canceled ? [] : filePaths.map(p => 'file://' + p.replace(/\\/g, '/').replace(/^([A-Za-z]):/, '/$1:'));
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
  node: process.versions.node, v8: process.versions.v8, platform: process.platform, userData: app.getPath('userData')
}));
ipcMain.handle('set-default-browser', () => {
  const a = app.setAsDefaultProtocolClient('http');
  const b = app.setAsDefaultProtocolClient('https');
  return a && b;
});

// ---------------------------------------------------------------- lifecycle
function urlsFromArgv(argv) {
  return argv.slice(1).filter(a => /^(https?|file|ftp):/i.test(a) || (/\.(html?|pdf|svg|png|jpe?g|gif|txt)$/i.test(a) && fs.existsSync(a)))
    .map(a => /^[a-z]+:/i.test(a) && !/^[A-Za-z]:\\/.test(a) ? a : 'file://' + path.resolve(a));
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
    } else createWindow({ urls });
  });

  app.on('open-url', (e, url) => { // macOS
    e.preventDefault();
    const w = focusedChrome();
    if (w) w.webContents.send('open-tab', { url }); else app.whenReady().then(() => createWindow({ urls: [url] }));
  });

  app.whenReady().then(async () => {
    store.init(app.getPath('userData'));
    const s = store.getSettings();
    if (s.theme && s.theme !== 'system') nativeTheme.themeSource = s.theme;
    await applyNetworkSettings();
    buildAppMenu();
    const urls = urlsFromArgv(process.argv);
    createWindow({ urls: urls.length ? urls : null });
    app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
  });

  app.on('window-all-closed', () => { if (!isMac) app.quit(); });
  app.on('before-quit', () => store.flush());
}
