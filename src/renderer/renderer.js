'use strict';
/* Nova Browser — browser chrome (tabs, omnibox, panels, palette, settings). */

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const h = (tag, props = {}, ...kids) => {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'html') el.innerHTML = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat()) if (k != null && k !== false) el.append(k instanceof Node ? k : document.createTextNode(k));
  return el;
};
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };

const params = new URLSearchParams(location.search);
const IS_PRIVATE = params.get('private') === '1';
const PARTITION = params.get('partition') || 'persist:nova';
const INITIAL_URLS = params.get('urls') ? JSON.parse(params.get('urls')) : null;
const NEWTAB_PAGE = new URL('../pages/newtab.html', location.href).href;
const ERROR_PAGE = 'nova-error:'; // legacy (errors now render in place)

const ICONS = {
  globe: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3.5 3 14.5 0 18M12 3c-3 3.5-3 14.5 0 18"/></svg>',
  search: '<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/></svg>',
  clock: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
  star: '<svg viewBox="0 0 24 24"><path d="M12 3l2.8 5.7 6.2.9-4.5 4.4 1 6.2L12 17.3 6.5 20.2l1-6.2L3 9.6l6.2-.9z"/></svg>',
  tab: '<svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 9h18"/></svg>',
  bolt: '<svg viewBox="0 0 24 24"><path d="M13 2L4 14h7l-1 8 9-12h-7z"/></svg>',
  x: '<svg viewBox="0 0 24 24"><path d="M7 7l10 10M17 7L7 17"/></svg>',
  speaker: '<svg viewBox="0 0 24 24"><path d="M4 9h4l5-4v14l-5-4H4z"/><path d="M16 9a4 4 0 0 1 0 6M18.5 6.5a8 8 0 0 1 0 11"/></svg>',
  muted: '<svg viewBox="0 0 24 24"><path d="M4 9h4l5-4v14l-5-4H4z"/><path d="M17 9l5 6M22 9l-5 6"/></svg>',
  warn: '<svg viewBox="0 0 24 24"><path d="M12 3l10 18H2z"/><path d="M12 10v5M12 18v.01"/></svg>',
  folder: '<svg viewBox="0 0 24 24"><path d="M3 6a1 1 0 0 1 1-1h5l2 2h9a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z"/></svg>',
  key: '<svg viewBox="0 0 24 24"><circle cx="8" cy="15" r="4"/><path d="M11 12l9-9M17 6l3 3M15 8l2 2"/></svg>',
  puzzle: '<svg viewBox="0 0 24 24"><path d="M9 4a2 2 0 1 1 4 0v2h4v4h-2a2 2 0 1 0 0 4h2v4h-4v-2a2 2 0 1 0-4 0v2H5v-4h2a2 2 0 1 0 0-4H5V6h4z"/></svg>',
  chevron: '<svg viewBox="0 0 24 24"><path d="M7 6l5 6-5 6M13 6l5 6-5 6"/></svg>',
  plus: '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>'
};

const ENGINES = {
  google: { name: 'Google', url: 'https://www.google.com/search?q=%s' },
  duckduckgo: { name: 'DuckDuckGo', url: 'https://duckduckgo.com/?q=%s' },
  bing: { name: 'Bing', url: 'https://www.bing.com/search?q=%s' },
  brave: { name: 'Brave Search', url: 'https://search.brave.com/search?q=%s' },
  startpage: { name: 'Startpage', url: 'https://www.startpage.com/do/search?q=%s' },
  ecosia: { name: 'Ecosia', url: 'https://www.ecosia.org/search?q=%s' },
  yahoo: { name: 'Yahoo', url: 'https://search.yahoo.com/search?p=%s' },
  perplexity: { name: 'Perplexity', url: 'https://www.perplexity.ai/search?q=%s' },
  custom: { name: 'Custom', url: '' }
};
// Quick "bang" shortcuts in the omnibox: "!yt cats", "!w moon", ...
const BANGS = {
  yt: 'https://www.youtube.com/results?search_query=%s', w: 'https://en.wikipedia.org/wiki/Special:Search?search=%s',
  gh: 'https://github.com/search?q=%s', r: 'https://www.reddit.com/search/?q=%s', a: 'https://www.amazon.com/s?k=%s',
  m: 'https://www.google.com/maps/search/%s', i: 'https://www.google.com/search?tbm=isch&q=%s', so: 'https://stackoverflow.com/search?q=%s',
  ddg: 'https://duckduckgo.com/?q=%s', g: 'https://www.google.com/search?q=%s', b: 'https://www.bing.com/search?q=%s',
  npm: 'https://www.npmjs.com/search?q=%s', mdn: 'https://developer.mozilla.org/en-US/search?q=%s', t: 'https://translate.google.com/?sl=auto&tl=en&text=%s',
  x: 'https://x.com/search?q=%s', imdb: 'https://www.imdb.com/find/?q=%s', ai: 'https://www.perplexity.ai/search?q=%s'
};

let settings = {};
let bookmarks = [];
const tabs = [];
let activeId = null;
let split = null; // { left, right }
let tabSeq = 0;
const closedTabs = [];
const downloads = new Map();

// ============================================================ URL helpers
function searchUrl(q) {
  const m = q.match(/^!(\w+)\s+(.+)$/) || q.match(/^(.+?)\s+!(\w+)$/);
  if (m) {
    const [key, term] = q.startsWith('!') ? [m[1], m[2]] : [m[2], m[1]];
    if (BANGS[key.toLowerCase()]) return BANGS[key.toLowerCase()].replace('%s', encodeURIComponent(term));
  }
  const tpl = settings.searchEngine === 'custom' && settings.customSearchUrl ? settings.customSearchUrl : (ENGINES[settings.searchEngine] || ENGINES.google).url;
  return tpl.replace('%s', encodeURIComponent(q));
}

function toUrl(input) {
  const s = input.trim();
  if (!s) return null;
  if (/^nova:\/\//i.test(s)) return s.toLowerCase();
  if (/^(https?|file|ftp|data|blob|view-source|chrome|about|javascript|mailto|magnet):/i.test(s)) return s;
  if (/^[a-z]:\\/i.test(s) || s.startsWith('/')) return 'file://' + s.replace(/\\/g, '/');
  if (/\s/.test(s)) return searchUrl(s);
  if (/^(localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0)(:\d+)?(\/.*)?$/i.test(s)) return 'http://' + s;
  if (/^(\d{1,3}\.){3}\d{1,3}(:\d+)?(\/.*)?$/.test(s)) return 'http://' + s;
  if (/^[^\s/]+\.[a-z]{2,63}(:\d+)?([/?#].*)?$/i.test(s) || /^[^\s/]+\.(onion|i2p|local|lan|internal)([/?#].*)?$/i.test(s)) return 'https://' + s;
  if (/^[\w-]+:\d+/.test(s)) return 'http://' + s;
  return searchUrl(s);
}

function isNewTab(u) { return !u || u === 'nova://newtab' || u.startsWith(NEWTAB_PAGE); }
function isErrorPage(u) { return u && u.startsWith(ERROR_PAGE); }

function realUrl(u) {
  if (isNewTab(u)) return 'nova://newtab';
  if (isErrorPage(u)) { try { return new URL(u).searchParams.get('url') || u; } catch { return u; } }
  return u;
}
function displayUrl(u) {
  const r = realUrl(u);
  return r === 'nova://newtab' ? '' : r;
}
function faviconFor(url) {
  try { const host = new URL(url).hostname; return host ? `https://www.google.com/s2/favicons?domain=${host}&sz=32` : ''; } catch { return ''; }
}
function hostOf(url) { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return url; } }

async function newTabSrc() {
  const top = IS_PRIVATE ? [] : await nova.topSites(8);
  const sites = [...top];
  for (const b of bookmarks) { if (sites.length >= 8) break; if (!sites.some(s => hostOf(s.url) === hostOf(b.url))) sites.push({ url: b.url, title: b.title }); }
  const data = {
    sites: sites.slice(0, 8), engine: settings.searchEngine === 'custom' ? 'Custom' : (ENGINES[settings.searchEngine] || ENGINES.google).name,
    searchTpl: settings.searchEngine === 'custom' && settings.customSearchUrl ? settings.customSearchUrl : (ENGINES[settings.searchEngine] || ENGINES.google).url,
    theme: document.body.classList.contains('light') ? 'light' : 'dark', accent: getComputedStyle(document.body).getPropertyValue('--accent').trim(),
    wallpaper: settings.newTabWallpaper, private: IS_PRIVATE
  };
  return NEWTAB_PAGE + '#' + encodeURIComponent(JSON.stringify(data));
}

async function resolveSrc(u) {
  if (!u || u === 'nova://newtab') return newTabSrc();
  if (u.startsWith('nova://')) {
    const page = u.slice(7).replace(/\/$/, '');
    setTimeout(() => {
      if (page === 'settings') openSettings();
      else if (['history', 'bookmarks', 'downloads', 'notes'].includes(page)) openPanel(page);
    });
    return newTabSrc();
  }
  return u;
}

// ============================================================ Tabs
const tabsEl = $('#tabs');
const viewsEl = $('#views');
const vtabsEl = h('div', { id: 'vtabs' });
$('#main').prepend(vtabsEl);
const divider = h('div', { id: 'split-divider' });
viewsEl.append(divider);

function getTab(id) { return tabs.find(t => t.id === id); }
function activeTab() { return getTab(activeId); }

function createTab(url = 'nova://newtab', opts = {}) {
  const tab = {
    id: ++tabSeq, url: url || 'nova://newtab', title: opts.title || (isNewTab(url) ? 'New Tab' : hostOf(url)),
    favicon: opts.favicon || '', loading: false, audible: false, muted: false, pinned: !!opts.pinned,
    zoom: 0, wcId: null, shield: 0, wv: null, lastActive: Date.now(), canBack: false, canFwd: false
  };
  const idx = opts.index != null ? opts.index : (opts.openerTab ? tabs.indexOf(opts.openerTab) + 1 + tabs.filter(t => t.openerId === opts.openerTab.id).length : tabs.length);
  if (opts.openerTab) tab.openerId = opts.openerTab.id;
  tabs.splice(Math.min(idx, tabs.length), 0, tab);
  if (!opts.lazy) mountWebview(tab);
  renderTabs();
  if (!opts.background) activate(tab.id);
  saveSession();
  return tab;
}

async function mountWebview(tab) {
  if (tab.wv) return;
  const wv = document.createElement('webview');
  wv.className = 'pane';
  wv.setAttribute('partition', PARTITION);
  wv.setAttribute('allowpopups', '');
  wv.setAttribute('webpreferences', 'contextIsolation=yes, spellcheck=yes, plugins=yes');
  tab.wv = wv;
  tab.sleeping = false;
  bindWebview(tab, wv);
  viewsEl.append(wv);
  wv.src = await resolveSrc(tab.url);
  applyVisibility();
}

function bindWebview(tab, wv) {
  const isActive = () => tab.id === activeId;
  wv.addEventListener('dom-ready', () => {
    if (!tab.wcId) {
      tab.wcId = wv.getWebContentsId();
      if (tab.muted) wv.setAudioMuted(true);
    }
    if (tab.zoom) wv.setZoomLevel(tab.zoom);
    if (settings.smoothScrolling === false) wv.insertCSS('html{scroll-behavior:auto!important}');
  });
  wv.addEventListener('did-start-loading', () => { clearPageError(tab); tab.loading = true; updateTab(tab); if (isActive()) updateToolbar(); setProgress(tab, 0.15); });
  wv.addEventListener('did-stop-loading', () => { tab.loading = false; updateTab(tab); if (isActive()) updateToolbar(); setProgress(tab, 1); });
  wv.addEventListener('load-commit', (e) => { if (e.isMainFrame) setProgress(tab, 0.6); });
  wv.addEventListener('did-navigate', (e) => {
    tab.url = e.url; tab.readerOn = false;
    if (!isNewTab(e.url)) tab.favicon = tab.favicon && hostOf(tab.url) === tab.faviconHost ? tab.favicon : '';
    tab.shield = 0; if (tab.wcId) nova.shieldReset(tab.wcId);
    navChanged(tab);
  });
  wv.addEventListener('did-navigate-in-page', (e) => { if (e.isMainFrame) { tab.url = e.url; navChanged(tab); } });
  wv.addEventListener('page-title-updated', (e) => {
    tab.title = isNewTab(tab.url) ? 'New Tab' : (e.title || hostOf(tab.url));
    updateTab(tab); if (isActive()) document.title = tab.title + ' — Nova';
    recordHistory(tab);
  });
  wv.addEventListener('page-favicon-updated', (e) => {
    if (isNewTab(tab.url)) return;
    tab.favicon = e.favicons[0] || ''; tab.faviconHost = hostOf(tab.url); updateTab(tab); recordHistory(tab);
  });
  wv.addEventListener('update-target-url', (e) => { if (isActive()) showStatus(e.url); });
  wv.addEventListener('found-in-page', (e) => {
    const r = e.result; if (!isActive()) return;
    if (r.finalUpdate !== false) { $('#find-count').textContent = r.matches ? `${r.activeMatchOrdinal}/${r.matches}` : '0/0'; $('#find-input').classList.toggle('nomatch', !r.matches && !!$('#find-input').value); }
  });
  wv.addEventListener('media-started-playing', () => { tab.audible = true; updateTab(tab); });
  wv.addEventListener('media-paused', () => setTimeout(() => pollAudio(tab), 300));
  wv.addEventListener('enter-html-full-screen', () => { document.body.classList.add('fullscreen-html'); nova.windowAction('enter-fullscreen'); });
  wv.addEventListener('leave-html-full-screen', () => { document.body.classList.remove('fullscreen-html'); nova.windowAction('leave-fullscreen'); });
  wv.addEventListener('did-fail-load', (e) => {
    if (!e.isMainFrame || e.errorCode === -3 || e.errorCode === 0) return;
    tab.url = e.validatedURL || tab.url;
    tab.title = hostOf(tab.url);
    showPageError(tab, e.errorCode, e.errorDescription);
    navChanged(tab);
  });
  wv.addEventListener('focus', () => {
    if (split && (tab.id === split.left || tab.id === split.right) && tab.id !== activeId) activate(tab.id, { keepFocus: true });
    closeTransient();
  });
  wv.addEventListener('render-process-gone', (e) => {
    if (e.reason === 'clean-exit') return;
    tab.loading = false;
    showPageError(tab, 'crash', e.reason === 'oom' ? 'The page ran out of memory.' : 'This page stopped working.');
    updateTab(tab);
  });
}

// ---- in-place error screen (overlay) — never pollutes back/forward history
const ERR_TEXT = {
  NAME_NOT_RESOLVED: ['This site can’t be found', 'Check the address for typos. If it’s right, try a different Secure DNS server in Settings.'],
  INTERNET_DISCONNECTED: ['You’re offline', 'Reconnect to Wi‑Fi or Ethernet — the page will reload automatically.'],
  CONNECTION_REFUSED: ['The site refused to connect', 'The server might be down, or a firewall/proxy is blocking it.'],
  CONNECTION_TIMED_OUT: ['The site took too long to respond', 'The server may be overloaded. Try again in a moment.'],
  TIMED_OUT: ['The site took too long to respond', 'The server may be overloaded. Try again in a moment.'],
  CONNECTION_RESET: ['The connection was reset', 'Try again. If it keeps happening, a network filter may be interfering — try a proxy in Settings.'],
  CERT: ['Your connection isn’t private', 'The site’s security certificate isn’t valid. Check your computer’s date and time.'],
  SSL: ['Secure connection failed', 'The site uses an unsupported or broken security setup.'],
  TUNNEL_CONNECTION_FAILED: ['Proxy connection failed', 'Check the proxy setting in Settings → Network & access.'],
  PROXY: ['Proxy connection failed', 'Check the proxy setting in Settings → Network & access.']
};
function showPageError(tab, code, desc) {
  tab.error = { code, desc };
  const key = Object.keys(ERR_TEXT).find(k => String(desc).includes(k));
  const [title, tip] = code === 'crash' ? ['Aw, snap!', desc] : (ERR_TEXT[key] || ['Can’t reach this page', 'Check your connection and try again.']);
  const url = realUrl(tab.url);
  if (!tab.errEl) { tab.errEl = h('div', { class: 'pane page-error' }); viewsEl.append(tab.errEl); }
  tab.errEl.replaceChildren(h('div', { class: 'pe-box' },
    h('div', { class: 'pe-icon' }, code === 'crash' ? '💥' : '🛰️'),
    h('h1', {}, title),
    h('div', { class: 'pe-url' }, url),
    h('p', {}, tip),
    code !== 'crash' ? h('code', {}, `${desc} (${code})`) : null,
    h('div', { class: 'pe-btns' },
      h('button', { class: 'btn primary', onclick: () => retryTab(tab) }, code === 'crash' ? 'Reload' : 'Try again'),
      /^https?:/.test(url) ? h('button', { class: 'btn', onclick: () => navigate('https://web.archive.org/web/2/' + url, tab) }, 'Open archived copy') : null)));
  applyVisibility();
}
function clearPageError(tab) {
  if (!tab.error) return;
  tab.error = null;
  if (tab.errEl) { tab.errEl.remove(); tab.errEl = null; }
}
function retryTab(tab) {
  const url = realUrl(tab.url);
  clearPageError(tab);
  if (!tab.wv) return mountWebview(tab);
  try { tab.wv.loadURL(url); } catch { tab.wv.reload(); }
}
window.addEventListener('online', () => { for (const t of tabs) if (t.error && /INTERNET_DISCONNECTED|NETWORK_CHANGED/.test(t.error.desc)) retryTab(t); });

function navChanged(tab) {
  if (tab.wv) { try { tab.canBack = tab.wv.canGoBack(); tab.canFwd = tab.wv.canGoForward(); } catch {} }
  if (isNewTab(tab.url)) { tab.title = 'New Tab'; tab.favicon = ''; }
  updateTab(tab);
  if (tab.id === activeId) updateToolbar();
  recordHistory(tab);
  saveSession();
}

const recordHistory = debounce((tab) => {
  if (IS_PRIVATE || isNewTab(tab.url) || isErrorPage(tab.url) || !/^https?:/.test(tab.url)) return;
  nova.addHistory({ url: tab.url, title: tab.title, favicon: tab.favicon });
}, 600);

function setProgress(tab, p) {
  if (tab.id !== activeId) return;
  const el = $('#progress');
  el.classList.add('active');
  el.style.transform = `scaleX(${p})`;
  if (p >= 1) setTimeout(() => { if (!tab.loading) { el.classList.remove('active'); setTimeout(() => (el.style.transform = 'scaleX(0)'), 300); } }, 250);
}

function pollAudio(tab) {
  if (!tab.wv || !tab.wcId) return;
  try {
    const a = tab.wv.isCurrentlyAudible();
    if (a !== tab.audible) { tab.audible = a; updateTab(tab); }
  } catch {}
}
setInterval(() => tabs.forEach(pollAudio), 1500);

function activate(id, { keepFocus } = {}) {
  const tab = getTab(id);
  if (!tab) return;
  const prev = activeTab();
  if (split && id !== split.left && id !== split.right && prev) {
    if (split.left === prev.id) split.left = id; else if (split.right === prev.id) split.right = id;
  }
  activeId = id;
  tab.lastActive = Date.now();
  if (!tab.wv) mountWebview(tab);
  applyVisibility();
  renderTabs();
  updateToolbar();
  closeFind();
  document.title = tab.title + ' — Nova';
  if (!keepFocus) {
    if (isNewTab(tab.url)) setTimeout(() => $('#address').focus(), 30);
    else if (tab.wv) setTimeout(() => tab.wv.focus(), 30);
  }
  saveSession();
}

function applyVisibility() {
  const inSplit = split && getTab(split.left) && getTab(split.right);
  if (split && !inSplit) split = null;
  document.body.classList.toggle('split', !!split);
  for (const t of tabs) {
    const vis = split ? (t.id === split.left || t.id === split.right) : t.id === activeId;
    for (const el of [t.wv, t.errEl]) {
      if (!el) continue;
      el.classList.toggle('visible', vis);
      el.classList.toggle('left', !!split && t.id === split.left);
      el.classList.toggle('right', !!split && t.id === split.right);
      el.classList.toggle('focused-pane', !!split && t.id === activeId);
    }
  }
}

function closeTab(id) {
  const i = tabs.findIndex(t => t.id === id);
  if (i < 0) return;
  const tab = tabs[i];
  if (!isNewTab(tab.url)) closedTabs.push({ url: tab.url, title: tab.title, index: i, pinned: tab.pinned });
  if (closedTabs.length > 30) closedTabs.shift();
  if (tab.wv) tab.wv.remove();
  if (tab.errEl) tab.errEl.remove();
  tabs.splice(i, 1);
  if (split && (split.left === id || split.right === id)) {
    const other = split.left === id ? split.right : split.left;
    split = null;
    if (activeId === id) activeId = other;
  }
  if (!tabs.length) {
    if (IS_PRIVATE || settings.closeWindowWithLastTab) return nova.windowAction('close');
    createTab('nova://newtab');
    return;
  }
  if (activeId === id) {
    const opener = tab.openerId && getTab(tab.openerId);
    const next = opener || tabs[Math.min(i, tabs.length - 1)];
    activate(next.id);
  } else { applyVisibility(); renderTabs(); }
  saveSession();
}

function reopenClosed() {
  const c = closedTabs.pop();
  if (c) createTab(c.url, { index: c.index, pinned: c.pinned, title: c.title });
}

function sleepTab(tab) {
  if (!tab.wv || tab.id === activeId || (split && (split.left === tab.id || split.right === tab.id)) || tab.audible) return;
  tab.wv.remove(); tab.wv = null; tab.wcId = null; tab.sleeping = true; tab.loading = false;
  updateTab(tab);
}
// Memory saver: put long-idle background tabs to sleep.
setInterval(() => {
  if (settings.memorySaver === false) return;
  const limit = (settings.sleepMinutes || 30) * 60000;
  for (const t of tabs) if (t.wv && !t.pinned && Date.now() - t.lastActive > limit) sleepTab(t);
}, 60000);

function buildTabEl(tab) {
  const el = h('div', { class: 'tab', role: 'tab', draggable: 'true', 'data-id': tab.id });
  el._icon = h('span', { class: 'tab-icon' });
  el._title = h('span', { class: 'tab-title' });
  el._audio = h('button', { class: 'tab-audio', hidden: true, onmousedown: (e) => e.stopPropagation(), onclick: (e) => { e.stopPropagation(); toggleMute(tab); } });
  el._close = h('button', { class: 'tab-close', title: 'Close tab (Ctrl+W)', html: ICONS.x, onmousedown: (e) => e.stopPropagation(), onclick: (e) => { e.stopPropagation(); closeTab(tab.id); } });
  el.append(el._icon, el._title, el._audio, el._close);
  el.addEventListener('mousedown', (e) => { if (e.button === 0 && tab.id !== activeId) activate(tab.id); });
  el.addEventListener('auxclick', (e) => { if (e.button === 1) { e.preventDefault(); closeTab(tab.id); } });
  el.addEventListener('mouseup', (e) => { if (e.button === 1) e.preventDefault(); });
  el.addEventListener('dblclick', (e) => e.stopPropagation());
  el.addEventListener('contextmenu', (e) => { e.preventDefault(); tabMenu(tab, e.clientX, e.clientY); });
  el.addEventListener('dragstart', (e) => { el.classList.add('dragging'); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/nova-tab', String(tab.id)); e.dataTransfer.setData('text/uri-list', realUrl(tab.url)); });
  el.addEventListener('dragend', () => el.classList.remove('dragging'));
  el.addEventListener('dragover', (e) => { if (e.dataTransfer.types.includes('text/nova-tab')) { e.preventDefault(); el.classList.add('drop-before'); } });
  el.addEventListener('dragleave', () => el.classList.remove('drop-before'));
  el.addEventListener('drop', (e) => {
    el.classList.remove('drop-before');
    const fromId = +e.dataTransfer.getData('text/nova-tab'); if (!fromId || fromId === tab.id) return;
    e.preventDefault(); e.stopPropagation();
    const from = tabs.findIndex(t => t.id === fromId); if (from < 0) return;
    const [moved] = tabs.splice(from, 1);
    tabs.splice(tabs.findIndex(t => t.id === tab.id), 0, moved);
    renderTabs(); saveSession();
  });
  return el;
}

// Update an existing tab element in place (never rebuild: rebuilding swallows clicks and flickers).
function syncTabEl(tab, el) {
  const isSplit = !!split && (tab.id === split.left || tab.id === split.right);
  el.classList.toggle('active', tab.id === activeId);
  el.classList.toggle('pinned', !!tab.pinned);
  el.classList.toggle('sleeping', !!tab.sleeping);
  el.classList.toggle('split-partner', isSplit);
  const tip = (tab.title || '') + (tab.url && !isNewTab(tab.url) ? '\n' + realUrl(tab.url) : '');
  if (el.title !== tip) el.title = tip;
  const iconKey = tab.loading && !tab.sleeping ? 'spin' : tab.error ? 'err' : tab.favicon ? 'img:' + tab.favicon : (isNewTab(tab.url) ? 'new' : 'globe');
  if (el._iconKey !== iconKey) {
    el._iconKey = iconKey;
    if (iconKey === 'spin') el._icon.replaceChildren(h('span', { class: 'tab-spinner' }));
    else if (iconKey.startsWith('img:')) {
      const img = h('img', { class: 'tab-favicon', src: tab.favicon, draggable: 'false' });
      img.onerror = () => { img.replaceWith(h('span', { class: 'tab-favicon', html: ICONS.globe })); };
      el._icon.replaceChildren(img);
    } else el._icon.replaceChildren(h('span', { class: 'tab-favicon', html: iconKey === 'new' ? ICONS.bolt : iconKey === 'err' ? ICONS.warn : ICONS.globe }));
  }
  const title = tab.title || 'Untitled';
  if (el._title.textContent !== title) el._title.textContent = title;
  const audioKey = tab.muted ? 'muted' : tab.audible ? 'on' : '';
  if (el._audioKey !== audioKey) {
    el._audioKey = audioKey;
    el._audio.hidden = !audioKey;
    el._audio.innerHTML = tab.muted ? ICONS.muted : ICONS.speaker;
    el._audio.title = tab.muted ? 'Unmute tab' : 'Mute tab';
  }
}

const vtabsNew = h('button', { class: 'tab new', onclick: () => createTab() }, h('span', { html: ICONS.plus }), 'New tab');
vtabsEl.append(vtabsNew);
let lastScrolledActive = null;
function renderTabs() {
  // pinned tabs first (stable)
  const order = [...tabs.filter(t => t.pinned), ...tabs.filter(t => !t.pinned)];
  if (order.some((t, i) => t !== tabs[i])) { tabs.length = 0; tabs.push(...order); }
  for (const [container, key, tail] of [[tabsEl, '_el', null], [vtabsEl, '_vel', vtabsNew]]) {
    const want = tabs.map(t => t[key] || (t[key] = buildTabEl(t)));
    tabs.forEach((t, i) => syncTabEl(t, want[i]));
    const keep = new Set(want);
    for (const c of [...container.children]) if (c !== tail && !keep.has(c)) c.remove();
    want.forEach((el, i) => { if (container.children[i] !== el) container.insertBefore(el, container.children[i] || tail); });
  }
  if (lastScrolledActive !== activeId) {
    lastScrolledActive = activeId;
    const t = activeTab(); if (t && t._el) t._el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  if (currentPanel === 'tabs' && !$('#sidebar').hidden) renderPanelSoon();
}
const renderTabsSoon = (() => { let raf = 0; return () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; renderTabs(); }); }; })();
const updateTab = () => renderTabsSoon();

tabsEl.addEventListener('dblclick', (e) => { if (e.target === tabsEl) createTab(); });
$('#titlebar').addEventListener('dblclick', (e) => { if (e.target.closest('.drag-spacer') || e.target === $('#titlebar')) nova.windowAction('maximize'); });
tabsEl.addEventListener('wheel', (e) => { tabsEl.scrollLeft += e.deltaY; }, { passive: true });
$('#new-tab-btn').onclick = () => createTab();

function toggleMute(tab = activeTab()) {
  if (!tab) return; tab.muted = !tab.muted;
  if (tab.wv && tab.wcId) tab.wv.setAudioMuted(tab.muted);
  updateTab(tab);
}
function togglePin(tab = activeTab()) { if (!tab) return; tab.pinned = !tab.pinned; renderTabs(); saveSession(); }
function duplicateTab(tab = activeTab()) { if (tab) createTab(realUrl(tab.url), { openerTab: tab }); }

function tabMenu(tab, x, y) {
  popupMenu([
    { label: 'New tab to the right', fn: () => createTab('nova://newtab', { index: tabs.indexOf(tab) + 1 }) },
    { label: 'Reload', fn: () => tab.wv ? tab.wv.reload() : activate(tab.id) },
    { label: 'Duplicate', kb: 'Ctrl+Shift+D', fn: () => duplicateTab(tab) },
    { label: tab.pinned ? 'Unpin' : 'Pin', fn: () => togglePin(tab) },
    { label: tab.muted ? 'Unmute site' : 'Mute site', fn: () => toggleMute(tab) },
    { label: 'Open in split view', fn: () => openSplit(tab.id) },
    { label: 'Put tab to sleep', fn: () => sleepTab(tab), disabled: !tab.wv || tab.id === activeId },
    { label: 'Copy link', fn: () => navigator.clipboard.writeText(realUrl(tab.url)) },
    { label: 'Bookmark tab', fn: () => toggleBookmark(tab, true) },
    'sep',
    { label: 'Close', kb: 'Ctrl+W', fn: () => closeTab(tab.id) },
    { label: 'Close other tabs', fn: () => tabs.filter(t => t !== tab && !t.pinned).forEach(t => closeTab(t.id)) },
    { label: 'Close tabs to the right', fn: () => tabs.slice(tabs.indexOf(tab) + 1).filter(t => !t.pinned).forEach(t => closeTab(t.id)) },
    { label: 'Reopen closed tab', kb: 'Ctrl+Shift+T', fn: reopenClosed, disabled: !closedTabs.length }
  ], x, y);
}

// ============================================================ Split view
function openSplit(otherId) {
  const t = activeTab(); if (!t) return;
  if (split) { split = null; applyVisibility(); renderTabs(); return; }
  let other = otherId && otherId !== t.id ? getTab(otherId) : null;
  if (!other) {
    const i = tabs.indexOf(t);
    other = tabs[i + 1] || tabs[i - 1];
  }
  if (!other) other = createTab('nova://newtab', { background: true });
  if (!other.wv) mountWebview(other);
  split = { left: t.id, right: other.id };
  applyVisibility(); renderTabs();
  toast('Split view on — Ctrl+Shift+S to exit');
}
divider.addEventListener('mousedown', (e) => {
  e.preventDefault();
  const rect = viewsEl.getBoundingClientRect();
  $$('webview').forEach(w => (w.style.pointerEvents = 'none'));
  const move = (ev) => { const f = Math.min(0.85, Math.max(0.15, (ev.clientX - rect.left) / rect.width)); viewsEl.style.setProperty('--split', (f * 100).toFixed(2) + '%'); };
  const up = () => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); $$('webview').forEach(w => (w.style.pointerEvents = '')); };
  window.addEventListener('mousemove', move); window.addEventListener('mouseup', up);
});
divider.addEventListener('dblclick', () => viewsEl.style.setProperty('--split', '50%'));

// ============================================================ Toolbar / omnibox
const addr = $('#address');
const omni = $('#omnibox');

function updateToolbar() {
  const t = activeTab(); if (!t) return;
  if (t.wv && t.wcId) { try { t.canBack = t.wv.canGoBack(); t.canFwd = t.wv.canGoForward(); } catch {} }
  $('#back-btn').disabled = !t.canBack;
  $('#forward-btn').disabled = !t.canFwd;
  $('#reload-btn').classList.toggle('loading', t.loading);
  $('#reload-btn').title = t.loading ? 'Stop' : 'Reload (Ctrl+R)';
  if (document.activeElement !== addr) addr.value = displayUrl(t.url);
  const u = realUrl(t.url);
  const si = $('#site-info');
  si.className = u.startsWith('https:') ? 'secure' : (u.startsWith('http:') ? 'insecure' : 'neutral');
  $('#bookmark-btn').classList.toggle('on', bookmarks.some(b => b.url === u));
  $('#reader-btn').classList.toggle('on', !!t.readerOn);
  const pct = Math.round(Math.pow(1.2, t.zoom || 0) * 100);
  $('#zoom-indicator').hidden = !t.zoom; $('#zoom-indicator').textContent = pct + '%';
  updateShield();
}

addr.addEventListener('mousedown', (e) => { if (document.activeElement !== addr && e.button === 0) { e.preventDefault(); addr.focus(); } });
addr.addEventListener('focus', () => { omni.classList.add('focused'); addr.select(); });
addr.addEventListener('blur', () => { omni.classList.remove('focused'); setTimeout(hideSuggestions, 120); const t = activeTab(); if (t) addr.value = displayUrl(t.url); });

let suggItems = [], suggSel = 0, lastTyped = '';
addr.addEventListener('input', (e) => { lastTyped = addr.value; updateSuggestions(e.inputType && e.inputType.startsWith('insert')); });
addr.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    const sel = !$('#suggestions').hidden && suggItems[suggSel];
    let url;
    if (e.ctrlKey && !/[.\s/]/.test(addr.value)) url = 'https://www.' + addr.value.trim() + '.com/';
    else if (sel && sel.url && suggSel > 0) url = sel.url;
    else url = toUrl(addr.value);
    if (!url) return;
    hideSuggestions();
    if (e.altKey) createTab(url); else navigate(url);
  } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    if ($('#suggestions').hidden) return;
    e.preventDefault();
    suggSel = (suggSel + (e.key === 'ArrowDown' ? 1 : -1) + suggItems.length) % suggItems.length;
    renderSuggestions();
    const s = suggItems[suggSel]; if (s && s.fill) addr.value = s.fill;
  } else if (e.key === 'Escape') {
    if (!$('#suggestions').hidden) { hideSuggestions(); addr.value = lastTyped; }
    else { const t = activeTab(); addr.value = t ? displayUrl(t.url) : ''; addr.blur(); t && t.wv && t.wv.focus(); }
  } else if (e.key === 'Delete' && e.shiftKey && suggItems[suggSel] && suggItems[suggSel].kind === 'history') {
    e.preventDefault(); nova.removeHistory(suggItems[suggSel].url); updateSuggestions(false);
  }
});

async function updateSuggestions(allowInline) {
  const q = addr.value.trim();
  if (!q) return hideSuggestions();
  const ql = q.toLowerCase();
  const items = [];
  const direct = toUrl(q);
  const looksUrl = !!direct && direct !== searchUrl(q);
  items.push(looksUrl ? { kind: 'url', icon: ICONS.globe, main: q, url: direct, fill: q } : { kind: 'search', icon: ICONS.search, main: q, sub: `— ${settings.searchEngine === 'custom' ? 'Search' : (ENGINES[settings.searchEngine] || ENGINES.google).name} search`, url: searchUrl(q), fill: q });
  const seen = new Set([direct]);
  for (const t of tabs) {
    if (t.id !== activeId && (t.title.toLowerCase().includes(ql) || realUrl(t.url).toLowerCase().includes(ql)) && !isNewTab(t.url)) {
      items.push({ kind: 'tab', icon: ICONS.tab, main: t.title, sub: 'Switch to tab', tabId: t.id, fav: t.favicon });
      if (items.length > 3) break;
    }
  }
  for (const b of bookmarks) {
    if ((b.title.toLowerCase().includes(ql) || b.url.toLowerCase().includes(ql)) && !seen.has(b.url)) {
      seen.add(b.url); items.push({ kind: 'bookmark', icon: ICONS.star, main: b.title, sub: b.url, url: b.url, fill: b.url, fav: faviconFor(b.url) });
    }
    if (items.length > 6) break;
  }
  const hist = IS_PRIVATE ? [] : await nova.getHistory(q, 12);
  if (addr.value.trim() !== q) return;
  hist.sort((a, b) => b.visits - a.visits);
  for (const hi of hist) {
    if (seen.has(hi.url)) continue; seen.add(hi.url);
    items.push({ kind: 'history', icon: ICONS.clock, main: hi.title || hi.url, sub: hi.url, url: hi.url, fill: hi.url, fav: hi.favicon || faviconFor(hi.url) });
    if (items.length >= 9) break;
  }
  if (looksUrl) items.push({ kind: 'search', icon: ICONS.search, main: q, sub: '— search', url: searchUrl(q), fill: q });

  // Inline autocomplete of a frequently visited host
  if (allowInline && !/\s/.test(q)) {
    const cand = hist.map(x => x.url.replace(/^https?:\/\/(www\.)?/, '')).find(u => u.toLowerCase().startsWith(ql));
    if (cand) {
      const host = cand.split('/')[0].length >= q.length ? cand.split('/')[0] : cand;
      if (host.toLowerCase().startsWith(ql) && host.length > q.length) {
        addr.value = q + host.slice(q.length);
        addr.setSelectionRange(q.length, addr.value.length);
        items[0] = { kind: 'url', icon: ICONS.globe, main: addr.value, url: toUrl(addr.value), fill: addr.value };
      }
    }
  }
  suggItems = items; suggSel = 0;
  renderSuggestions();
}

function renderSuggestions() {
  const box = $('#suggestions');
  box.replaceChildren(...suggItems.map((s, i) => {
    const icon = s.fav ? h('img', { src: s.fav, onerror: function () { this.replaceWith(h('span', { class: 'sugg-icon', html: s.icon })); } }) : h('span', { class: 'sugg-icon', html: s.icon });
    const row = h('div', { class: 'sugg' + (i === suggSel ? ' sel' : '') }, icon,
      h('div', { class: 'sugg-main' }, s.main, s.sub ? h('span', { class: s.kind === 'search' || s.kind === 'tab' ? 'sugg-kind' : 'sugg-url' }, ' ' + s.sub) : null));
    row.addEventListener('mousedown', (e) => {
      e.preventDefault(); hideSuggestions();
      if (s.tabId) activate(s.tabId); else if (e.button === 1) createTab(s.url, { background: true }); else navigate(s.url);
    });
    return row;
  }));
  box.hidden = !suggItems.length;
  omni.classList.toggle('open', !box.hidden);
}
function hideSuggestions() { $('#suggestions').hidden = true; omni.classList.remove('open'); suggItems = []; }

async function navigate(url, tab = activeTab()) {
  if (!tab) return createTab(url);
  if (url.startsWith('javascript:')) { tab.wv && tab.wv.executeJavaScript(decodeURIComponent(url.slice(11)), true); return; }
  tab.url = url;
  if (!tab.wv) { mountWebview(tab); return; }
  const src = await resolveSrc(url);
  tab.wv.loadURL(src).catch(() => {});
  addr.blur();
  tab.wv.focus();
}

$('#back-btn').onclick = () => { const t = activeTab(); t && t.wv && t.wv.canGoBack() && t.wv.goBack(); };
$('#forward-btn').onclick = () => { const t = activeTab(); t && t.wv && t.wv.canGoForward() && t.wv.goForward(); };
$('#back-btn').addEventListener('auxclick', (e) => { if (e.button === 1) { const t = activeTab(); if (t && t.wv && t.wv.canGoBack()) { t.wv.goBack(); } } });
$('#reload-btn').onclick = (e) => { const t = activeTab(); if (!t || !t.wv) return; if (t.loading) t.wv.stop(); else if (e.shiftKey) t.wv.reloadIgnoringCache(); else t.wv.reload(); };
$('#home-btn').onclick = () => navigate(settings.homepage || 'nova://newtab');
$('#home-btn').addEventListener('auxclick', (e) => { if (e.button === 1) createTab(settings.homepage || 'nova://newtab'); });
$('#bookmark-btn').onclick = () => toggleBookmark();
$('#reader-btn').onclick = () => readerMode();
$('#zoom-indicator').onclick = () => zoom(0, true);
$('#sidebar-btn').onclick = () => toggleSidebar();
$('#ext-btn').onclick = async (e) => {
  const r = e.currentTarget.getBoundingClientRect();
  const list = (await nova.ext.list()).filter(x => x.enabled);
  popupMenu([
    ...list.map(x => ({ label: x.name, icon: x.icon, fn: () => x.popup ? nova.ext.open(x.id, 'popup', r.right, r.bottom + 4) : (x.options ? nova.ext.open(x.id, 'options') : toast(x.name + ' has no popup')) })),
    ...(list.length ? ['sep'] : [{ label: 'No extensions yet', disabled: true }]),
    { label: 'Manage extensions', fn: () => openPanel('extensions') },
    { label: 'Import from Chrome…', fn: () => openImport() }
  ], r.right, r.bottom + 4);
};
nova.onExtensions(() => { if (currentPanel === 'extensions' && !$('#sidebar').hidden) renderPanel(); });
$('#downloads-btn').onclick = () => openPanel('downloads', true);
$('#menu-btn').onclick = (e) => { const r = e.currentTarget.getBoundingClientRect(); mainMenu(r.right, r.bottom + 4); };
$('#shield-btn').onclick = async () => {
  const on = !settings.shield;
  settings = await nova.setSettings({ shield: on });
  toast(on ? 'Ad & tracker shield ON for all sites. Reload to apply.' : 'Shield OFF — nothing is blocked.', [{ label: 'Reload', fn: () => { const t = activeTab(); t && t.wv && t.wv.reload(); } }]);
  updateShield();
};
$('#site-info').onclick = (e) => {
  const t = activeTab(); if (!t) return;
  const u = realUrl(t.url); const r = e.currentTarget.getBoundingClientRect();
  const secure = u.startsWith('https:');
  popupMenu([
    { label: secure ? '🔒 Connection is secure' : (u.startsWith('http:') ? '⚠ Connection is not secure' : 'Internal / local page'), disabled: true },
    { label: hostOf(u), disabled: true },
    'sep',
    { label: 'Copy URL', fn: () => navigator.clipboard.writeText(u) },
    { label: 'Open in private window', fn: () => openPrivateWith(u) },
    { label: 'Clear site storage (local/session storage)', fn: () => t.wv && t.wv.executeJavaScript('try{localStorage.clear();sessionStorage.clear()}catch(e){}').then(() => toast('Site storage cleared')) },
    { label: 'View page source', fn: () => createTab('view-source:' + u) }
  ], r.left, r.bottom + 4, 'left');
};

function openPrivateWith() { nova.windowAction('new-private'); }

async function updateShield() {
  const btn = $('#shield-btn');
  btn.classList.toggle('on', !!settings.shield);
  btn.title = settings.shield ? 'Ad & tracker shield is ON (click to turn off)' : 'Ad & tracker shield is OFF — nothing is blocked (click to turn on)';
  const t = activeTab();
  const n = t && t.wcId ? await nova.shieldCount(t.wcId) : 0;
  $('#shield-count').hidden = !settings.shield || !n;
  $('#shield-count').textContent = n > 99 ? '99+' : n;
}
nova.onShield(({ webContentsId, count }) => { const t = activeTab(); if (t && t.wcId === webContentsId) { $('#shield-count').hidden = false; $('#shield-count').textContent = count > 99 ? '99+' : count; } });

function showStatus(url) {
  const b = $('#status-bubble');
  if (!url) { b.hidden = true; return; }
  b.textContent = url; b.hidden = false;
}

// ============================================================ Zoom, find, tools
function zoom(dir, reset) {
  const t = activeTab(); if (!t || !t.wv) return;
  t.zoom = reset ? 0 : Math.max(-6, Math.min(9, (t.zoom || 0) + dir * 0.5));
  t.wv.setZoomLevel(t.zoom);
  updateToolbar();
  if (!$('#popup-menu').hidden) $('#menu-zoom-val') && ($('#menu-zoom-val').textContent = Math.round(Math.pow(1.2, t.zoom) * 100) + '%');
}

function openFind() {
  $('#findbar').hidden = false;
  const i = $('#find-input'); i.focus(); i.select();
  if (i.value) doFind(true);
}
function closeFind() {
  if ($('#findbar').hidden) return;
  $('#findbar').hidden = true;
  for (const t of tabs) if (t.wv && t.wcId) t.wv.stopFindInPage('clearSelection');
}
function doFind(forward = true, next = false) {
  const t = activeTab(); const q = $('#find-input').value;
  if (!t || !t.wv) return;
  if (!q) { t.wv.stopFindInPage('clearSelection'); $('#find-count').textContent = ''; $('#find-input').classList.remove('nomatch'); return; }
  t.wv.findInPage(q, { forward, findNext: !next });
}
$('#find-input').addEventListener('input', () => doFind(true));
$('#find-input').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') doFind(!e.shiftKey, true);
  if (e.key === 'Escape') { closeFind(); const t = activeTab(); t && t.wv && t.wv.focus(); }
});
$('#find-next').onclick = () => doFind(true, true);
$('#find-prev').onclick = () => doFind(false, true);
$('#find-close').onclick = closeFind;

async function screenshot(full = true) {
  const t = activeTab(); if (!t || !t.wcId) return;
  toast('Capturing…');
  const dataUrl = await nova.capturePage(t.wcId, full);
  if (!dataUrl) return toast('Could not capture this page.');
  toast('Screenshot captured', [
    { label: 'Save', fn: async () => { const p = await nova.saveScreenshot(dataUrl, t.title); if (p) toast('Saved to ' + p); } },
    { label: 'Copy', fn: async () => { await nova.copyImage(dataUrl); toast('Copied to clipboard'); } }
  ], 8000);
}

async function pip() {
  const t = activeTab(); if (!t || !t.wv) return;
  const r = await t.wv.executeJavaScript(`(async()=>{try{
    if(document.pictureInPictureElement){await document.exitPictureInPicture();return 'exit'}
    const vs=[...document.querySelectorAll('video')].filter(v=>v.readyState>0).sort((a,b)=>(b.offsetWidth*b.offsetHeight)-(a.offsetWidth*a.offsetHeight));
    if(!vs.length) return 'none'; vs[0].disablePictureInPicture=false; await vs[0].requestPictureInPicture(); return 'ok'
  }catch(e){return 'err:'+e.message}})()`, true).catch(e => 'err:' + e.message);
  if (r === 'none') toast('No playable video found on this page.');
  else if (String(r).startsWith('err')) toast('Picture-in-picture failed: ' + r.slice(4));
}

const READER_JS = `(()=>{
  if(document.documentElement.dataset.novaReader) return 'already';
  const cands=[...document.querySelectorAll('article, main, [role=main], .post, .article, .entry-content, .post-content, #content, .content, body')];
  let best=document.body,score=0;
  for(const c of cands){const ps=c.querySelectorAll('p');let s=0;ps.forEach(p=>s+=Math.min(p.textContent.trim().length,800));if(s>score*1.15){score=s;best=c;}}
  if(score<400) return 'short';
  const clone=best.cloneNode(true);
  clone.querySelectorAll('script,style,noscript,iframe,form,nav,aside,footer,header,button,svg,[class*=share],[class*=social],[class*=related],[class*=comment],[class*=newsletter],[class*=promo],[class*=ad-],[id*=ad-],[aria-hidden=true]').forEach(n=>n.remove());
  const dupe=clone.querySelector('h1'); if(dupe&&dupe.textContent.trim()===title) dupe.remove();
  clone.querySelectorAll('*').forEach(n=>{n.removeAttribute('style');n.removeAttribute('class');n.removeAttribute('width');n.removeAttribute('height');});
  const title=((best.querySelector('h1')||document.querySelector('h1')||{}).textContent||document.title).trim();
  const words=clone.textContent.trim().split(/\\s+/).length;
  const dark=matchMedia('(prefers-color-scheme: dark)').matches;
  document.documentElement.dataset.novaReader='1';
  document.head.innerHTML='<meta charset=utf-8><title>'+document.title.replace(/</g,'&lt;')+'</title><style>'+
  'html{background:'+(dark?'#16181d':'#f7f3ea')+';color:'+(dark?'#d9dbe1':'#2b2a27')+'}body{max-width:720px;margin:0 auto;padding:56px 28px 120px;font:20px/1.75 Georgia,Charter,"Iowan Old Style",serif}'+
  'h1{font:700 38px/1.2 system-ui,sans-serif;margin:0 0 8px}.meta{font:14px system-ui,sans-serif;opacity:.6;margin-bottom:36px}img,video,figure{max-width:100%;height:auto;border-radius:8px}'+
  'a{color:#7c5cff}pre,code{font-size:15px;background:rgba(127,127,127,.15);border-radius:6px;padding:2px 5px;white-space:pre-wrap}blockquote{border-left:4px solid #7c5cff;margin:0;padding-left:18px;opacity:.85}'+
  '.bar{position:fixed;top:12px;right:16px;display:flex;gap:6px;font:13px system-ui}.bar button{border:0;border-radius:8px;padding:6px 10px;background:rgba(127,127,127,.2);color:inherit;cursor:pointer}</style>';
  document.body.innerHTML='<div class=bar><button id=nv-s>A−</button><button id=nv-l>A+</button></div><h1></h1><div class=meta></div>';
  document.body.querySelector('h1').textContent=title.trim();
  document.body.querySelector('.meta').textContent=location.hostname+' · '+Math.max(1,Math.round(words/230))+' min read';
  document.body.append(clone);
  let fs=20;const st=()=>document.body.style.fontSize=fs+'px';
  document.getElementById('nv-s').onclick=()=>{fs=Math.max(14,fs-2);st()};document.getElementById('nv-l').onclick=()=>{fs=Math.min(32,fs+2);st()};
  scrollTo(0,0);return 'ok';
})()`;
async function readerMode() {
  const t = activeTab(); if (!t || !t.wv || isNewTab(t.url)) return;
  if (t.readerOn) { t.readerOn = false; t.wv.reload(); updateToolbar(); return; }
  const r = await t.wv.executeJavaScript(READER_JS).catch(() => 'err');
  if (r === 'ok' || r === 'already') { t.readerOn = true; updateToolbar(); }
  else toast('Reader mode couldn’t find an article on this page.');
}

function translatePage() {
  const t = activeTab(); if (!t) return;
  const u = realUrl(t.url); if (!/^https?:/.test(u)) return;
  navigate(`https://translate.google.com/translate?sl=auto&tl=${encodeURIComponent((navigator.language || 'en').split('-')[0])}&u=${encodeURIComponent(u)}`);
}

function toggleDevtools() {
  const t = activeTab(); if (!t || !t.wv) return;
  t.wv.isDevToolsOpened() ? t.wv.closeDevTools() : t.wv.openDevTools();
}

// ============================================================ Bookmarks
async function toggleBookmark(tab = activeTab(), forceAdd) {
  if (!tab || isNewTab(tab.url)) return;
  const u = realUrl(tab.url);
  if (bookmarks.some(b => b.url === u) && !forceAdd) {
    bookmarks = await nova.removeBookmark(u); toast('Bookmark removed', [{ label: 'Undo', fn: () => nova.addBookmark({ url: u, title: tab.title }) }]);
  } else {
    bookmarks = await nova.addBookmark({ url: u, title: tab.title, favicon: tab.favicon });
    toast('Bookmarked “' + tab.title + '”', [{ label: 'Rename', fn: async () => { const n = await askText('Bookmark name', tab.title); if (n) nova.updateBookmark(u, { title: n }); } }]);
  }
  renderBookmarksBar(); updateToolbar();
}

function bookmarkMenu(b, x, y) {
  popupMenu([
    { label: 'Open', fn: () => navigate(b.url) },
    { label: 'Open in new tab', fn: () => createTab(b.url, { background: true }) },
    { label: 'Open in split view', fn: () => { const n = createTab(b.url, { background: true }); openSplit(n.id); } },
    { label: 'Open in private window', fn: () => nova.windowAction('new-private') },
    'sep',
    { label: 'Rename…', fn: async () => { const n = await askText('Bookmark name', b.title); if (n) bookmarks = await nova.updateBookmark(b.url, { title: n }); } },
    { label: 'Move to folder…', fn: async () => { const f = await askText('Folder (empty = bookmarks bar, use / for subfolders)', b.folder || ''); if (f !== null) bookmarks = await nova.updateBookmark(b.url, { folder: f.replace(/^\/+|\/+$/g, '') }); } },
    { label: 'Copy link', fn: () => navigator.clipboard.writeText(b.url) },
    'sep',
    { label: 'Delete', fn: async () => { bookmarks = await nova.removeBookmark(b.url); } }
  ], x, y, 'left');
}

function openBookmark(b, e) {
  if (e && (e.ctrlKey || e.metaKey || e.button === 1)) createTab(b.url, { background: true });
  else if (e && e.shiftKey) nova.windowAction('new-window');
  else navigate(b.url);
}

function folderMenuItems(prefix) {
  const items = [];
  const subfolders = new Set();
  for (const b of bookmarks) {
    const f = b.folder || '';
    if (f === prefix) items.push({ label: b.title || b.url, icon: b.favicon || faviconFor(b.url), fn: (e) => openBookmark(b, e), ctx: (ev) => bookmarkMenu(b, ev.clientX, ev.clientY) });
    else if (f.startsWith(prefix + '/')) subfolders.add(f.slice(prefix.length + 1).split('/')[0]);
  }
  const subs = [...subfolders].map(name => ({ label: name, folder: true, sub: () => folderMenuItems(prefix + '/' + name) }));
  const all = [...subs, ...items];
  if (items.length > 1) all.push('sep', { label: `Open all (${items.length}) in new tabs`, fn: () => bookmarks.filter(b => b.folder === prefix).forEach(b => createTab(b.url, { background: true })) });
  return all.length ? all : [{ label: '(empty)', disabled: true }];
}

function bmButton(label, iconEl, title) {
  return h('button', { class: 'bm', title }, iconEl, h('span', {}, label));
}

function renderBookmarksBar() {
  const bar = $('#bookmarks-bar');
  document.body.classList.toggle('no-bookmarks-bar', settings.showBookmarksBar === false);
  if (!bookmarks.length) { bar.replaceChildren(h('span', { class: 'bm-empty' }, 'Press Ctrl+D to bookmark a page, or import from Chrome (Settings → Import).')); return; }
  const els = [];
  // top-level folders (in first-seen order), then root bookmarks
  const folders = [];
  for (const b of bookmarks) { const top = (b.folder || '').split('/')[0]; if (top && !folders.includes(top) && top !== 'Other bookmarks' && top !== 'Mobile bookmarks') folders.push(top); }
  const rootItems = bookmarks.filter(b => !b.folder);
  // Chrome order: folders and bookmarks are interleaved; we show folders first for simplicity.
  for (const f of folders) {
    const el = bmButton(f, h('span', { html: ICONS.folder }), f);
    el.addEventListener('click', () => { const r = el.getBoundingClientRect(); popupMenu(folderMenuItems(f), r.left, r.bottom + 2, 'left'); });
    els.push(el);
  }
  for (const b of rootItems) {
    const img = h('img', { src: b.favicon || faviconFor(b.url), draggable: 'false' });
    img.onerror = () => img.replaceWith(h('span', { html: ICONS.globe }));
    const el = bmButton(b.title || hostOf(b.url), img, b.title + '\n' + b.url);
    el.addEventListener('click', (e) => openBookmark(b, e));
    el.addEventListener('auxclick', (e) => { if (e.button === 1) openBookmark(b, e); });
    el.addEventListener('contextmenu', (e) => { e.preventDefault(); bookmarkMenu(b, e.clientX, e.clientY); });
    el._bm = b;
    els.push(el);
  }
  const more = h('button', { class: 'bm bm-more', title: 'More bookmarks', html: ICONS.chevron });
  const other = ['Other bookmarks', 'Mobile bookmarks'].filter(f => bookmarks.some(b => (b.folder || '').split('/')[0] === f)).map(f => {
    const el = bmButton(f, h('span', { html: ICONS.folder }), f);
    el.classList.add('bm-other');
    el.addEventListener('click', () => { const r = el.getBoundingClientRect(); popupMenu(folderMenuItems(f), r.right, r.bottom + 2); });
    return el;
  });
  bar.replaceChildren(...els, more, h('span', { class: 'grow' }), ...other);
  // overflow → "»" menu
  requestAnimationFrame(() => {
    const limit = bar.getBoundingClientRect().right - 40 - other.reduce((a, o) => a + o.offsetWidth + 4, 0);
    const hidden = [];
    for (const el of els) {
      const r = el.getBoundingClientRect();
      if (r.right > limit) { el.style.display = 'none'; hidden.push(el); } else el.style.display = '';
    }
    more.hidden = !hidden.length;
    more.onclick = () => {
      const r = more.getBoundingClientRect();
      popupMenu(hidden.map(el => el._bm
        ? { label: el._bm.title || el._bm.url, icon: el._bm.favicon || faviconFor(el._bm.url), fn: (e) => openBookmark(el._bm, e) }
        : { label: el.textContent, folder: true, sub: () => folderMenuItems(el.textContent) }), r.left, r.bottom + 2, 'left');
    };
  });
}
window.addEventListener('resize', debounce(renderBookmarksBar, 150));

// ============================================================ Sidebar panels
let currentPanel = null;
function toggleSidebar() { if ($('#sidebar').hidden) openPanel(currentPanel || 'bookmarks'); else closeSidebar(); }
function closeSidebar() { $('#sidebar').hidden = true; }
function openPanel(name, toggle) {
  if (toggle && !$('#sidebar').hidden && currentPanel === name) return closeSidebar();
  currentPanel = name;
  $('#sidebar').hidden = false;
  $$('.sidebar-tabs [data-panel]').forEach(b => b.classList.toggle('active', b.dataset.panel === name));
  $('#panel-title').textContent = { bookmarks: 'Bookmarks', history: 'History', downloads: 'Downloads', notes: 'Notes', tabs: 'All tabs', passwords: 'Passwords', extensions: 'Extensions' }[name];
  $('#panel-search').hidden = name === 'notes';
  $('#panel-search').value = '';
  renderPanel();
  if (name !== 'notes') $('#panel-search').focus();
}
$$('.sidebar-tabs [data-panel]').forEach(b => (b.onclick = () => openPanel(b.dataset.panel)));
$('#sidebar-close').onclick = closeSidebar;
$('#panel-search').addEventListener('input', debounce(() => renderPanel(), 120));
const renderPanelSoon = debounce(() => renderPanel(), 100);

function itemRow({ fav, title, sub, onopen, onremove, onaux }) {
  const img = fav ? h('img', { src: fav }) : h('span', { class: 'ph' });
  if (fav) img.onerror = () => img.replaceWith(h('span', { class: 'ph' }));
  const row = h('div', { class: 'item', title: sub || '' }, img, h('div', { class: 'item-text' }, h('div', { class: 'item-title' }, title), sub ? h('div', { class: 'item-sub' }, sub) : null),
    onremove ? h('button', { class: 'icon-btn x', title: 'Remove', html: ICONS.x, onclick: (e) => { e.stopPropagation(); onremove(row); } }) : null);
  row.addEventListener('click', onopen);
  if (onaux) row.addEventListener('auxclick', (e) => { if (e.button === 1) onaux(); });
  return row;
}

async function renderPanel() {
  const body = $('#panel-body');
  const q = $('#panel-search').value.trim().toLowerCase();
  if (currentPanel === 'bookmarks') {
    const list = bookmarks.filter(b => !q || b.title.toLowerCase().includes(q) || b.url.toLowerCase().includes(q));
    const groups = new Map();
    for (const b of list) { const f = b.folder || 'Bookmarks bar'; if (!groups.has(f)) groups.set(f, []); groups.get(f).push(b); }
    const out = [];
    for (const [f, items] of [...groups].sort((a, b) => (a[0] === 'Bookmarks bar' ? -1 : b[0] === 'Bookmarks bar' ? 1 : a[0].localeCompare(b[0])))) {
      out.push(h('div', { class: 'group-label' }, f.replace(/\//g, ' › ') + ` (${items.length})`));
      for (const b of items) {
        const row = itemRow({
          fav: b.favicon || faviconFor(b.url), title: b.title, sub: b.url, onopen: (e) => openBookmark(b, e), onaux: () => createTab(b.url, { background: true }),
          onremove: async () => { bookmarks = await nova.removeBookmark(b.url); }
        });
        row.addEventListener('contextmenu', (e) => { e.preventDefault(); bookmarkMenu(b, e.clientX, e.clientY); });
        out.push(row);
      }
    }
    body.replaceChildren(...(out.length ? out : [h('div', { class: 'empty' }, q ? 'No matches.' : 'No bookmarks yet. Import them from Chrome in Settings.')]));
  } else if (currentPanel === 'history') {
    if (IS_PRIVATE) { body.replaceChildren(h('div', { class: 'empty' }, 'History isn’t saved in private windows.')); return; }
    const list = await nova.getHistory(q, 400);
    const groups = new Map();
    const fmt = (t) => { const d = new Date(t); const today = new Date(); const y = new Date(Date.now() - 864e5);
      if (d.toDateString() === today.toDateString()) return 'Today'; if (d.toDateString() === y.toDateString()) return 'Yesterday';
      return d.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' }); };
    for (const it of list) { const k = fmt(it.time); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(it); }
    const out = [];
    for (const [k, items] of groups) {
      out.push(h('div', { class: 'group-label' }, k));
      for (const it of items) out.push(itemRow({
        fav: it.favicon || faviconFor(it.url), title: it.title || it.url,
        sub: new Date(it.time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) + ' · ' + hostOf(it.url) + (it.visits > 1 ? ` · ${it.visits} visits` : ''),
        onopen: () => navigate(it.url), onaux: () => createTab(it.url, { background: true }),
        onremove: async (row) => { await nova.removeHistory(it.url); row.remove(); }
      }));
    }
    body.replaceChildren(...(out.length ? out : [h('div', { class: 'empty' }, q ? 'No matches.' : 'Your history is empty.')]));
  } else if (currentPanel === 'downloads') {
    const list = (await nova.getDownloads()).filter(d => !q || d.filename.toLowerCase().includes(q));
    for (const d of list) if (!downloads.has(d.id) && d.state === 'progressing') downloads.set(d.id, d);
    const clear = h('div', { style: { display: 'flex', justifyContent: 'flex-end', padding: '0 8px 6px' } },
      h('button', { class: 'link-btn', onclick: async () => { await nova.clearDownloads(); renderPanel(); } }, 'Clear list'));
    body.replaceChildren(clear, ...(list.length ? list.map(downloadRow) : [h('div', { class: 'empty' }, 'No downloads yet.')]));
  } else if (currentPanel === 'passwords') {
    const list = (await nova.pw.list()).filter(p => !q || p.host.includes(q) || (p.username || '').toLowerCase().includes(q));
    const head = h('div', { class: 'panel-actions' },
      h('button', { class: 'btn', onclick: importPasswords }, 'Import CSV'),
      h('button', { class: 'btn', onclick: async () => { const p = await nova.pw.exportCsv(); if (p) toast('Exported to ' + p); } }, 'Export'),
      h('button', { class: 'btn', onclick: addPasswordManually }, 'Add'));
    const rows = list.map(p => {
      const row = itemRow({ fav: faviconFor('https://' + p.host), title: p.host, sub: p.username || '(no username)', onopen: () => navigate('https://' + p.host),
        onremove: async (r) => { if (confirm(`Delete saved password for ${p.username || p.host}?`)) { await nova.pw.remove(p.id); r.remove(); } } });
      row.addEventListener('contextmenu', (e) => { e.preventDefault(); passwordMenu(p, e.clientX, e.clientY); });
      row.querySelector('.item-text').append(h('div', { class: 'pw-actions' },
        h('button', { class: 'link-btn', onclick: (e) => { e.stopPropagation(); navigator.clipboard.writeText(p.username || ''); toast('Username copied'); } }, 'Copy user'),
        h('button', { class: 'link-btn', onclick: async (e) => { e.stopPropagation(); await copySecret(await nova.pw.reveal(p.id)); } }, 'Copy password'),
        h('button', { class: 'link-btn', onclick: async (e) => { e.stopPropagation(); const v = await nova.pw.reveal(p.id); e.target.replaceWith(h('code', { class: 'pw-reveal' }, v)); } }, 'Show')));
      return row;
    });
    body.replaceChildren(head, ...(rows.length ? rows : [h('div', { class: 'empty' }, q ? 'No matches.' : 'No saved passwords yet. Nova offers to save them when you sign in, or import them from Chrome.')]));
  } else if (currentPanel === 'extensions') {
    const list = (await nova.ext.list()).filter(x => !q || x.name.toLowerCase().includes(q));
    const head = h('div', { class: 'panel-actions' },
      h('button', { class: 'btn', onclick: () => openImport() }, 'Import from Chrome'),
      h('button', { class: 'btn', onclick: async () => { try { const n = await nova.ext.loadUnpacked(); if (n) toast('Loaded ' + n); } catch (e) { toast(cleanErr(e)); } } }, 'Load unpacked…'));
    const rows = list.map(x => {
      const row = itemRow({ fav: x.icon, title: x.name, sub: `v${x.version || '?'}${x.enabled ? '' : ' · disabled'}`, onopen: () => x.enabled && x.popup && nova.ext.open(x.id, 'popup', innerWidth - 60, 90) });
      row.querySelector('.item-text').append(h('div', { class: 'pw-actions' },
        h('button', { class: 'link-btn', onclick: async (e) => { e.stopPropagation(); await nova.ext.toggle(x.folder, !x.enabled); } }, x.enabled ? 'Disable' : 'Enable'),
        x.options && x.enabled ? h('button', { class: 'link-btn', onclick: (e) => { e.stopPropagation(); nova.ext.open(x.id, 'options'); } }, 'Options') : null,
        h('button', { class: 'link-btn', onclick: async (e) => { e.stopPropagation(); if (confirm('Remove ' + x.name + '?')) await nova.ext.remove(x.folder); } }, 'Remove')));
      return row;
    });
    body.replaceChildren(head, ...(rows.length ? rows : [h('div', { class: 'empty' }, 'No extensions. Import them from Chrome or load an unpacked one.')]),
      h('div', { class: 'note' }, 'Extensions run on Chromium’s extension engine. Most content-script extensions (dark mode, password helpers, page tools) work; ones that rely on Chrome-only APIs may not.'));
  } else if (currentPanel === 'notes') {
    const ta = h('textarea', { id: 'notes-area', placeholder: 'Jot anything down — notes are saved automatically.' });
    ta.value = await nova.getNotes();
    ta.addEventListener('input', debounce(() => nova.setNotes(ta.value), 300));
    body.replaceChildren(ta); ta.focus();
  } else if (currentPanel === 'tabs') {
    const list = tabs.filter(t => !q || t.title.toLowerCase().includes(q) || realUrl(t.url).toLowerCase().includes(q));
    body.replaceChildren(...list.map(t => itemRow({
      fav: t.favicon, title: (t.id === activeId ? '● ' : '') + t.title, sub: (t.sleeping ? '💤 sleeping · ' : '') + (displayUrl(t.url) || 'New Tab'),
      onopen: () => activate(t.id), onremove: () => closeTab(t.id)
    })));
  }
}

function fmtBytes(n) { if (!n) return '0 B'; const u = ['B', 'KB', 'MB', 'GB', 'TB']; const i = Math.min(4, Math.floor(Math.log(n) / Math.log(1024))); return (n / Math.pow(1024, i)).toFixed(i ? 1 : 0) + ' ' + u[i]; }

function downloadRow(d) {
  const pct = d.total ? Math.round(d.received / d.total * 100) : 0;
  const elapsed = (Date.now() - d.startTime) / 1000;
  const speed = elapsed > 0 ? d.received / elapsed : 0;
  let meta;
  if (d.state === 'progressing') meta = `${fmtBytes(d.received)} of ${d.total ? fmtBytes(d.total) : '?'} · ${d.paused ? 'Paused' : fmtBytes(speed) + '/s'}${d.total && speed && !d.paused ? ' · ' + Math.ceil((d.total - d.received) / speed) + 's left' : ''}`;
  else meta = d.state === 'completed' ? fmtBytes(d.received || d.total) + ' · Done' : (d.state === 'cancelled' ? 'Cancelled' : 'Failed');
  const actions = h('div', { class: 'dl-actions' });
  const act = (label, a) => actions.append(h('button', { class: 'link-btn', onclick: () => nova.downloadAction(a === 'open' || a === 'show' ? (downloads.has(d.id) ? d.id : d.savePath) : d.id, a) }, label));
  if (d.state === 'progressing') { act(d.paused ? 'Resume' : 'Pause', d.paused ? 'resume' : 'pause'); act('Cancel', 'cancel'); }
  if (d.state === 'completed') { act('Open', 'open'); act('Show in folder', 'show'); }
  return h('div', { class: 'dl', 'data-dl': d.id },
    h('div', { class: 'dl-name', title: d.url }, d.filename),
    d.state === 'progressing' ? h('div', { class: 'dl-bar' }, h('div', { style: { width: pct + '%' } })) : null,
    h('div', { class: 'dl-meta' }, h('span', {}, meta)), actions);
}

nova.onDownload((d) => {
  const prev = downloads.get(d.id);
  downloads.set(d.id, d);
  if (!prev) toast('Downloading ' + d.filename, [{ label: 'Show', fn: () => openPanel('downloads') }]);
  if (d.state === 'completed' && prev && prev.state !== 'completed') {
    toast('Downloaded ' + d.filename, [{ label: 'Open', fn: () => nova.downloadAction(d.id, 'open') }, { label: 'Show in folder', fn: () => nova.downloadAction(d.id, 'show') }], 7000);
  }
  if (d.state === 'interrupted' && prev && prev.state !== 'interrupted') toast('Download failed: ' + d.filename);
  // aggregate progress ring
  const active = [...downloads.values()].filter(x => x.state === 'progressing');
  const ring = $('#download-ring');
  if (active.length) {
    const tot = active.reduce((a, x) => a + (x.total || 0), 0); const rec = active.reduce((a, x) => a + x.received, 0);
    ring.hidden = false; ring.style.setProperty('--p', tot ? Math.round(rec / tot * 100) : 5);
  } else ring.hidden = true;
  if (currentPanel === 'downloads' && !$('#sidebar').hidden) {
    const el = $(`[data-dl="${d.id}"]`);
    if (el) el.replaceWith(downloadRow(d)); else renderPanel();
  }
});

// ============================================================ Popup menu & main menu
function popupMenu(items, x, y, align = 'right', _stack = []) {
  const m = $('#popup-menu');
  const rows = [];
  if (_stack.length) {
    const back = h('div', { class: 'menu-item menu-back' }, h('span', { class: 'mi-icon', html: '<svg viewBox="0 0 24 24"><path d="M15 18l-6-6 6-6"/></svg>' }), h('span', {}, 'Back'));
    back.onclick = () => { const prev = _stack.pop(); popupMenu(prev.items, prev.x, prev.y, prev.align, _stack); };
    rows.push(back, h('div', { class: 'menu-sep' }));
  }
  for (const it of items) {
    if (it === 'sep') { rows.push(h('div', { class: 'menu-sep' })); continue; }
    if (it.el) { rows.push(it.el); continue; }
    let icon = null;
    if (it.icon) { icon = h('img', { class: 'mi-icon', src: it.icon, draggable: 'false' }); icon.onerror = () => icon.replaceWith(h('span', { class: 'mi-icon', html: ICONS.globe })); }
    else if (it.folder) icon = h('span', { class: 'mi-icon', html: ICONS.folder });
    const row = h('div', { class: 'menu-item' + (it.disabled ? ' disabled' : '') }, icon, h('span', { class: 'mi-label' }, it.label),
      it.kb ? h('span', { class: 'kb' }, it.kb) : null, it.sub ? h('span', { class: 'kb', html: '<svg viewBox="0 0 24 24" style="width:12px;height:12px"><path d="M9 6l6 6-6 6"/></svg>' }) : null);
    row.onclick = (e) => {
      if (it.disabled) return;
      if (it.sub) { _stack.push({ items, x, y, align }); popupMenu(it.sub(), x, y, align, _stack); return; }
      hidePopup(); it.fn && it.fn(e);
    };
    row.onauxclick = (e) => { if (e.button === 1 && it.fn && !it.sub) { hidePopup(); it.fn(e); } };
    if (it.ctx) row.oncontextmenu = (e) => { e.preventDefault(); hidePopup(); it.ctx(e); };
    rows.push(row);
  }
  m.replaceChildren(...rows);
  m.hidden = false;
  m.style.left = '0px'; m.style.top = '0px';
  const r = m.getBoundingClientRect();
  let left = align === 'right' ? x - r.width : x;
  left = Math.max(6, Math.min(left, innerWidth - r.width - 6));
  const top = Math.max(6, Math.min(y, innerHeight - r.height - 6));
  m.style.left = left + 'px'; m.style.top = top + 'px';
}
function hidePopup() { $('#popup-menu').hidden = true; }
document.addEventListener('mousedown', (e) => { if (!e.target.closest('#popup-menu')) hidePopup(); });
window.addEventListener('blur', hidePopup);

function mainMenu(x, y) {
  const t = activeTab();
  const zoomRow = h('div', { class: 'menu-zoom' }, h('span', {}, 'Zoom'),
    h('button', { class: 'icon-btn', onclick: () => zoom(-1), html: '<svg viewBox="0 0 24 24"><path d="M6 12h12"/></svg>' }),
    h('b', { id: 'menu-zoom-val' }, Math.round(Math.pow(1.2, (t && t.zoom) || 0) * 100) + '%'),
    h('button', { class: 'icon-btn', onclick: () => zoom(1), html: ICONS.plus }),
    h('button', { class: 'icon-btn', title: 'Full screen', onclick: () => { hidePopup(); nova.windowAction('fullscreen'); }, html: '<svg viewBox="0 0 24 24"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg>' }));
  popupMenu([
    { label: 'New tab', kb: 'Ctrl+T', fn: () => createTab() },
    { label: 'New window', kb: 'Ctrl+N', fn: () => nova.windowAction('new-window') },
    { label: 'New private window', kb: 'Ctrl+Shift+N', fn: () => nova.windowAction('new-private') },
    'sep', { el: zoomRow }, 'sep',
    { label: 'Command palette', kb: 'Ctrl+K', fn: () => openPalette() },
    { label: 'History', kb: 'Ctrl+H', fn: () => openPanel('history') },
    { label: 'Bookmarks', kb: 'Ctrl+Shift+O', fn: () => openPanel('bookmarks') },
    { label: 'Downloads', kb: 'Ctrl+J', fn: () => openPanel('downloads') },
    { label: 'Notes', kb: 'Ctrl+Shift+K', fn: () => openPanel('notes') },
    { label: 'Passwords', fn: () => openPanel('passwords') },
    { label: 'Extensions', fn: () => openPanel('extensions') },
    { label: 'Import from Chrome…', fn: () => openImport() },
    'sep',
    { label: 'Find in page', kb: 'Ctrl+F', fn: openFind },
    { label: 'Reader mode', kb: 'Ctrl+Shift+E', fn: readerMode },
    { label: split ? 'Exit split view' : 'Split view', kb: 'Ctrl+Shift+S', fn: () => openSplit() },
    { label: 'Picture in picture', kb: 'Ctrl+Shift+P', fn: pip },
    { label: 'Screenshot full page', kb: 'Ctrl+Shift+X', fn: () => screenshot(true) },
    { label: 'Translate page', fn: translatePage },
    { label: 'Print…', kb: 'Ctrl+P', fn: () => t && t.wv && t.wv.print() },
    { label: 'Save page as…', kb: 'Ctrl+S', fn: savePage },
    { label: 'Focus mode', kb: 'Ctrl+Shift+F', fn: toggleFocusMode },
    'sep',
    { label: 'Developer tools', kb: 'F12', fn: toggleDevtools },
    { label: 'Settings', kb: 'Ctrl+,', fn: openSettings }
  ], x, y);
}

function toggleFocusMode() {
  const on = document.body.classList.toggle('focus-mode');
  if (on) toast('Focus mode — press Ctrl+Shift+F to exit');
}
async function savePage() { const t = activeTab(); if (t && t.wcId) { const p = await nova.savePage(t.wcId, t.title); if (p) toast('Saved to ' + p); } }

// ============================================================ Command palette
const COMMANDS = [
  ['New tab', 'Ctrl+T', () => createTab()], ['New window', 'Ctrl+N', () => nova.windowAction('new-window')],
  ['New private window', 'Ctrl+Shift+N', () => nova.windowAction('new-private')], ['Close tab', 'Ctrl+W', () => activeId && closeTab(activeId)],
  ['Reopen closed tab', 'Ctrl+Shift+T', reopenClosed], ['Duplicate tab', 'Ctrl+Shift+D', () => duplicateTab()],
  ['Pin / unpin tab', 'Ctrl+Shift+L', () => togglePin()], ['Mute / unmute tab', 'Ctrl+M', () => toggleMute()],
  ['Toggle split view', 'Ctrl+Shift+S', () => openSplit()], ['Reader mode', 'Ctrl+Shift+E', readerMode],
  ['Picture in picture', 'Ctrl+Shift+P', pip], ['Screenshot full page', 'Ctrl+Shift+X', () => screenshot(true)],
  ['Screenshot visible area', '', () => screenshot(false)], ['Translate page', '', translatePage],
  ['Find in page', 'Ctrl+F', openFind], ['Print', 'Ctrl+P', () => { const t = activeTab(); t && t.wv && t.wv.print(); }],
  ['Save page as', 'Ctrl+S', savePage], ['Bookmark this page', 'Ctrl+D', () => toggleBookmark()],
  ['Show history', 'Ctrl+H', () => openPanel('history')], ['Show bookmarks', 'Ctrl+Shift+O', () => openPanel('bookmarks')],
  ['Show downloads', 'Ctrl+J', () => openPanel('downloads')], ['Open notes', 'Ctrl+Shift+K', () => openPanel('notes')],
  ['Toggle sidebar', 'Ctrl+Shift+Y', toggleSidebar], ['Toggle bookmarks bar', 'Ctrl+Shift+B', () => setSetting('showBookmarksBar', settings.showBookmarksBar === false)],
  ['Toggle vertical tabs', '', () => setSetting('verticalTabs', !settings.verticalTabs)],
  ['Toggle ad & tracker shield', '', () => $('#shield-btn').click()], ['Focus mode', 'Ctrl+Shift+F', toggleFocusMode],
  ['Zoom in', 'Ctrl+=', () => zoom(1)], ['Zoom out', 'Ctrl+-', () => zoom(-1)], ['Reset zoom', 'Ctrl+0', () => zoom(0, true)],
  ['Hard reload (bypass cache)', 'Ctrl+Shift+R', () => { const t = activeTab(); t && t.wv && t.wv.reloadIgnoringCache(); }],
  ['Developer tools', 'F12', toggleDevtools], ['View page source', 'Ctrl+U', () => { const t = activeTab(); t && createTab('view-source:' + realUrl(t.url)); }],
  ['Put background tabs to sleep', '', () => tabs.forEach(sleepTab)],
  ['Copy page URL', '', () => { const t = activeTab(); t && navigator.clipboard.writeText(realUrl(t.url)).then(() => toast('URL copied')); }],
  ['Copy page as Markdown link', '', () => { const t = activeTab(); t && navigator.clipboard.writeText(`[${t.title}](${realUrl(t.url)})`).then(() => toast('Markdown link copied')); }],
  ['Switch theme (dark/light)', '', () => setSetting('theme', document.body.classList.contains('light') ? 'dark' : 'light')],
  ['Clear browsing data', 'Ctrl+Shift+Del', () => openSettings('privacy')], ['Settings', 'Ctrl+,', () => openSettings()],
  ['Open file', 'Ctrl+O', openFile], ['Import from Chrome', '', () => openImport()],
  ['Show passwords', '', () => openPanel('passwords')], ['Import passwords CSV', '', importPasswords],
  ['Show extensions', '', () => openPanel('extensions')], ['Check for updates', '', () => nova.update.check().then(r => toast(r.status === 'ok' ? 'Update check done' : 'Updates are available in installed builds'))], ['Full screen', 'F11', () => nova.windowAction('fullscreen')]
];
let palItems = [], palSel = 0;
function openPalette(prefix = '') {
  $('#palette-overlay').hidden = false;
  const i = $('#palette-input'); i.value = prefix; i.focus();
  renderPalette();
}
function closePalette() { $('#palette-overlay').hidden = true; }
function fuzzy(text, q) {
  text = text.toLowerCase(); q = q.toLowerCase();
  if (text.includes(q)) return 100 - text.indexOf(q);
  let ti = 0, score = 0;
  for (const c of q) { const f = text.indexOf(c, ti); if (f < 0) return -1; score += f === ti ? 3 : 1; ti = f + 1; }
  return score;
}
function renderPalette() {
  const raw = $('#palette-input').value;
  const tabMode = raw.startsWith('>');
  const q = (tabMode ? raw.slice(1) : raw).trim();
  const items = [];
  const tabItems = tabs.map(t => ({ label: t.title, hint: displayUrl(t.url) || 'New Tab', fav: t.favicon, icon: ICONS.tab, run: () => activate(t.id), text: t.title + ' ' + realUrl(t.url) }));
  if (tabMode) items.push(...tabItems.map(it => ({ ...it, s: q ? fuzzy(it.text, q) : 1 })).filter(x => x.s >= 0));
  else {
    items.push(...COMMANDS.map(([label, kb, run]) => ({ label, kb, run, icon: ICONS.bolt, s: q ? fuzzy(label, q) : 1 })).filter(x => x.s >= 0));
    if (q) {
      items.push(...tabItems.map(it => ({ ...it, s: fuzzy(it.text, q) - 5 })).filter(x => x.s >= 0));
      const u = toUrl(q);
      items.push({ label: (u === searchUrl(q) ? 'Search: ' : 'Open: ') + q, icon: ICONS.search, run: () => navigate(u), s: 0.5 });
    }
  }
  items.sort((a, b) => b.s - a.s);
  palItems = items.slice(0, 50); palSel = 0;
  drawPalette();
}
function drawPalette() {
  $('#palette-list').replaceChildren(...palItems.map((it, i) => {
    const icon = it.fav ? h('img', { src: it.fav }) : h('span', { html: it.icon });
    const el = h('div', { class: 'pal-item' + (i === palSel ? ' sel' : '') }, icon, h('span', { class: 'pal-label' }, it.label),
      it.kb ? h('kbd', {}, it.kb) : (it.hint ? h('span', { class: 'pal-hint' }, it.hint.slice(0, 50)) : null));
    el.onclick = () => { closePalette(); it.run(); };
    el.onmousemove = () => { if (palSel !== i) { palSel = i; drawPalette(); } };
    return el;
  }));
  const sel = $('#palette-list .sel'); sel && sel.scrollIntoView({ block: 'nearest' });
}
$('#palette-input').addEventListener('input', renderPalette);
$('#palette-input').addEventListener('keydown', (e) => {
  if (e.key === 'ArrowDown') { e.preventDefault(); palSel = Math.min(palItems.length - 1, palSel + 1); drawPalette(); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); palSel = Math.max(0, palSel - 1); drawPalette(); }
  else if (e.key === 'Enter') { const it = palItems[palSel]; closePalette(); it && it.run(); }
  else if (e.key === 'Escape') closePalette();
});
$('#palette-overlay').addEventListener('mousedown', (e) => { if (e.target.id === 'palette-overlay') closePalette(); });

// ============================================================ Text prompt
function askText(title, value = '', secret = false) {
  return new Promise((resolve) => {
    const input = h('input', { type: secret ? 'password' : 'text', value, style: { width: '100%', height: '36px', padding: '0 10px', borderRadius: '8px', border: '1px solid var(--border)', background: 'var(--bg)', outline: 'none' } });
    const ov = h('div', { class: 'overlay' }, h('div', { class: 'modal', style: { width: '420px' } },
      h('div', { class: 'modal-head' }, h('h2', {}, title)),
      h('div', { class: 'modal-body', style: { padding: '18px' } }, input,
        h('div', { style: { display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '14px' } },
          h('button', { class: 'btn', onclick: () => done(null) }, 'Cancel'), h('button', { class: 'btn primary', onclick: () => done(input.value.trim()) }, 'Save')))));
    const done = (v) => { ov.remove(); resolve(v); };
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') done(input.value.trim()); if (e.key === 'Escape') done(null); });
    document.body.append(ov); input.focus(); input.select();
  });
}

// ============================================================ Settings
async function setSetting(k, v) {
  settings = await nova.setSettings({ [k]: v });
  applySettings();
}

function applySettings() {
  const theme = settings.theme === 'system' ? (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark') : settings.theme;
  document.body.classList.toggle('light', theme === 'light' && !IS_PRIVATE);
  if (!IS_PRIVATE && settings.accent) document.body.style.setProperty('--accent', settings.accent);
  document.body.classList.toggle('vertical-tabs', !!settings.verticalTabs);
  renderBookmarksBar();
  updateShield();
}

function openSettings(scrollTo) {
  closeTransient();
  $('#settings-overlay').hidden = false;
  renderSettings().then(() => { if (scrollTo) { const el = $(`[data-section="${scrollTo}"]`); el && el.scrollIntoView(); } });
}
function closeSettings() { $('#settings-overlay').hidden = true; }
$('#settings-close').onclick = closeSettings;
$('#settings-overlay').addEventListener('mousedown', (e) => { if (e.target.id === 'settings-overlay') closeSettings(); });

async function renderSettings() {
  const body = $('#settings-body');
  const info = await nova.appInfo();
  const field = (label, sub, ctl) => h('div', { class: 'field' }, h('div', { class: 'field-label' }, label, sub ? h('small', {}, sub) : null), h('div', { class: 'ctl' }, ctl));
  const toggle = (key) => { const i = h('input', { type: 'checkbox' }); i.checked = !!settings[key]; i.onchange = () => setSetting(key, i.checked); return h('label', { class: 'switch' }, i, h('span')); };
  const select = (key, opts, after) => {
    const s = h('select', {}, ...Object.entries(opts).map(([v, l]) => h('option', { value: v }, l)));
    s.value = settings[key] ?? Object.keys(opts)[0];
    s.onchange = async () => { await setSetting(key, s.value); after && after(); }; return s;
  };
  const text = (key, ph) => { const i = h('input', { type: 'text', placeholder: ph || '' }); i.value = settings[key] || ''; i.onchange = () => setSetting(key, i.value.trim()); return i; };
  const section = (title, id) => h('div', { class: 'section-title', 'data-section': id }, title);

  const accents = ['#7c5cff', '#3b82f6', '#06b6d4', '#10b981', '#f59e0b', '#ef4444', '#ec4899', '#a3a3a3'];
  const sw = h('div', { class: 'swatches' }, ...accents.map(c => h('div', { class: 'swatch' + (settings.accent === c ? ' sel' : ''), style: { background: c }, onclick: async () => { await setSetting('accent', c); renderSettings(); } })));

  const clearBoxes = { history: true, cache: true, cookies: false, downloads: false };
  const clearRow = h('div', { style: { display: 'flex', gap: '14px', flexWrap: 'wrap', alignItems: 'center' } },
    ...Object.keys(clearBoxes).map(k => { const c = h('input', { type: 'checkbox' }); c.checked = clearBoxes[k]; c.onchange = () => (clearBoxes[k] = c.checked);
      return h('label', { style: { display: 'flex', gap: '5px', alignItems: 'center' } }, c, { history: 'History', cache: 'Cache', cookies: 'Cookies & site data', downloads: 'Download list' }[k]); }),
    h('button', { class: 'btn danger', onclick: async () => { await nova.clearData(clearBoxes); toast('Browsing data cleared'); } }, 'Clear now'));

  body.replaceChildren(...[
    section('Your data', 'import'),
    field('Import from Chrome', settings.importedFrom ? 'Last imported from ' + settings.importedFrom : 'Bookmarks, history, extensions and passwords from Chrome, Edge, Brave, Opera, Vivaldi or Arc.',
      h('button', { class: 'btn primary', onclick: () => openImport() }, 'Import…')),
    field('Save & fill passwords', info.encryption ? 'Encrypted with your operating system’s secure storage.' : 'OS secure storage unavailable — passwords are stored obfuscated only.', toggle('passwordManager')),
    field('Saved passwords', null, h('button', { class: 'btn', onclick: () => { closeSettings(); openPanel('passwords'); } }, 'Manage…')),
    field('Extensions', null, h('button', { class: 'btn', onclick: () => { closeSettings(); openPanel('extensions'); } }, 'Manage…')),
    section('Search & startup'),
    field('Search engine', 'Used by the address bar. Tip: use !yt, !w, !gh, !r, !a, !m bangs.', select('searchEngine', Object.fromEntries(Object.entries(ENGINES).map(([k, v]) => [k, v.name])), renderSettings)),
    settings.searchEngine === 'custom' ? field('Custom search URL', 'Use %s where the query goes.', text('customSearchUrl', 'https://example.com/?q=%s')) : null,
    field('Home page', 'nova://newtab or any URL', text('homepage', 'nova://newtab')),
    field('Restore tabs on startup', null, toggle('restoreSession')),

    section('Appearance'),
    field('Theme', null, select('theme', { dark: 'Dark', light: 'Light', system: 'System' }, applySettings)),
    field('Accent color', null, sw),
    field('Vertical tabs', 'Show tabs in a side column.', toggle('verticalTabs')),
    field('Show bookmarks bar', null, toggle('showBookmarksBar')),
    field('New tab wallpaper', null, toggle('newTabWallpaper')),

    section('Performance'),
    field('Memory saver', 'Sleep tabs you haven’t used for a while (pinned & playing tabs stay awake).', toggle('memorySaver')),
    field('Sleep after (minutes)', null, (() => { const i = h('input', { type: 'number', min: '5', max: '600' }); i.value = settings.sleepMinutes || 30; i.onchange = () => setSetting('sleepMinutes', Math.max(5, +i.value || 30)); return i; })()),

    section('Network & access', 'network'),
    field('Secure DNS (DNS-over-HTTPS)', 'Encrypts DNS lookups so networks can’t see or filter them.', select('secureDns', { automatic: 'Automatic', secure: 'Always (strict)', off: 'Off' })),
    field('DoH server', 'e.g. Cloudflare, Google, Quad9, NextDNS', select('dohServer', {
      'https://cloudflare-dns.com/dns-query': 'Cloudflare (1.1.1.1)', 'https://dns.google/dns-query': 'Google (8.8.8.8)',
      'https://dns.quad9.net/dns-query': 'Quad9', 'https://doh.opendns.com/dns-query': 'OpenDNS', 'https://dns.adguard-dns.com/dns-query': 'AdGuard',
      'https://dns.mullvad.net/dns-query': 'Mullvad'
    })),
    field('Proxy', 'Leave empty for system proxy. e.g. socks5://127.0.0.1:9050 or http=proxy:8080', text('proxyRules', 'socks5://host:port')),
    field('User agent', 'How Nova identifies itself to websites.', select('userAgent', {
      default: 'Chrome (default)', 'chrome-windows': 'Chrome on Windows', 'chrome-mac': 'Chrome on macOS', firefox: 'Firefox',
      'safari-iphone': 'Safari on iPhone', android: 'Chrome on Android', custom: 'Custom…'
    }, renderSettings)),
    settings.userAgent === 'custom' ? field('Custom user agent', null, text('customUserAgent')) : null,
    field('Site permissions', 'Camera, microphone, location, notifications, etc.', select('permissions', { allow: 'Allow all (nothing blocked)', ask: 'Ask each time', deny: 'Block all' })),

    section('Privacy', 'privacy'),
    field('Ad & tracker shield', 'Off by default — Nova blocks nothing unless you turn this on.', toggle('shield')),
    field('Upgrade to HTTPS', 'Automatically use secure connections when typing http:// addresses.', toggle('httpsUpgrade')),
    field('Send Do Not Track / GPC', null, toggle('doNotTrack')),
    field('Clear browsing data', null, clearRow),

    section('Downloads'),
    field('Download folder', settings.downloadDir || 'System Downloads folder', h('button', { class: 'btn', onclick: async () => { const f = await nova.chooseFolder(); if (f) { await setSetting('downloadDir', f); renderSettings(); } } }, 'Change…')),
    field('Ask where to save each file', null, toggle('askWhereToSave')),

    section('System'),
    field('Default browser', 'Make Nova open web links from other apps.', h('button', { class: 'btn', onclick: async () => toast((await nova.setDefaultBrowser()) ? 'Nova is now your default browser' : 'Your OS asked to confirm — check system settings') }, 'Make default')),
    field('Close window when last tab closes', null, toggle('closeWindowWithLastTab')),

    section('Updates'),
    field('Automatic updates', info.packaged ? 'Nova checks for new versions every few hours and installs them on restart.' : 'Updates are only available in installed builds.',
      h('button', { class: 'btn', disabled: !info.packaged, onclick: async (e) => { e.target.textContent = 'Checking…'; const r = await nova.update.check(); e.target.textContent = r.status === 'ok' ? (r.version && r.version !== info.version ? 'Downloading ' + r.version : 'Up to date') : 'Check failed'; } }, 'Check now')),
    section('About'),
    h('div', { class: 'about' },
      h('div', {}, h('b', {}, 'Nova Browser ' + info.version)),
      h('div', {}, `Chromium ${info.chrome} · Electron ${info.electron} · V8 ${info.v8} · ${info.platform}-${info.arch}`),
      h('div', {}, 'Profile: ' + info.userData))
  ].filter(Boolean));
}

// ============================================================ Passwords helpers
const cleanErr = (e) => String((e && e.message) || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
async function copySecret(v) {
  await navigator.clipboard.writeText(v || '');
  toast('Password copied — clipboard clears in 45 seconds');
  setTimeout(async () => { try { if ((await navigator.clipboard.readText()) === v) await navigator.clipboard.writeText(''); } catch {} }, 45000);
}
function passwordMenu(p, x, y) {
  popupMenu([
    { label: 'Copy username', fn: () => navigator.clipboard.writeText(p.username || '') },
    { label: 'Copy password', fn: async () => copySecret(await nova.pw.reveal(p.id)) },
    { label: 'Open site', fn: () => navigate('https://' + p.host) },
    'sep',
    { label: 'Delete', fn: async () => { await nova.pw.remove(p.id); renderPanel(); } }
  ], x, y, 'left');
}
async function importPasswords() {
  try {
    const r = await nova.pw.importCsv();
    if (r) { toast(`Passwords imported: ${r.added} new, ${r.updated} updated${r.skipped ? `, ${r.skipped} skipped` : ''}`); if (currentPanel === 'passwords') renderPanel(); }
    return r;
  } catch (e) { toast(cleanErr(e)); return null; }
}
async function addPasswordManually() {
  const url = await askText('Website (e.g. example.com)', activeTab() && /^https?:/.test(realUrl(activeTab().url)) ? new URL(realUrl(activeTab().url)).origin : '');
  if (!url) return;
  const username = await askText('Username or email', '');
  if (username === null) return;
  const password = await askText('Password', '', true);
  if (!password) return;
  await nova.pw.add({ url: /^https?:/.test(url) ? url : 'https://' + url, username, password });
  toast('Password saved'); renderPanel();
}
nova.onPwOffer(({ id, host, username, update }) => {
  toast(`${update ? 'Update' : 'Save'} password for ${username ? username + ' on ' : ''}${host}?`, [
    { label: update ? 'Update' : 'Save', fn: async () => { await nova.pw.respond(id, 'save'); toast('Password saved'); if (currentPanel === 'passwords') renderPanel(); } },
    { label: 'Never for this site', fn: () => nova.pw.respond(id, 'never') }
  ], 30000, 'key');
});
nova.onUpdateReady((version) => {
  toast(`Nova ${version} is ready to install.`, [{ label: 'Restart now', fn: () => nova.update.install() }], 60000);
});

async function refreshNewTabs() {
  const src = await newTabSrc();
  for (const t of tabs) if (t.wv && isNewTab(t.url)) { try { t.wv.loadURL(src); } catch {} }
}

// ============================================================ Import from Chrome
async function openImport(firstRun) {
  closeTransient(); closeSettings();
  const profiles = await nova.importer.detect();
  const ov = h('div', { class: 'overlay', id: 'import-overlay' });
  const close = () => ov.remove();
  const body = h('div', { class: 'modal-body import-body' });
  const modal = h('div', { class: 'modal', style: { width: 'min(620px, 94vw)' } },
    h('div', { class: 'modal-head' }, h('h2', {}, firstRun ? 'Welcome to Nova 👋' : 'Import from another browser'),
      h('button', { class: 'icon-btn', html: ICONS.x, onclick: close })), body);
  ov.append(modal);
  ov.addEventListener('mousedown', (e) => { if (e.target === ov) close(); });
  document.body.append(ov);

  if (!profiles.length) {
    body.append(h('p', {}, 'No Chrome, Edge, Brave, Vivaldi, Opera or Arc profile was found on this computer.'),
      h('p', { class: 'muted' }, 'You can still import passwords from a CSV file exported from any browser or password manager.'),
      h('div', { class: 'pe-btns' }, h('button', { class: 'btn primary', onclick: async () => { await importPasswords(); } }, 'Import passwords CSV…'), h('button', { class: 'btn', onclick: close }, 'Close')));
    return;
  }
  if (firstRun) body.append(h('p', {}, 'Bring over your bookmarks, history, extensions and passwords so Nova feels like home.'));
  const sel = h('select', { class: 'import-select' }, ...profiles.map((p, i) => h('option', { value: i }, p.name)));
  const chk = (label, sub, on = true) => { const c = h('input', { type: 'checkbox' }); c.checked = on; return [c, h('label', { class: 'import-opt' }, c, h('span', {}, h('b', {}, label), sub ? h('small', {}, sub) : null))]; };
  const [cB, lB] = chk('Bookmarks', 'Including all folders and the bookmarks bar');
  const [cH, lH] = chk('Browsing history', 'Powers address-bar suggestions and top sites');
  const [cE, lE] = chk('Extensions', 'Copies installed extensions into Nova');
  const [cS, lS] = chk('Home page', null, false);
  const [cP, lP] = chk('Passwords', 'Chrome lets you export them to a file — we’ll walk you through it');
  const info = h('div', { class: 'muted import-info' });
  const updateInfo = () => {
    const p = profiles[+sel.value];
    info.textContent = `${p.hasBookmarks ? 'Bookmarks ✓' : 'No bookmarks file'} · ${p.hasHistory ? 'History ✓' : 'No history file'} · ${p.extensions} extension${p.extensions === 1 ? '' : 's'}`;
    lE.style.display = p.extensions ? '' : 'none';
  };
  sel.onchange = updateInfo; updateInfo();
  const status = h('div', { class: 'import-status' });
  const go = h('button', { class: 'btn primary' }, 'Import');
  body.append(h('div', { class: 'field' }, h('div', { class: 'field-label' }, 'Import from'), h('div', { class: 'ctl' }, sel)), info,
    h('div', { class: 'import-opts' }, lB, lH, lE, lS, lP), status,
    h('div', { class: 'pe-btns' }, go, h('button', { class: 'btn', onclick: close }, firstRun ? 'Skip for now' : 'Cancel')));

  go.onclick = async () => {
    const p = profiles[+sel.value];
    go.disabled = true; go.textContent = 'Importing…';
    status.replaceChildren(h('span', { class: 'tab-spinner' }), h('span', {}, ' Importing from ' + p.name + '…'));
    let r;
    try {
      r = await nova.importer.run({ dir: p.dir, bookmarks: cB.checked, history: cH.checked, extensions: cE.checked && p.extensions > 0, settings: cS.checked });
    } catch (e) {
      status.replaceChildren(h('div', { class: 'import-err' }, cleanErr(e)));
      go.disabled = false; go.textContent = 'Try again'; return;
    }
    const lines = [];
    if (cB.checked) lines.push(`✓ ${r.bookmarks} bookmarks`);
    if (cH.checked) lines.push(`✓ ${r.history.toLocaleString()} history entries`);
    if (cE.checked && p.extensions) lines.push(`✓ ${r.extensions} extensions`);
    status.replaceChildren(h('div', { class: 'import-ok' }, lines.join('   ')),
      ...r.errors.map(e => h('div', { class: 'import-err' }, e)),
      ...(r.extensionErrors.length ? [h('details', { class: 'muted' }, h('summary', {}, `${r.extensionErrors.length} extension(s) couldn’t be loaded`), ...r.extensionErrors.map(e => h('div', {}, e)))] : []));
    bookmarks = await nova.getBookmarks(); renderBookmarksBar();
    refreshNewTabs();
    go.textContent = 'Done'; go.onclick = close; go.disabled = false;
    if (cP.checked) showPasswordSteps(body, p);
  };
  if (firstRun) nova.setSettings({ firstRunDone: true });
}

function showPasswordSteps(body, p) {
  const isChrome = /Chrome|Chromium/.test(p.browser);
  const isEdge = /Edge/.test(p.browser);
  const settingsUrl = isEdge ? 'edge://wallet/passwords' : /Brave/.test(p.browser) ? 'brave://password-manager/settings' : 'chrome://password-manager/settings';
  body.append(h('div', { class: 'pw-steps' },
    h('h3', {}, '🔑 Import your passwords'),
    h('p', { class: 'muted' }, `${p.browser} encrypts saved passwords so that only it can read them. It has a built-in export for exactly this:`),
    h('ol', {},
      h('li', {}, 'Open ', h('b', {}, p.browser), ' and go to ', h('code', { class: 'copyable', title: 'Click to copy', onclick: (e) => { navigator.clipboard.writeText(settingsUrl); e.target.textContent = 'copied ✓'; } }, settingsUrl)),
      h('li', {}, isChrome ? 'Under “Export passwords”, click Download file and confirm with your computer password.' : 'Choose “Export passwords” and save the file.'),
      h('li', {}, 'Come back here and pick that file:')),
    h('button', { class: 'btn primary', onclick: async (e) => { const r = await importPasswords(); if (r) e.target.replaceWith(h('div', { class: 'import-ok' }, `✓ ${r.added + r.updated} passwords imported`)); } }, 'Choose passwords CSV…')));
  body.scrollTop = body.scrollHeight;
}

// ============================================================ Toasts, misc
function toast(msg, actions = [], ms = 4500, icon) {
  const el = h('div', { class: 'toast' }, icon ? h('span', { class: 'toast-icon', html: ICONS[icon] || '' }) : null, h('span', {}, msg),
    ...actions.map(a => h('button', { class: 'link-btn', onclick: () => { el.remove(); a.fn(); } }, a.label)),
    actions.length ? h('button', { class: 'toast-x', html: ICONS.x, title: 'Dismiss', onclick: () => el.remove() }) : null);
  $('#toasts').append(el);
  while ($('#toasts').children.length > 4) $('#toasts').firstChild.remove();
  setTimeout(() => el.remove(), ms);
}

function closeTransient() { hidePopup(); hideSuggestions(); }

async function openFile() { for (const u of await nova.openFileDialog()) createTab(u); }

let saveSession = debounce(() => {
  if (IS_PRIVATE) return;
  nova.setSession({
    tabs: tabs.map(t => ({ url: realUrl(t.url), title: t.title, pinned: t.pinned, favicon: t.favicon })),
    active: tabs.findIndex(t => t.id === activeId)
  });
}, 800);

// Drag a link/text onto the tab strip to open it.
for (const el of [tabsEl, $('#titlebar')]) {
  el.addEventListener('dragover', (e) => { if (!e.dataTransfer.types.includes('text/nova-tab')) e.preventDefault(); });
  el.addEventListener('drop', (e) => {
    if (e.dataTransfer.types.includes('text/nova-tab')) return;
    e.preventDefault();
    const u = e.dataTransfer.getData('text/uri-list') || e.dataTransfer.getData('text/plain');
    if (u) createTab(toUrl(u.split('\n')[0]));
  });
}

// Keys inside the chrome UI (pages get their own keys; global shortcuts live in the app menu).
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (!$('#palette-overlay').hidden) return closePalette();
    if (!$('#settings-overlay').hidden) return closeSettings();
    if (!$('#popup-menu').hidden) return hidePopup();
    if (!$('#findbar').hidden) return closeFind();
    if (document.body.classList.contains('focus-mode')) return toggleFocusMode();
    const t = activeTab(); if (t && t.loading && t.wv) t.wv.stop();
  }
});

// Window controls
// Native window buttons are drawn by the OS (title bar overlay / macOS traffic lights).
nova.onWindowState((s) => {
  document.body.classList.toggle('fullscreen', s === 'fullscreen');
  if (s !== 'fullscreen') document.body.classList.remove('fullscreen-html');
});

// ============================================================ Commands from main (menu/shortcuts/context menu)
nova.onCommand(({ cmd, arg }) => {
  const t = activeTab();
  const wv = t && t.wv;
  switch (cmd) {
    case 'new-tab': return createTab();
    case 'close-tab': return t && closeTab(t.id);
    case 'reopen-tab': return reopenClosed();
    case 'focus-address': if (document.body.classList.contains('focus-mode')) toggleFocusMode(); addr.focus(); addr.select(); return;
    case 'open-file': return openFile();
    case 'save-page': return savePage();
    case 'print': return wv && wv.print();
    case 'find': return openFind();
    case 'find-next': return $('#findbar').hidden ? openFind() : doFind(true, true);
    case 'find-prev': return $('#findbar').hidden ? openFind() : doFind(false, true);
    case 'palette': return $('#palette-overlay').hidden ? openPalette(arg || '') : closePalette();
    case 'reload': return wv && wv.reload();
    case 'hard-reload': return wv && wv.reloadIgnoringCache();
    case 'zoom-in': return zoom(1);
    case 'zoom-out': return zoom(-1);
    case 'zoom-reset': return zoom(0, true);
    case 'reader': return readerMode();
    case 'split': return openSplit();
    case 'sidebar': return toggleSidebar();
    case 'bookmarks-bar': return setSetting('showBookmarksBar', settings.showBookmarksBar === false);
    case 'focus-mode': return toggleFocusMode();
    case 'devtools': return toggleDevtools();
    case 'view-source': return t && !isNewTab(t.url) && createTab('view-source:' + realUrl(t.url), { openerTab: t });
    case 'back': return wv && wv.canGoBack() && wv.goBack();
    case 'forward': return wv && wv.canGoForward() && wv.goForward();
    case 'home': return navigate(settings.homepage || 'nova://newtab');
    case 'panel': return openPanel(arg, true);
    case 'clear-data': return openSettings('privacy');
    case 'bookmark': return toggleBookmark();
    case 'screenshot': return screenshot(true);
    case 'pip': return pip();
    case 'mute': return toggleMute();
    case 'duplicate': return duplicateTab();
    case 'pin': return togglePin();
    case 'settings': return openSettings();
    case 'translate': return translatePage();
    case 'import': return openImport();
    case 'open-split': { const n = createTab(arg, { background: true, openerTab: t }); return openSplit(n.id); }
    case 'next-tab': case 'prev-tab': {
      if (!tabs.length) return;
      const i = tabs.indexOf(t); const n = (i + (cmd === 'next-tab' ? 1 : -1) + tabs.length) % tabs.length;
      return activate(tabs[n].id);
    }
    case 'goto-tab': { const tt = arg === -1 ? tabs[tabs.length - 1] : tabs[arg]; return tt && activate(tt.id); }
    case 'open-url': return createTab(arg, { openerTab: t });
    case 'open-url-bg': return createTab(arg, { background: true, openerTab: t });
    case 'search-bg': return createTab(searchUrl(arg), { background: true, openerTab: t });
  }
});

nova.onOpenTab(({ url, background, openerId }) => {
  const opener = openerId ? tabs.find(t => t.wcId === openerId) : null;
  createTab(url, { background: !!background, openerTab: opener || activeTab() });
});
nova.onSettings((s) => { settings = s; applySettings(); });
nova.onBookmarks((b) => { bookmarks = b; renderBookmarksBar(); updateToolbar(); if (currentPanel === 'bookmarks') renderPanel(); });
matchMedia('(prefers-color-scheme: light)').addEventListener('change', applySettings);

// ============================================================ Boot
(async function boot() {
  document.body.classList.toggle('mac', nova.platform === 'darwin');
  if (IS_PRIVATE) { document.body.classList.add('private'); $('#private-badge').hidden = false; }
  settings = await nova.getSettings();
  bookmarks = await nova.getBookmarks();
  applySettings();
  if (!IS_PRIVATE && !settings.firstRunDone) setTimeout(() => openImport(true), 600);

  if (INITIAL_URLS && INITIAL_URLS.length) {
    INITIAL_URLS.forEach((u, i) => createTab(u, { background: i > 0 }));
    return;
  }
  const sess = !IS_PRIVATE && settings.restoreSession ? await nova.getSession() : null;
  if (sess && sess.tabs && sess.tabs.length) {
    const act = Math.max(0, Math.min(sess.active, sess.tabs.length - 1));
    sess.tabs.forEach((t, i) => {
      const tab = createTab(t.url, { background: true, lazy: i !== act, pinned: t.pinned, title: t.title, favicon: t.favicon });
      if (i !== act) tab.sleeping = true;
    });
    activate(tabs[act].id);
  } else {
    createTab(settings.homepage || 'nova://newtab');
  }
})();
