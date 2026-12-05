'use strict';
/**
 * Import data from Chrome and other Chromium browsers (Edge, Brave, Vivaldi,
 * Opera, Arc, Chromium): bookmarks (with folders), history and extensions.
 * Passwords are imported from the CSV file Chrome exports (see passwords.js):
 * Chrome encrypts saved passwords and cookies so only Chrome itself can read them.
 */
const fs = require('fs');
const path = require('path');
const os = require('os');

const home = os.homedir();
const LOCAL = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
const ROAMING = process.env.APPDATA || path.join(home, 'AppData', 'Roaming');
const MAC = path.join(home, 'Library', 'Application Support');
const XDG = process.env.XDG_CONFIG_HOME || path.join(home, '.config');

function candidateRoots() {
  if (process.platform === 'win32') return [
    ['Google Chrome', path.join(LOCAL, 'Google', 'Chrome', 'User Data')],
    ['Chrome Beta', path.join(LOCAL, 'Google', 'Chrome Beta', 'User Data')],
    ['Microsoft Edge', path.join(LOCAL, 'Microsoft', 'Edge', 'User Data')],
    ['Brave', path.join(LOCAL, 'BraveSoftware', 'Brave-Browser', 'User Data')],
    ['Vivaldi', path.join(LOCAL, 'Vivaldi', 'User Data')],
    ['Chromium', path.join(LOCAL, 'Chromium', 'User Data')],
    ['Opera', path.join(ROAMING, 'Opera Software', 'Opera Stable'), true],
    ['Opera GX', path.join(ROAMING, 'Opera Software', 'Opera GX Stable'), true]
  ];
  if (process.platform === 'darwin') return [
    ['Google Chrome', path.join(MAC, 'Google', 'Chrome')],
    ['Chrome Beta', path.join(MAC, 'Google', 'Chrome Beta')],
    ['Microsoft Edge', path.join(MAC, 'Microsoft Edge')],
    ['Brave', path.join(MAC, 'BraveSoftware', 'Brave-Browser')],
    ['Arc', path.join(MAC, 'Arc', 'User Data')],
    ['Vivaldi', path.join(MAC, 'Vivaldi')],
    ['Chromium', path.join(MAC, 'Chromium')],
    ['Opera', path.join(MAC, 'com.operasoftware.Opera'), true]
  ];
  return [
    ['Google Chrome', path.join(XDG, 'google-chrome')],
    ['Chrome Beta', path.join(XDG, 'google-chrome-beta')],
    ['Chromium', path.join(XDG, 'chromium')],
    ['Microsoft Edge', path.join(XDG, 'microsoft-edge')],
    ['Brave', path.join(XDG, 'BraveSoftware', 'Brave-Browser')],
    ['Vivaldi', path.join(XDG, 'vivaldi')],
    ['Opera', path.join(XDG, 'opera'), true],
    // Snap / Flatpak installs
    ['Chromium (Snap)', path.join(home, 'snap', 'chromium', 'common', 'chromium')],
    ['Google Chrome (Flatpak)', path.join(home, '.var', 'app', 'com.google.Chrome', 'config', 'google-chrome')],
    ['Brave (Flatpak)', path.join(home, '.var', 'app', 'com.brave.Browser', 'config', 'BraveSoftware', 'Brave-Browser')]
  ];
}

function readJson(p) { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; } }

/** All browser profiles found on this computer. */
function detect() {
  const out = [];
  for (const [browser, root, single] of candidateRoots()) {
    if (!fs.existsSync(root)) continue;
    if (single) {
      if (fs.existsSync(path.join(root, 'Bookmarks')) || fs.existsSync(path.join(root, 'History'))) {
        out.push({ id: `${browser}|${root}`, browser, profile: 'Default', name: browser, dir: root });
      }
      continue;
    }
    const state = readJson(path.join(root, 'Local State'));
    const cache = (state && state.profile && state.profile.info_cache) || {};
    const dirs = new Set(Object.keys(cache));
    try { for (const d of fs.readdirSync(root)) if (d === 'Default' || /^Profile \d+$/.test(d)) dirs.add(d); } catch {}
    for (const d of dirs) {
      const dir = path.join(root, d);
      if (!fs.existsSync(path.join(dir, 'Preferences')) && !fs.existsSync(path.join(dir, 'Bookmarks')) && !fs.existsSync(path.join(dir, 'History'))) continue;
      const info = cache[d] || {};
      const label = info.name || d;
      const who = info.user_name ? ` (${info.user_name})` : '';
      out.push({ id: `${browser}|${dir}`, browser, profile: d, name: `${browser} — ${label}${who}`, dir });
    }
  }
  // Chrome first, Default profile first
  return out.sort((a, b) => (a.browser === 'Google Chrome' ? -1 : 0) - (b.browser === 'Google Chrome' ? -1 : 0) || (a.profile === 'Default' ? -1 : 1));
}

// Chrome timestamps are microseconds since 1601-01-01.
const chromeTimeToMs = (t) => {
  const str = String(t || '').trim();
  if (!/^\d{4,}$/.test(str)) return Date.now();
  const ms = Number(str.slice(0, -3)) - 11644473600000; // drop microseconds without precision loss
  return ms > 0 ? ms : Date.now();
};

function readBookmarks(dir) {
  const data = readJson(path.join(dir, 'Bookmarks'));
  if (!data || !data.roots) return [];
  const out = [];
  const walk = (node, folder) => {
    if (!node) return;
    if (node.type === 'url') {
      if (/^(https?|file|ftp):/i.test(node.url)) out.push({ url: node.url, title: node.name || node.url, folder, added: chromeTimeToMs(node.date_added) });
      return;
    }
    for (const c of node.children || []) walk(c, c.type === 'folder' ? (folder ? folder + '/' : '') + (c.name || 'Folder') : folder);
  };
  walk(data.roots.bookmark_bar, '');
  if (data.roots.other && (data.roots.other.children || []).length) walk(data.roots.other, 'Other bookmarks');
  if (data.roots.synced && (data.roots.synced.children || []).length) walk(data.roots.synced, 'Mobile bookmarks');
  return out;
}

function openCopiedDb(file) {
  if (!fs.existsSync(file)) return null;
  // Copy first: the browser keeps its database locked while running.
  const tmp = path.join(os.tmpdir(), `nova-import-${process.pid}-${Date.now()}-${path.basename(file)}`);
  try {
    fs.copyFileSync(file, tmp);
    for (const ext of ['-wal', '-journal']) if (fs.existsSync(file + ext)) try { fs.copyFileSync(file + ext, tmp + ext); } catch {}
  } catch (e) {
    const err = new Error('The browser is using its history file. Close it completely and try again.');
    err.code = 'LOCKED'; throw err;
  }
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(tmp, { readOnly: true });
  return { db, cleanup: () => { try { db.close(); } catch {} for (const f of [tmp, tmp + '-wal', tmp + '-journal']) try { fs.unlinkSync(f); } catch {} } };
}

function readHistory(dir, limit = 25000) {
  const h = openCopiedDb(path.join(dir, 'History'));
  if (!h) return [];
  try {
    // Chrome stores microseconds since 1601, which overflows JS numbers: convert to ms in SQL.
    const rows = h.db.prepare('SELECT url, title, visit_count, CAST(last_visit_time / 1000 AS INTEGER) AS t FROM urls WHERE hidden = 0 AND visit_count > 0 ORDER BY last_visit_time DESC LIMIT ?').all(limit);
    return rows.filter(r => /^https?:/i.test(r.url)).map(r => ({ url: r.url, title: r.title || r.url, visits: Number(r.visit_count) || 1, time: Number(r.t) > 0 ? Number(r.t) - 11644473600000 : Date.now(), favicon: '' }));
  } finally { h.cleanup(); }
}

function readSearchAndHome(dir) {
  const prefs = readJson(path.join(dir, 'Preferences')) || {};
  return { homepage: prefs.homepage && !prefs.homepage_is_newtabpage ? prefs.homepage : null };
}

function resolveMsg(extDir, manifest, value) {
  if (!value || !/^__MSG_(.+)__$/.test(value)) return value;
  const key = value.match(/^__MSG_(.+)__$/)[1].toLowerCase();
  for (const loc of [manifest.default_locale, 'en', 'en_US'].filter(Boolean)) {
    const msgs = readJson(path.join(extDir, '_locales', loc, 'messages.json'));
    if (msgs) for (const [k, v] of Object.entries(msgs)) if (k.toLowerCase() === key) return v.message;
  }
  return value;
}

const SKIP_EXT = new Set([
  'nmmhkkegccagdldgiimedpiccmgmieda', // Chrome Web Store Payments
  'ghbmnnjooekpmoecnnnilnnbdlolhkhi', // Google Docs Offline (needs Chrome internals)
  'pkedcjkdefgpdelpbcmbmeomcjbeemfm', // Chrome Media Router
  'mhjfbmdgcfjbbpaeojofohoefgiehjai'  // PDF viewer
]);

function listExtensions(dir) {
  const root = path.join(dir, 'Extensions');
  const out = [];
  let ids = []; try { ids = fs.readdirSync(root); } catch { return out; }
  for (const id of ids) {
    if (SKIP_EXT.has(id)) continue;
    let versions = []; try { versions = fs.readdirSync(path.join(root, id)).filter(v => fs.existsSync(path.join(root, id, v, 'manifest.json'))); } catch {}
    if (!versions.length) continue;
    versions.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    const extDir = path.join(root, id, versions[versions.length - 1]);
    const manifest = readJson(path.join(extDir, 'manifest.json'));
    if (!manifest || manifest.theme) continue;
    out.push({ id, dir: extDir, name: resolveMsg(extDir, manifest, manifest.name) || id, version: manifest.version, mv: manifest.manifest_version });
  }
  return out;
}

/** Copy an extension into Nova's own folder so browser updates/uninstalls don't break it. */
function copyExtension(ext, destRoot) {
  const dest = path.join(destRoot, ext.id);
  fs.rmSync(dest, { recursive: true, force: true });
  fs.cpSync(ext.dir, dest, { recursive: true });
  fs.rmSync(path.join(dest, '_metadata'), { recursive: true, force: true });
  return dest;
}

module.exports = { detect, readBookmarks, readHistory, readSearchAndHome, listExtensions, copyExtension, resolveMsg, readJson };
