'use strict';
/**
 * End-to-end smoke test: launches the real browser, browses a local site,
 * checks the error screen, Chrome import (bookmarks + history + extension),
 * password import/autofill and keyboard shortcuts.
 *
 *   npm test                 (Linux CI: xvfb-run -a npm test)
 */
const { _electron: electron } = require('playwright-core');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const ELECTRON = require('electron');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nova-test-'));
const results = [];
const check = (name, ok, info = '') => {
  results.push({ name, ok, info });
  console.log(`${ok ? '✔' : '✘'} ${name}${info ? '  (' + info + ')' : ''}`);
  // GitHub Actions annotation so failures are visible on the run summary
  if (!ok && process.env.GITHUB_ACTIONS) console.log(`::error title=E2E: ${name.replace(/[:,\n]/g, ' ')}::${String(info || 'failed').replace(/\r?\n/g, ' ').slice(0, 900)}`);
};

// ---------------------------------------------------------------- fixtures
const PAGES = {
  '/': '<title>Home</title><h1>Nova test home</h1><a href="/two">two</a>',
  '/two': '<title>Two</title><h1>Second</h1>',
  '/login': `<title>Login</title><form onsubmit="event.preventDefault();document.title='sent'">
    <input type=email id=u autocomplete=username><input type=password id=p><button>Go</button></form>
    <script>addEventListener('keydown',e=>{if(e.ctrlKey&&e.key==='k'){e.preventDefault();document.title='page-ctrl-k'}})</script>`
};
const server = http.createServer((req, res) => {
  const body = PAGES[req.url.split('?')[0]];
  res.writeHead(body ? 200 : 404, { 'content-type': 'text/html' });
  res.end(body || 'nope');
});

function makeChromeProfile(home, port) {
  const root = process.platform === 'win32' ? path.join(home, 'AppData', 'Local', 'Google', 'Chrome', 'User Data')
    : process.platform === 'darwin' ? path.join(home, 'Library', 'Application Support', 'Google', 'Chrome')
      : path.join(home, '.config', 'google-chrome');
  const dir = path.join(root, 'Default');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(root, 'Local State'), JSON.stringify({ profile: { info_cache: { Default: { name: 'Tester' } } } }));
  fs.writeFileSync(path.join(dir, 'Preferences'), '{}');
  fs.writeFileSync(path.join(dir, 'Bookmarks'), JSON.stringify({ roots: {
    bookmark_bar: { type: 'folder', children: [
      { type: 'url', name: 'Test Home', url: `http://localhost:${port}/`, date_added: '13370000000000000' },
      { type: 'folder', name: 'Folder A', children: [{ type: 'url', name: 'Second', url: `http://localhost:${port}/two`, date_added: '13370000000000000' }] }
    ] },
    other: { type: 'folder', children: [] }, synced: { type: 'folder', children: [] }
  } }));
  // History is SQLite; create it with Electron's bundled Node (has node:sqlite)
  const script = `const {DatabaseSync}=require('node:sqlite');const d=new DatabaseSync(${JSON.stringify(path.join(dir, 'History'))});
    d.exec('CREATE TABLE urls(id INTEGER PRIMARY KEY,url TEXT,title TEXT,visit_count INTEGER,typed_count INTEGER,last_visit_time INTEGER,hidden INTEGER)');
    const t=(Date.now()+11644473600000)*1000;
    d.prepare('INSERT INTO urls(url,title,visit_count,typed_count,last_visit_time,hidden) VALUES(?,?,?,?,?,0)').run('https://imported-history.example.com/','Imported history page',9,1,t);
    d.close();`;
  execFileSync(ELECTRON, ['-e', script], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } });
  const ext = path.join(dir, 'Extensions', 'aaaabbbbccccddddeeeeffffgggghhhh', '1.0_0');
  fs.mkdirSync(ext, { recursive: true });
  fs.writeFileSync(path.join(ext, 'manifest.json'), JSON.stringify({ manifest_version: 3, name: 'Smoke Ext', version: '1.0',
    content_scripts: [{ matches: ['<all_urls>'], js: ['cs.js'], run_at: 'document_end' }] }));
  fs.writeFileSync(path.join(ext, 'cs.js'), 'document.documentElement.dataset.smokeExt = "1";');
}

// ---------------------------------------------------------------- run
(async () => {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const home = path.join(tmp, 'home');
  makeChromeProfile(home, port);
  const csv = path.join(tmp, 'pw.csv');
  fs.writeFileSync(csv, `name,url,username,password\nlocal,http://localhost:${port}/login,tester@example.com,"p,ss""word"\n`);

  const app = await electron.launch({
    // NOVA_EXE=path/to/packaged/binary tests an installed build instead of the source tree
    executablePath: process.env.NOVA_EXE || ELECTRON,
    args: [...(process.env.NOVA_EXE ? [] : [ROOT]), '--no-sandbox', `--user-data-dir=${path.join(tmp, 'profile')}`, '--no-proxy-server'],
    env: { ...process.env, HOME: home, USERPROFILE: home, LOCALAPPDATA: path.join(home, 'AppData', 'Local'), XDG_CONFIG_HOME: '', NOVA_NO_UPDATE: '1' },
    timeout: 60000
  });
  const errors = [];
  let mainLog = '';
  app.process().stderr.on('data', d => { mainLog += d; if (mainLog.length > 20000) mainLog = mainLog.slice(-20000); });
  app.process().stdout.on('data', d => { mainLog += d; });
  try {
    const win = await app.firstWindow();
    win.on('pageerror', e => errors.push(e.message));
    for (let i = 0; i < 100; i++) { if (await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().some(w => w.isVisible()))) break; await win.waitForTimeout(100); }
    await win.waitForTimeout(1200);
    check('Window opens with a tab', (await win.$$('#tabs .tab')).length >= 1);

    const send = (cmd, arg) => app.evaluate(({ BrowserWindow }, a) => BrowserWindow.getAllWindows()[0].webContents.send('command', a), { cmd, arg });
    const guestEval = (match, js) => app.evaluate(({ webContents }, [m, j]) => {
      const w = webContents.getAllWebContents().find(x => x.getType() === 'webview' && x.getURL().includes(m));
      return w ? w.executeJavaScript(j) : null;
    }, [match, js]);
    const key = (match, k) => app.evaluate(({ webContents }, [m, k]) => {
      const w = webContents.getAllWebContents().find(x => x.getType() === 'webview' && x.getURL().includes(m));
      w.focus(); w.sendInputEvent({ type: 'keyDown', keyCode: k, modifiers: ['control'] }); w.sendInputEvent({ type: 'keyUp', keyCode: k, modifiers: ['control'] });
    }, [match, k]);
    const go = async (u) => { await win.fill('#address', u); await win.press('#address', 'Enter'); await win.waitForTimeout(1500); };

    // First-run import wizard
    await win.waitForSelector('#import-overlay', { timeout: 5000 }).catch(() => {});
    check('First-run import wizard shown', !!(await win.$('#import-overlay')));
    const opts = await win.$$eval('#import-overlay option', o => o.map(x => x.textContent)).catch(() => []);
    check('Chrome profile detected', opts.some(o => /Google Chrome — Tester/.test(o)), opts.join(' | '));
    await win.click('#import-overlay .btn.primary');
    await win.waitForSelector('#import-overlay .import-ok', { timeout: 20000 }).catch(() => {});
    const status = await win.$eval('#import-overlay .import-status', e => e.innerText).catch(() => '');
    check('Import: bookmarks, history, extension', /2 bookmarks/.test(status) && /1 history/.test(status) && /1 extensions/.test(status), status.replace(/\s+/g, ' '));
    await win.click('#import-overlay .modal-head .icon-btn');
    const bar = await win.$$eval('#bookmarks-bar .bm', e => e.map(x => x.textContent.trim()));
    check('Bookmarks bar has imported folder', bar.includes('Folder A') && bar.includes('Test Home'), bar.join(', '));

    // Browsing
    await go(`localhost:${port}/`);
    check('Loads a web page', (await win.$eval('#tabs .tab.active', e => e.textContent)).includes('Home'));
    check('Imported extension runs on pages', (await guestEval(`:${port}/`, 'document.documentElement.dataset.smokeExt')) === '1');
    await go(`localhost:${port}/two`);
    await win.click('#back-btn'); await win.waitForTimeout(1000);
    check('Back button works', (await win.inputValue('#address')).endsWith(`:${port}/`));

    // Error screen does not break history
    const dead = http.createServer(); await new Promise(r => dead.listen(0, '127.0.0.1', r)); const deadPort = dead.address().port; dead.close();
    await go(`localhost:${deadPort}/`);
    check('Error screen shown in place', !!(await win.$('#views .page-error.visible')));
    await win.click('#back-btn'); await win.waitForTimeout(1200);
    check('Back from error page works', (await win.inputValue('#address')).endsWith(`:${port}/`) && !(await win.$('#views .page-error')));

    // Passwords
    await app.evaluate(({ dialog }, file) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] }); dialog.showMessageBox = async () => ({ response: 1 }); }, csv);
    const r = await win.evaluate(() => window.nova.pw.importCsv());
    check('Password CSV import', r && r.added === 1, JSON.stringify(r));
    await go(`localhost:${port}/login`);
    await win.waitForTimeout(800);
    const filled = await guestEval('/login', "document.getElementById('u').value + '|' + document.getElementById('p').value");
    check('Password autofill', filled === 'tester@example.com|p,ss"word', filled);

    // Shortcuts
    const n = (await win.$$('#tabs .tab')).length;
    await key('/login', 'T'); await win.waitForTimeout(700);
    check('Ctrl+T opens a tab from inside a page', (await win.$$('#tabs .tab')).length === n + 1);
    await send('close-tab'); await win.waitForTimeout(500);
    await key('/login', 'K'); await win.waitForTimeout(500);
    check('Pages get first chance at shortcuts', (await guestEval('/login', 'document.title')) === 'page-ctrl-k' && await win.$eval('#palette-overlay', e => e.hidden));

    check('No errors in browser UI', errors.length === 0, errors.join(' | '));
  } catch (e) {
    check('Test run completed', false, (e.stack || e.message).split('\n').slice(0, 4).join(' '));
  } finally {
    await app.close().catch(() => {});
    server.close();
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
  }
  const failed = results.filter(r => !r.ok).length;
  if (failed) {
    const relevant = mainLog.split('\n').filter(l => /nova|error|Error|uncaught|unhandled/.test(l) && !/dbus|gpu|viz|vaapi|libva/i.test(l)).slice(-15).join(' | ');
    console.log('--- main process log ---\n' + relevant);
    if (process.env.GITHUB_ACTIONS && relevant) console.log(`::error title=E2E main log::${relevant.slice(0, 1500)}`);
  }
  console.log(`\n${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
})();
