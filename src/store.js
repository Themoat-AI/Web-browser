'use strict';
/** Tiny JSON-file persistence layer with debounced writes. */
const fs = require('fs');
const path = require('path');

const DEFAULT_SETTINGS = {
  searchEngine: 'google',
  customSearchUrl: '',
  homepage: 'nova://newtab',
  theme: 'dark',
  accent: '#7c5cff',
  restoreSession: true,
  showBookmarksBar: true,
  shield: false,            // ad/tracker blocking is OFF: nothing is blocked unless you turn it on
  httpsUpgrade: false,
  doNotTrack: false,
  secureDns: 'automatic',   // off | automatic | secure
  dohServer: 'https://cloudflare-dns.com/dns-query',
  proxyRules: '',
  userAgent: 'default',
  customUserAgent: '',
  permissions: 'allow',     // allow | ask | deny
  askWhereToSave: false,
  downloadDir: '',
  verticalTabs: false,
  newTabWallpaper: true,
  smoothScrolling: true,
  memorySaver: true,
  sleepMinutes: 30,
  closeWindowWithLastTab: false,
  passwordManager: true,
  neverSavePasswords: [],
  disabledExtensions: [],
  firstRunDone: false,
  windowState: null
};

let dir = null;
const data = {};
const timers = {};
const FILES = ['settings', 'bookmarks', 'history', 'session', 'notes', 'downloads'];

function file(name) { return path.join(dir, name + '.json'); }

function load(name, fallback) {
  try { return JSON.parse(fs.readFileSync(file(name), 'utf8')); } catch { return fallback; }
}

function save(name, immediate) {
  clearTimeout(timers[name]);
  const write = () => {
    try { fs.writeFileSync(file(name) + '.tmp', JSON.stringify(data[name])); fs.renameSync(file(name) + '.tmp', file(name)); }
    catch (e) { console.warn('store write failed', name, e.message); }
  };
  if (immediate) write(); else timers[name] = setTimeout(write, 400);
}

function init(userData) {
  dir = path.join(userData, 'nova-data');
  fs.mkdirSync(dir, { recursive: true });
  data.settings = { ...DEFAULT_SETTINGS, ...load('settings', {}) };
  data.bookmarks = load('bookmarks', [
    { url: 'https://www.google.com/', title: 'Google', folder: '' },
    { url: 'https://www.youtube.com/', title: 'YouTube', folder: '' },
    { url: 'https://www.wikipedia.org/', title: 'Wikipedia', folder: '' },
    { url: 'https://github.com/', title: 'GitHub', folder: '' },
    { url: 'https://www.reddit.com/', title: 'Reddit', folder: '' }
  ]);
  data.history = load('history', []);
  data.session = load('session', null);
  data.notes = load('notes', '');
  data.downloads = load('downloads', []);
}

function flush() { if (dir) for (const f of FILES) if (data[f] !== undefined) save(f, true); }

// settings
const getSettings = () => data.settings;
function setSettings(patch) { Object.assign(data.settings, patch); save('settings'); return data.settings; }

// bookmarks
const getBookmarks = () => data.bookmarks;
function addBookmark(b) {
  if (!data.bookmarks.some(x => x.url === b.url)) data.bookmarks.push({ folder: '', ...b, added: Date.now() });
  save('bookmarks'); return data.bookmarks;
}
function removeBookmark(url) { data.bookmarks = data.bookmarks.filter(b => b.url !== url); save('bookmarks'); return data.bookmarks; }
function updateBookmark(url, patch) {
  const b = data.bookmarks.find(x => x.url === url); if (b) Object.assign(b, patch);
  save('bookmarks'); return data.bookmarks;
}

/** Merge imported bookmarks (keeps folders). Drops Nova's starter bookmarks the first time. */
function importBookmarks(list) {
  if (!data.settings.importedFrom) data.bookmarks = data.bookmarks.filter(b => b.added);
  const have = new Set(data.bookmarks.map(b => b.url));
  let n = 0;
  for (const b of list) {
    if (have.has(b.url)) continue;
    have.add(b.url); n++;
    data.bookmarks.push({ url: b.url, title: b.title, folder: b.folder || '', added: b.added || Date.now() });
  }
  save('bookmarks');
  return n;
}

// history — one entry per URL, tracking visit count + last visit
function addHistory({ url, title, favicon }) {
  if (!url || /^(about|nova|file:.*newtab\.html|data|chrome|devtools)/.test(url)) return;
  const idx = data.history.findIndex(h => h.url === url);
  let entry;
  if (idx >= 0) { entry = data.history.splice(idx, 1)[0]; entry.visits++; entry.time = Date.now(); if (title) entry.title = title; if (favicon) entry.favicon = favicon; }
  else entry = { url, title: title || url, favicon: favicon || '', visits: 1, time: Date.now() };
  data.history.unshift(entry);
  if (data.history.length > 50000) data.history.length = 50000;
  save('history');
}
function importHistory(list) {
  const byUrl = new Map(data.history.map(h => [h.url, h]));
  let n = 0;
  for (const h of list) {
    const cur = byUrl.get(h.url);
    if (cur) { cur.visits += h.visits; if (h.time > cur.time) cur.time = h.time; if (!cur.title && h.title) cur.title = h.title; }
    else { byUrl.set(h.url, { ...h }); n++; }
  }
  data.history = [...byUrl.values()].sort((a, b) => b.time - a.time).slice(0, 50000);
  save('history');
  return n;
}
function getHistory(q, limit = 300) {
  let list = data.history;
  if (q) { const t = q.toLowerCase(); list = list.filter(h => h.url.toLowerCase().includes(t) || (h.title || '').toLowerCase().includes(t)); }
  return list.slice(0, limit);
}
function removeHistory(url) { data.history = data.history.filter(h => h.url !== url); save('history'); }
function clearHistory() { data.history = []; save('history'); }
function topSites(n = 8) {
  const byHost = new Map();
  for (const h of data.history) {
    let host; try { host = new URL(h.url).hostname; } catch { continue; }
    const cur = byHost.get(host);
    const score = h.visits * (1 + 1 / (1 + (Date.now() - h.time) / 864e5));
    if (!cur) byHost.set(host, { url: new URL(h.url).origin + '/', title: h.title, score });
    else cur.score += score;
  }
  return [...byHost.values()].sort((a, b) => b.score - a.score).slice(0, n);
}

// session, notes, downloads
const getSession = () => data.session;
function setSession(s) { data.session = s; save('session'); }
const getNotes = () => data.notes;
function setNotes(t) { data.notes = t; save('notes'); }
const getDownloads = () => data.downloads;
function addDownload(info) {
  data.downloads = data.downloads.filter(d => d.savePath !== info.savePath);
  data.downloads.unshift({ ...info }); data.downloads.length = Math.min(data.downloads.length, 500); save('downloads');
}
function clearDownloads() { data.downloads = []; save('downloads'); }

module.exports = {
  init, flush, getSettings, setSettings, getBookmarks, addBookmark, removeBookmark, updateBookmark,
  addHistory, importHistory, importBookmarks, getHistory, removeHistory, clearHistory, topSites, getSession, setSession,
  getNotes, setNotes, getDownloads, addDownload, clearDownloads, DEFAULT_SETTINGS
};
