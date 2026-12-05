'use strict';
/**
 * Password manager. Passwords are encrypted with the operating system's
 * secure storage (Windows DPAPI, macOS Keychain, Linux Secret Service/kwallet)
 * through Electron's safeStorage before they are written to disk.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { safeStorage } = require('electron');

let file = null;
let entries = [];

function init(dir) {
  file = path.join(dir, 'passwords.json');
  try { entries = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { entries = []; }
}
function save() {
  fs.writeFileSync(file + '.tmp', JSON.stringify(entries));
  fs.renameSync(file + '.tmp', file);
}

const canEncrypt = () => { try { return safeStorage.isEncryptionAvailable(); } catch { return false; } };
function enc(text) {
  if (canEncrypt()) return { v: 1, d: safeStorage.encryptString(text).toString('base64') };
  return { v: 0, d: Buffer.from(text, 'utf8').toString('base64') };
}
function dec(obj) {
  try {
    if (obj.v === 1) return safeStorage.decryptString(Buffer.from(obj.d, 'base64'));
    return Buffer.from(obj.d, 'base64').toString('utf8');
  } catch { return ''; }
}

/** "accounts.google.com" -> "google.com"-ish key used for matching (handles subdomains). */
function siteKey(urlOrHost) {
  let host = urlOrHost;
  try { host = new URL(urlOrHost).hostname; } catch {}
  host = String(host || '').toLowerCase().replace(/^www\./, '');
  const parts = host.split('.');
  if (parts.length <= 2 || /^\d+$/.test(parts[parts.length - 1])) return host;
  const sld = parts[parts.length - 2];
  // co.uk, com.au, etc.
  if (sld.length <= 3 && ['co', 'com', 'net', 'org', 'gov', 'ac', 'edu', 'ne', 'or'].includes(sld)) return parts.slice(-3).join('.');
  return parts.slice(-2).join('.');
}
const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return u; } };

function list() {
  return entries.map(e => ({ id: e.id, url: e.url, host: hostOf(e.url), username: e.username, created: e.created, used: e.used }))
    .sort((a, b) => a.host.localeCompare(b.host));
}

/** Credentials for a page, most relevant first (exact host before same site). */
function forUrl(url) {
  const key = siteKey(url); const host = hostOf(url);
  return entries.filter(e => siteKey(e.url) === key)
    .sort((a, b) => (hostOf(b.url) === host) - (hostOf(a.url) === host) || (b.used || 0) - (a.used || 0))
    .map(e => ({ id: e.id, username: e.username, password: dec(e.password) }));
}

function find(url, username) { const key = siteKey(url); return entries.find(e => siteKey(e.url) === key && e.username === username); }

/** Returns 'new' | 'update' | 'same' for a captured login. */
function classify(url, username, password) {
  const e = find(url, username);
  if (!e) return 'new';
  return dec(e.password) === password ? 'same' : 'update';
}

function upsert({ url, username, password }) {
  let origin = url; try { origin = new URL(url).origin; } catch {}
  const e = find(url, username);
  if (e) { e.password = enc(password); e.url = origin; e.updated = Date.now(); }
  else entries.push({ id: crypto.randomUUID(), url: origin, username: username || '', password: enc(password), created: Date.now() });
  save();
}
function markUsed(id) { const e = entries.find(x => x.id === id); if (e) { e.used = Date.now(); save(); } }
function remove(id) { entries = entries.filter(e => e.id !== id); save(); }
function reveal(id) { const e = entries.find(x => x.id === id); return e ? dec(e.password) : null; }

// --- CSV (Chrome / Edge / Brave / Firefox / Bitwarden / 1Password exports) ------------
function parseCsv(text) {
  const rows = []; let row = []; let cur = ''; let q = false;
  text = text.replace(/^﻿/, '');
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; }
      else cur += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(cur); cur = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cur); cur = ''; if (row.some(x => x !== '')) rows.push(row); row = [];
    } else cur += c;
  }
  row.push(cur); if (row.some(x => x !== '')) rows.push(row);
  return rows;
}

function importCsv(text) {
  const rows = parseCsv(text);
  if (rows.length < 2) return { added: 0, updated: 0, skipped: 0 };
  const head = rows[0].map(h => h.trim().toLowerCase());
  const col = (...names) => head.findIndex(h => names.includes(h));
  const iu = col('url', 'login_uri', 'website', 'origin_url', 'login url');
  const in_ = col('username', 'login_username', 'user', 'login name', 'email');
  const ip = col('password', 'login_password');
  if (iu < 0 || ip < 0) throw new Error('This CSV doesn’t look like a password export (needs url and password columns).');
  let added = 0, updated = 0, skipped = 0;
  for (const r of rows.slice(1)) {
    let url = (r[iu] || '').trim(); const password = r[ip] || ''; const username = in_ >= 0 ? (r[in_] || '') : '';
    if (!url || !password) { skipped++; continue; }
    if (!/^[a-z][a-z0-9+.-]*:/i.test(url)) url = 'https://' + url;
    if (!/^https?:/i.test(url)) { skipped++; continue; } // android:// app entries
    const kind = classify(url, username, password);
    if (kind === 'same') { skipped++; continue; }
    upsert({ url, username, password });
    kind === 'new' ? added++ : updated++;
  }
  return { added, updated, skipped };
}

function exportCsv() {
  const q = (s) => '"' + String(s ?? '').replace(/"/g, '""') + '"';
  return 'name,url,username,password\n' + entries.map(e => [hostOf(e.url), e.url, e.username, dec(e.password)].map(q).join(',')).join('\n') + '\n';
}

module.exports = { init, list, forUrl, classify, upsert, markUsed, remove, reveal, importCsv, exportCsv, canEncrypt, siteKey };
