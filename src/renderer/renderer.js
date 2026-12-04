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
const ERROR_PAGE = new URL('../pages/error.html', location.href).href;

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
  wv.addEventListener('did-start-loading', () => { tab.loading = true; updateTab(tab); if (isActive()) updateToolbar(); setProgress(tab, 0.15); });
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
  wv.addEventListener('enter-html-full-screen', () => { document.body.classList.add('fullscreen-html'); nova.windowAction('fullscreen'); });
  wv.addEventListener('leave-html-full-screen', () => { document.body.classList.remove('fullscreen-html'); nova.windowAction('fullscreen'); });
  wv.addEventListener('did-fail-load', async (e) => {
    if (!e.isMainFrame || e.errorCode === -3 || e.errorCode === 0) return;
    const q = new URLSearchParams({ url: e.validatedURL, code: e.errorCode, desc: e.errorDescription, theme: document.body.classList.contains('light') ? 'light' : 'dark' });
    wv.loadURL(ERROR_PAGE + '?' + q.toString());
  });
  wv.addEventListener('focus', () => {
    if (split && (tab.id === split.left || tab.id === split.right) && tab.id !== activeId) activate(tab.id, { keepFocus: true });
    closeTransient();
  });
  wv.addEventListener('crashed', () => toast(`Tab “${tab.title}” crashed.`, [{ label: 'Reload', fn: () => wv.reload() }]));
  wv.addEventListener('render-process-gone', () => toast(`Tab “${tab.title}” stopped responding.`, [{ label: 'Reload', fn: () => wv.reload() }]));
}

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
    if (!t.wv) continue;
    const vis = split ? (t.id === split.left || t.id === split.right) : t.id === activeId;
    t.wv.classList.toggle('visible', vis);
    t.wv.classList.toggle('left', !!split && t.id === split.left);
    t.wv.classList.toggle('right', !!split && t.id === split.right);
    t.wv.classList.toggle('focused-pane', !!split && t.id === activeId);
  }
}

function closeTab(id) {
  const i = tabs.findIndex(t => t.id === id);
  if (i < 0) return;
  const tab = tabs[i];
  if (!isNewTab(tab.url)) closedTabs.push({ url: tab.url, title: tab.title, index: i, pinned: tab.pinned });
  if (closedTabs.length > 30) closedTabs.shift();
  if (tab.wv) tab.wv.remove();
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

function tabEl(tab) {
  const el = h('div', {
    class: 'tab', role: 'tab', draggable: 'true', 'data-id': tab.id, title: tab.title + (tab.url && !isNewTab(tab.url) ? '\n' + realUrl(tab.url) : '')
  });
  el.classList.toggle('active', tab.id === activeId);
  el.classList.toggle('pinned', tab.pinned);
  el.classList.toggle('sleeping', !!tab.sleeping);
  el.classList.toggle('split-partner', !!split && (tab.id === split.left || tab.id === split.right));
  if (tab.loading) el.append(h('div', { class: 'tab-spinner' }));
  else if (tab.favicon) {
    const img = h('img', { class: 'tab-favicon', src: tab.favicon });
    img.onerror = () => { img.replaceWith(h('span', { class: 'tab-favicon', html: ICONS.globe })); };
    el.append(img);
  } else el.append(h('span', { class: 'tab-favicon', html: isNewTab(tab.url) ? ICONS.bolt : ICONS.globe }));
  el.append(h('span', { class: 'tab-title' }, tab.title || 'Untitled'));
  if (tab.audible || tab.muted) {
    el.append(h('button', { class: 'tab-audio', title: tab.muted ? 'Unmute tab' : 'Mute tab', html: tab.muted ? ICONS.muted : ICONS.speaker,
      onmousedown: (e) => e.stopPropagation(), onclick: (e) => { e.stopPropagation(); toggleMute(tab); } }));
  }
  el.append(h('button', { class: 'tab-close', title: 'Close tab (Ctrl+W)', html: ICONS.x, onmousedown: (e) => e.stopPropagation(), onclick: (e) => { e.stopPropagation(); closeTab(tab.id); } }));
  el.addEventListener('mousedown', (e) => { if (e.button === 0) activate(tab.id); });
  el.addEventListener('auxclick', (e) => { if (e.button === 1) { e.preventDefault(); closeTab(tab.id); } });
  el.addEventListener('dblclick', (e) => e.stopPropagation());
  el.addEventListener('contextmenu', (e) => { e.preventDefault(); tabMenu(tab, e.clientX, e.clientY); });
  el.addEventListener('dragstart', (e) => { el.classList.add('dragging'); e.dataTransfer.setData('text/nova-tab', String(tab.id)); e.dataTransfer.setData('text/uri-list', realUrl(tab.url)); });
  el.addEventListener('dragend', () => el.classList.remove('dragging'));
  el.addEventListener('dragover', (e) => { if (e.dataTransfer.types.includes('text/nova-tab')) { e.preventDefault(); el.classList.add('drop-before'); } });
  el.addEventListener('dragleave', () => el.classList.remove('drop-before'));
  el.addEventListener('drop', (e) => {
    el.classList.remove('drop-before');
    const fromId = +e.dataTransfer.getData('text/nova-tab'); if (!fromId || fromId === tab.id) return;
    e.preventDefault();
    const from = tabs.findIndex(t => t.id === fromId); const [moved] = tabs.splice(from, 1);
    tabs.splice(tabs.findIndex(t => t.id === tab.id), 0, moved);
    renderTabs(); saveSession();
  });
  return el;
}

function renderTabs() {
  // pinned tabs always first
  tabs.sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0));
  tabsEl.replaceChildren(...tabs.map(tabEl));
  vtabsEl.replaceChildren(...tabs.map(tabEl), h('button', { class: 'tab new', onclick: () => createTab() }, h('span', { html: ICONS.plus }), 'New tab'));
  const active = tabsEl.querySelector('.tab.active');
  if (active) active.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  if (currentPanel === 'tabs') renderPanel();
}
const updateTab = () => renderTabsSoon();
const renderTabsSoon = (() => { let raf = 0; return () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; renderTabs(); }); }; })();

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

function renderBookmarksBar() {
  const bar = $('#bookmarks-bar');
  document.body.classList.toggle('no-bookmarks-bar', settings.showBookmarksBar === false);
  if (!bookmarks.length) { bar.replaceChildren(h('span', { class: 'bm-empty' }, 'Press Ctrl+D to bookmark a page — it will appear here.')); return; }
  bar.replaceChildren(...bookmarks.map(b => {
    const img = h('img', { src: b.favicon || faviconFor(b.url) });
    img.onerror = () => img.replaceWith(h('span', { html: ICONS.globe }));
    const el = h('button', { class: 'bm', title: b.title + '\n' + b.url }, img, h('span', {}, b.title));
    el.addEventListener('click', (e) => (e.ctrlKey || e.metaKey) ? createTab(b.url, { background: true }) : navigate(b.url));
    el.addEventListener('auxclick', (e) => { if (e.button === 1) createTab(b.url, { background: true }); });
    el.addEventListener('contextmenu', (e) => { e.preventDefault(); popupMenu([
      { label: 'Open', fn: () => navigate(b.url) },
      { label: 'Open in new tab', fn: () => createTab(b.url, { background: true }) },
      { label: 'Open in split view', fn: () => { const n = createTab(b.url, { background: true }); openSplit(n.id); } },
      { label: 'Rename…', fn: async () => { const n = await askText('Bookmark name', b.title); if (n) bookmarks = await nova.updateBookmark(b.url, { title: n }); } },
      { label: 'Copy link', fn: () => navigator.clipboard.writeText(b.url) },
      'sep',
      { label: 'Delete', fn: async () => { bookmarks = await nova.removeBookmark(b.url); } }
    ], e.clientX, e.clientY); });
    return el;
  }));
}

// ============================================================ Sidebar panels
let currentPanel = null;
function toggleSidebar() { if ($('#sidebar').hidden) openPanel(currentPanel || 'bookmarks'); else closeSidebar(); }
function closeSidebar() { $('#sidebar').hidden = true; }
function openPanel(name, toggle) {
  if (toggle && !$('#sidebar').hidden && currentPanel === name) return closeSidebar();
  currentPanel = name;
  $('#sidebar').hidden = false;
  $$('.sidebar-tabs [data-panel]').forEach(b => b.classList.toggle('active', b.dataset.panel === name));
  $('#panel-title').textContent = { bookmarks: 'Bookmarks', history: 'History', downloads: 'Downloads', notes: 'Notes', tabs: 'All tabs' }[name];
  $('#panel-search').hidden = name === 'notes';
  $('#panel-search').value = '';
  renderPanel();
  if (name !== 'notes') $('#panel-search').focus();
}
$$('.sidebar-tabs [data-panel]').forEach(b => (b.onclick = () => openPanel(b.dataset.panel)));
$('#sidebar-close').onclick = closeSidebar;
$('#panel-search').addEventListener('input', debounce(() => renderPanel(), 120));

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
    body.replaceChildren(...(list.length ? list.map(b => itemRow({
      fav: b.favicon || faviconFor(b.url), title: b.title, sub: b.url, onopen: () => navigate(b.url), onaux: () => createTab(b.url, { background: true }),
      onremove: async () => { bookmarks = await nova.removeBookmark(b.url); }
    })) : [h('div', { class: 'empty' }, 'No bookmarks yet.')]));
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
function popupMenu(items, x, y, align = 'right') {
  const m = $('#popup-menu');
  m.replaceChildren(...items.map(it => {
    if (it === 'sep') return h('div', { class: 'menu-sep' });
    if (it.el) return it.el;
    const row = h('div', { class: 'menu-item', style: it.disabled ? { opacity: .45, pointerEvents: 'none' } : null }, h('span', {}, it.label), it.kb ? h('span', { class: 'kb' }, it.kb) : null);
    row.onclick = () => { hidePopup(); it.fn && it.fn(); };
    return row;
  }));
  m.hidden = false;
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
  ['Toggle sidebar', 'Ctrl+B', toggleSidebar], ['Toggle bookmarks bar', 'Ctrl+Shift+B', () => setSetting('showBookmarksBar', settings.showBookmarksBar === false)],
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
  ['Open file', 'Ctrl+O', openFile], ['Full screen', 'F11', () => nova.windowAction('fullscreen')]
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
function askText(title, value = '') {
  return new Promise((resolve) => {
    const input = h('input', { type: 'text', value, style: { width: '100%', height: '36px', padding: '0 10px', borderRadius: '8px', border: '1px solid var(--border)', background: 'var(--bg)', outline: 'none' } });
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

    section('About'),
    h('div', { class: 'about' },
      h('div', {}, h('b', {}, 'Nova Browser ' + info.version)),
      h('div', {}, `Chromium ${info.chrome} · Electron ${info.electron} · V8 ${info.v8} · Node ${info.node} · ${info.platform}`),
      h('div', {}, 'Profile: ' + info.userData))
  ].filter(Boolean));
}

// ============================================================ Toasts, misc
function toast(msg, actions = [], ms = 4500) {
  const el = h('div', { class: 'toast' }, h('span', {}, msg), ...actions.map(a => h('button', { class: 'link-btn', onclick: () => { el.remove(); a.fn(); } }, a.label)));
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
$$('#window-controls [data-win]').forEach(b => (b.onclick = () => nova.windowAction(b.dataset.win)));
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
