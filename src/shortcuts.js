'use strict';
/**
 * Keyboard shortcuts. Like Chrome, "reserved" shortcuts (new/close tab, switch tab…)
 * always go to the browser; all others go to the web page first and only reach the
 * browser if the page doesn't use them (so Ctrl+F in Google Docs, Ctrl+K in Slack… work).
 */
const isMacOS = process.platform === 'darwin';

const SHORTCUTS = [
  { keys: ['CmdOrCtrl+T'], cmd: 'new-tab', reserved: true },
  { keys: ['CmdOrCtrl+N'], cmd: 'new-window', reserved: true },
  { keys: ['CmdOrCtrl+Shift+N'], cmd: 'new-private', reserved: true },
  { keys: ['CmdOrCtrl+Shift+T'], cmd: 'reopen-tab', reserved: true },
  { keys: ['CmdOrCtrl+W', 'CmdOrCtrl+F4'], cmd: 'close-tab', reserved: true },
  { keys: ['CmdOrCtrl+Shift+W'], cmd: 'close-window', reserved: true },
  { keys: ['Ctrl+Tab', 'CmdOrCtrl+PageDown', ...(isMacOS ? ['Cmd+Alt+Right', 'Cmd+Shift+]'] : [])], cmd: 'next-tab', reserved: true },
  { keys: ['Ctrl+Shift+Tab', 'CmdOrCtrl+PageUp', ...(isMacOS ? ['Cmd+Alt+Left', 'Cmd+Shift+['] : [])], cmd: 'prev-tab', reserved: true },
  ...[1, 2, 3, 4, 5, 6, 7, 8].map(n => ({ keys: [`CmdOrCtrl+${n}`], cmd: 'goto-tab', arg: n - 1, reserved: true })),
  { keys: ['CmdOrCtrl+9'], cmd: 'goto-tab', arg: -1, reserved: true },
  { keys: ['CmdOrCtrl+L', 'Alt+D', 'F6'], cmd: 'focus-address', reserved: true },
  { keys: [isMacOS ? 'Ctrl+Cmd+F' : 'F11'], cmd: 'fullscreen', reserved: true },

  { keys: ['CmdOrCtrl+O'], cmd: 'open-file' },
  { keys: ['CmdOrCtrl+S'], cmd: 'save-page' },
  { keys: ['CmdOrCtrl+P'], cmd: 'print' },
  { keys: ['CmdOrCtrl+F'], cmd: 'find' },
  { keys: ['F3', 'CmdOrCtrl+G'], cmd: 'find-next' },
  { keys: ['Shift+F3', 'CmdOrCtrl+Shift+G'], cmd: 'find-prev' },
  { keys: ['CmdOrCtrl+K', 'CmdOrCtrl+E'], cmd: 'palette' },
  { keys: ['CmdOrCtrl+Shift+A'], cmd: 'palette', arg: '>' },
  { keys: ['CmdOrCtrl+R', 'F5'], cmd: 'reload' },
  { keys: ['CmdOrCtrl+Shift+R', 'Shift+F5', 'CmdOrCtrl+F5'], cmd: 'hard-reload' },
  { keys: ['CmdOrCtrl+=', 'CmdOrCtrl+Plus'], cmd: 'zoom-in' },
  { keys: ['CmdOrCtrl+-'], cmd: 'zoom-out' },
  { keys: ['CmdOrCtrl+0'], cmd: 'zoom-reset' },
  { keys: ['CmdOrCtrl+Shift+E'], cmd: 'reader' },
  { keys: ['CmdOrCtrl+Shift+S'], cmd: 'split' },
  { keys: ['CmdOrCtrl+Shift+Y'], cmd: 'sidebar' },
  { keys: ['CmdOrCtrl+Shift+B'], cmd: 'bookmarks-bar' },
  { keys: ['CmdOrCtrl+Shift+F'], cmd: 'focus-mode' },
  { keys: ['F12', isMacOS ? 'Cmd+Alt+I' : 'CmdOrCtrl+Shift+I'], cmd: 'devtools' },
  { keys: [isMacOS ? 'Cmd+Alt+U' : 'CmdOrCtrl+U'], cmd: 'view-source' },
  { keys: [isMacOS ? 'Cmd+[' : 'Alt+Left'], cmd: 'back' },
  { keys: [isMacOS ? 'Cmd+]' : 'Alt+Right'], cmd: 'forward' },
  { keys: [isMacOS ? 'Cmd+Shift+H' : 'Alt+Home'], cmd: 'home' },
  { keys: [isMacOS ? 'Cmd+Y' : 'CmdOrCtrl+H'], cmd: 'panel', arg: 'history' },
  { keys: [isMacOS ? 'Cmd+Alt+B' : 'CmdOrCtrl+Shift+O'], cmd: 'panel', arg: 'bookmarks' },
  { keys: [isMacOS ? 'Cmd+Shift+J' : 'CmdOrCtrl+J'], cmd: 'panel', arg: 'downloads' },
  { keys: ['CmdOrCtrl+Shift+K'], cmd: 'panel', arg: 'notes' },
  { keys: ['CmdOrCtrl+Shift+Delete', 'CmdOrCtrl+Shift+Backspace'], cmd: 'clear-data' },
  { keys: ['CmdOrCtrl+D'], cmd: 'bookmark' },
  { keys: ['CmdOrCtrl+Shift+X'], cmd: 'screenshot' },
  { keys: ['CmdOrCtrl+Shift+P'], cmd: 'pip' },
  { keys: ['CmdOrCtrl+M'], cmd: 'mute' },
  { keys: ['CmdOrCtrl+Shift+D'], cmd: 'duplicate' },
  { keys: ['CmdOrCtrl+Shift+L'], cmd: 'pin' },
  { keys: ['CmdOrCtrl+,'], cmd: 'settings' }
];

function parse(acc, isMac) {
  const parts = acc.split('+');
  let key = parts.pop();
  if (key === '' && acc.endsWith('+')) key = '+';
  const m = { ctrl: false, meta: false, shift: false, alt: false };
  for (const p of parts) {
    if (p === 'CmdOrCtrl') m[isMac ? 'meta' : 'ctrl'] = true;
    else if (p === 'Ctrl' || p === 'Control') m.ctrl = true;
    else if (p === 'Cmd' || p === 'Command') m.meta = true;
    else if (p === 'Shift') m.shift = true;
    else if (p === 'Alt' || p === 'Option') m.alt = true;
  }
  return { key, m };
}

const NAMED = { Left: 'arrowleft', Right: 'arrowright', Up: 'arrowup', Down: 'arrowdown', Tab: 'tab', PageUp: 'pageup', PageDown: 'pagedown',
  Home: 'home', End: 'end', Delete: 'delete', Backspace: 'backspace', Escape: 'escape', Enter: 'enter' };
const CODES = { '[': 'BracketLeft', ']': 'BracketRight', ',': 'Comma', '.': 'Period', '/': 'Slash' };

function keyMatches(token, input) {
  const k = String(input.key || '').toLowerCase();
  const code = input.code || '';
  if (token === 'Plus') return k === '+' || code === 'NumpadAdd';
  if (token === '=') return k === '=' || code === 'Equal';
  if (token === '-') return k === '-' || k === '_' || code === 'Minus' || code === 'NumpadSubtract';
  if (/^\d$/.test(token)) return code === 'Digit' + token || code === 'Numpad' + token;
  if (NAMED[token]) return k === NAMED[token];
  if (CODES[token]) return code === CODES[token] || k === token;
  if (/^F\d{1,2}$/.test(token)) return k === token.toLowerCase();
  if (/^[A-Z]$/.test(token)) {
    if (k === token.toLowerCase()) return true;
    // non-Latin keyboard layouts: fall back to the physical key
    return !/^[a-z]$/.test(k) && code === 'Key' + token;
  }
  return k === token.toLowerCase();
}

const compiled = { mac: null, other: null };
function table(isMac) {
  const slot = isMac ? 'mac' : 'other';
  if (!compiled[slot]) compiled[slot] = SHORTCUTS.flatMap(s => s.keys.map(acc => ({ ...parse(acc, isMac), s })));
  return compiled[slot];
}

/** input: { key, code, control, meta, shift, alt } → shortcut or null */
function matchShortcut(input, isMac = isMacOS) {
  if (input.isAutoRepeat && !/^(F3|=|-)$/.test(input.key)) { /* allow repeats only for find/zoom */ }
  for (const { key, m, s } of table(isMac)) {
    const shiftFlexible = key === 'Plus' || key === '=';
    if (!!input.control !== m.ctrl || !!input.meta !== m.meta || !!input.alt !== m.alt) continue;
    if (!shiftFlexible && !!input.shift !== m.shift) continue;
    if (keyMatches(key, input)) return s;
  }
  return null;
}

module.exports = { SHORTCUTS, matchShortcut };
