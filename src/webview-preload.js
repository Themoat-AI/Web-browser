'use strict';
/**
 * Runs (isolated from the page's own scripts) in every tab:
 *  - mouse back/forward buttons
 *  - password autofill dropdown + "save password?" capture
 */
const { ipcRenderer } = require('electron');

// ---------------------------------------------------------------- mouse buttons
window.addEventListener('mouseup', (e) => {
  if (e.button === 3) { e.preventDefault(); history.back(); }
  if (e.button === 4) { e.preventDefault(); history.forward(); }
}, true);

// ---------------------------------------------------------------- shortcuts
// Browser shortcuts like Ctrl+F reach the browser only if the page didn't use the key.
window.addEventListener('keydown', (e) => {
  if (!(e.ctrlKey || e.metaKey || e.altKey || /^F\d+$/.test(e.key))) return;
  if (['Control', 'Meta', 'Alt', 'Shift'].includes(e.key)) return;
  const input = { key: e.key, code: e.code, control: e.ctrlKey, meta: e.metaKey, shift: e.shiftKey, alt: e.altKey };
  setTimeout(() => { if (!e.defaultPrevented) ipcRenderer.send('nova:key', input); }, 0);
});

// ---------------------------------------------------------------- passwords
if (/^https?:$/.test(location.protocol)) {
  let creds = null;
  const getCreds = async () => {
    if (creds === null) creds = await ipcRenderer.invoke('pw:get', location.href).catch(() => []);
    return creds;
  };

  const visible = (el) => {
    if (!el || el.disabled || el.readOnly) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return false;
    const cs = getComputedStyle(el);
    return cs.visibility !== 'hidden' && cs.display !== 'none' && cs.opacity !== '0';
  };
  const isUserField = (i) => i.tagName === 'INPUT' && /^(text|email|tel|)$/i.test(i.type) &&
    (/user|email|login|account|identifier|phone|name/i.test([i.name, i.id, i.autocomplete, i.placeholder, i.getAttribute('aria-label')].join(' ')) || i.type === 'email');
  const pwFields = () => [...document.querySelectorAll('input[type=password]')].filter(visible);

  function userFieldFor(pw) {
    const scope = (pw && pw.form) || document;
    const inputs = [...scope.querySelectorAll('input')].filter(i => /^(text|email|tel|)$/i.test(i.type) && visible(i));
    if (pw) {
      let best = null;
      for (const i of inputs) if (i.compareDocumentPosition(pw) & Node.DOCUMENT_POSITION_FOLLOWING) best = i;
      if (best) return best;
    }
    return inputs.find(isUserField) || null;
  }

  function setValue(el, v) {
    if (!el) return;
    el.focus();
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(el, v);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function fill(c, anchor) {
    const pw = (anchor && anchor.type === 'password') ? anchor : (pwFields()[0] || null);
    const user = anchor && anchor.type !== 'password' ? anchor : userFieldFor(pw);
    if (user && c.username) setValue(user, c.username);
    if (pw) setValue(pw, c.password);
    ipcRenderer.send('pw:used', c.id);
    hideDrop();
  }

  // ----- dropdown (shadow DOM so the page's CSS can't break it)
  let host = null, shadow = null, dropFor = null;
  function hideDrop() { if (host) host.style.display = 'none'; dropFor = null; }
  async function showDrop(input) {
    const list = await getCreds();
    if (!list.length || !visible(input)) return;
    if (!host) {
      host = document.createElement('nova-autofill');
      host.style.cssText = 'all:initial;position:fixed;z-index:2147483647;display:none';
      shadow = host.attachShadow({ mode: 'closed' });
      document.documentElement.appendChild(host);
    }
    const r = input.getBoundingClientRect();
    host.style.left = Math.max(4, r.left) + 'px';
    host.style.top = (r.bottom + 4) + 'px';
    host.style.display = 'block';
    dropFor = input;
    const dark = matchMedia('(prefers-color-scheme: dark)').matches;
    shadow.innerHTML = `<style>
      .box{font:13px system-ui,-apple-system,"Segoe UI",sans-serif;min-width:${Math.max(240, r.width)}px;max-width:420px;background:${dark ? '#20232b' : '#fff'};color:${dark ? '#e9ebf0' : '#1b1d22'};
        border:1px solid ${dark ? '#343947' : '#d8dbe3'};border-radius:10px;box-shadow:0 10px 30px rgba(0,0,0,.25);padding:5px;overflow:hidden}
      .h{font-size:11px;opacity:.6;padding:4px 9px 5px;display:flex;gap:6px;align-items:center}
      .i{display:flex;flex-direction:column;padding:7px 9px;border-radius:7px;cursor:pointer}
      .i:hover{background:${dark ? '#2d3240' : '#eef0f6'}} .u{font-weight:600} .p{opacity:.55;font-size:12px;letter-spacing:2px}
    </style><div class="box"><div class="h">🔑 Nova passwords</div></div>`;
    const box = shadow.querySelector('.box');
    for (const c of list.slice(0, 8)) {
      const it = document.createElement('div'); it.className = 'i';
      const u = document.createElement('span'); u.className = 'u'; u.textContent = c.username || '(no username)';
      const p = document.createElement('span'); p.className = 'p'; p.textContent = '••••••••';
      it.append(u, p);
      it.addEventListener('mousedown', (e) => { e.preventDefault(); e.stopPropagation(); fill(c, input); });
      box.append(it);
    }
  }

  document.addEventListener('focusin', (e) => {
    const t = e.target;
    if (t && t.tagName === 'INPUT' && (t.type === 'password' || (isUserField(t) && (pwFields().length || /username|email/.test(t.autocomplete || ''))))) showDrop(t);
    else if (!host || !host.contains(t)) hideDrop();
  }, true);
  document.addEventListener('mousedown', (e) => { if (dropFor && e.target !== dropFor) hideDrop(); }, true);
  window.addEventListener('scroll', () => { if (dropFor) showDrop(dropFor); }, true);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') hideDrop(); }, true);

  // Auto-fill once when the page has exactly one saved login and empty fields.
  let autoDone = false;
  async function autoFill() {
    if (autoDone) return;
    const pws = pwFields(); if (!pws.length) return;
    const list = await getCreds(); if (list.length !== 1) return;
    const pw = pws[0]; const user = userFieldFor(pw);
    if (pw.value || (user && user.value && user.value !== list[0].username)) return;
    autoDone = true;
    if (user && list[0].username && !user.value) setValue(user, list[0].username);
    setValue(pw, list[0].password);
    pw.blur();
  }

  // ----- capture logins to offer saving
  const KEY = '__nova_last_user';
  document.addEventListener('input', (e) => {
    const t = e.target;
    if (t && t.tagName === 'INPUT' && t.type !== 'password' && isUserField(t) && t.value) {
      try { sessionStorage.setItem(KEY, t.value); } catch {}
    }
  }, true);

  let lastSent = '';
  function capture() {
    const pw = pwFields().find(p => p.value) || [...document.querySelectorAll('input[type=password]')].find(p => p.value);
    if (!pw) return;
    // Sign-up / change-password forms have several password boxes: use the last (new) one.
    const all = [...((pw.form || document).querySelectorAll('input[type=password]'))].filter(p => p.value);
    const password = all.length > 1 ? all[all.length - 1].value : pw.value;
    const userEl = userFieldFor(pw);
    let username = userEl && userEl.value ? userEl.value : '';
    if (!username) { try { username = sessionStorage.getItem(KEY) || ''; } catch {} }
    const sig = username + '\u0000' + password;
    if (sig === lastSent || password.length < 2) return;
    lastSent = sig;
    ipcRenderer.send('pw:captured', { url: location.href, username, password });
  }
  document.addEventListener('submit', (e) => { hideDrop(); capture(e); }, true);
  document.addEventListener('input', (e) => { if (dropFor && e.target === dropFor && e.isTrusted) hideDrop(); }, true);
  document.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target && e.target.type === 'password') capture(); }, true);
  document.addEventListener('click', (e) => {
    const b = e.target && e.target.closest && e.target.closest('button, input[type=submit], input[type=button], [role=button]');
    if (b && pwFields().some(p => p.value)) capture();
  }, true);
  window.addEventListener('pagehide', capture);

  const start = () => {
    autoFill();
    let t = 0;
    new MutationObserver(() => { clearTimeout(t); t = setTimeout(autoFill, 300); })
      .observe(document.documentElement, { childList: true, subtree: true });
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
}
