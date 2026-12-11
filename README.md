# Nova Browser

A fast, full-featured desktop web browser built on Chromium (via Electron). It runs on Windows, macOS and Linux.

**Nothing is blocked by default.** Popups, autoplay and site permissions are all allowed, and the ad/tracker shield is off until you turn it on. Secure DNS (DNS-over-HTTPS) is on, which gets around DNS-level filtering, and you can add your own proxy, such as SOCKS5 or Tor, under Settings → Network & access.

## Download & install

Grab the installer for your computer from the **[Releases page](https://github.com/Themoat-AI/Web-browser/releases/latest)**:

| System | File |
| --- | --- |
| Windows 10/11 | `Nova-Browser-…-win-x64.exe` |
| Mac with Apple Silicon (M1–M4) | `Nova-Browser-…-mac-arm64.dmg` |
| Intel Mac | `Nova-Browser-…-mac-x64.dmg` |
| Linux (any distro) | `Nova-Browser-…-linux-x86_64.AppImage` |
| Debian / Ubuntu | `Nova-Browser-…-linux-amd64.deb` |

Nova isn't code-signed yet, so the first launch shows a warning:
- **Windows:** "Windows protected your PC" → **More info** → **Run anyway**.
- **macOS:** open it once, then go to **System Settings → Privacy & Security** and click **Open Anyway**.
- **Linux AppImage:** right-click → Properties → allow executing (or `chmod +x`), then double-click.

After that, **Nova updates itself automatically** whenever a new release is published.

### Or install from the terminal

Nothing needs to be installed first: you don't need Node.js or Git.

**Mac / Linux** (Terminal):

```bash
curl -fsSL https://raw.githubusercontent.com/Themoat-AI/Web-browser/claude/quirky-wozniak-89e3qq/install.sh | bash
```

**Windows** (PowerShell):

```powershell
irm https://raw.githubusercontent.com/Themoat-AI/Web-browser/claude/quirky-wozniak-89e3qq/install.ps1 | iex
```

It downloads Nova plus its browser engine (about 100 MB, once) and opens it. After that, start it with `nova` (Windows also gets desktop and Start menu shortcuts). To get the latest version, run `nova update`. Installing this way shows no "unsigned app" warning.

## Move over from Chrome

The first time you open Nova, it offers to import from Chrome. You can do this again any time from **Settings → Your data → Import**. It finds every profile of Chrome, Edge, Brave, Vivaldi, Opera, Arc and Chromium on your computer.

| What | How it comes over |
| --- | --- |
| Bookmarks | Automatically, including all folders, the bookmarks bar and "Other bookmarks" |
| History | Automatically (up to 25,000 recent pages), so address-bar suggestions and top sites work straight away |
| Extensions | Automatically copied into Nova (see note below) |
| Passwords | In two clicks: Chrome encrypts passwords so only Chrome can read them, but it has an **Export passwords** button. The import wizard walks you through it, then stores them in Nova's encrypted password manager and offers to delete the exported file. |
| Logins / cookies | Not transferred. Chrome locks these to itself, so you'll sign in to each site once, and Nova will fill in your password. |

**Extensions:** extensions that work on web pages, like dark mode, grammar checkers and page tools, generally work, and their toolbar popups open from the 🧩 button. Extensions that need Chrome-only features may not.

### Password manager
- Offers to save or update passwords when you sign in, and fills them in for you, with a dropdown when you have more than one account on a site.
- Passwords are encrypted with your operating system's secure storage: Windows DPAPI, macOS Keychain, or the Linux keyring.
- Right-click a password box and choose **Generate strong password**.
- To manage them, open Sidebar → 🔑, where you can copy, show, delete, import CSV or export.

## Run from source

You need [Node.js](https://nodejs.org) 18 or newer.

```bash
npm install
npm start
```

Run the end-to-end test (on Linux without a display, use `xvfb-run -a npm test`):

```bash
npm test
```

## Publishing a new version (deploy)

Every push builds installers for Windows, macOS and Linux on GitHub Actions. You can download them from the run's **Artifacts**. To publish a release that everyone can download, and that installed copies auto-update to:

```bash
git tag v1.2.0
git push origin v1.2.0
```

The workflow runs the tests, builds all three platforms and publishes the GitHub Release. To build locally instead, run `npm run dist` (or `dist:win`, `dist:mac`, `dist:linux`); the output goes to `dist/`.

## Features

**Tabs & windows**
- Tabs you can drag to reorder, pin, duplicate, mute, and reopen after closing (Ctrl+Shift+T)
- Vertical tabs mode
- **Split view**: two pages side by side with a draggable divider (Ctrl+Shift+S)
- **Memory saver**: idle background tabs go to sleep, and restored sessions load lazily
- Private windows with an isolated, in-memory profile (Ctrl+Shift+N)
- Session restore, so your tabs come back on restart

**Address bar**
- Suggestions from your open tabs, bookmarks and history, plus inline autocomplete
- Choice of 8 search engines or a custom one
- **Bangs**: `!yt cats`, `!w moon`, `!gh electron`, `!r`, `!a`, `!m`, `!so`, `!npm`, `!mdn`, `!t`, `!ai` …
- Ctrl+Enter turns `example` into `www.example.com`, and Alt+Enter opens the result in a new tab

**Power tools**
- **Command palette** (Ctrl+K) with fuzzy search over every action and tab; start with `>` to search tabs only
- **Reader mode** (Ctrl+Shift+E), with adjustable font size and estimated reading time
- **Full-page screenshots** (Ctrl+Shift+X) that you can save or copy
- Picture-in-picture for any video (Ctrl+Shift+P)
- Page translation, find in page with a match counter, zoom per tab, print, and save page
- Developer tools (F12) and view source (Ctrl+U)
- Focus mode, which hides the browser UI (Ctrl+Shift+F)
- Sidebar with Bookmarks, History, Downloads, Notes and All Tabs panels

**Downloads**
- Parallel downloading, pause/resume/cancel, speed and time remaining, and a progress ring on the toolbar

**Network & privacy (all optional)**
- Secure DNS: Cloudflare, Google, Quad9, OpenDNS, AdGuard or Mullvad
- Proxy support (HTTP, HTTPS, SOCKS4/5)
- User-agent switcher (Chrome, Firefox, Safari on iPhone, Android, or custom). By default Nova presents as plain Chrome so sites don't treat it differently.
- Ad & tracker shield with a count of blocked requests per page (off by default)
- HTTPS upgrade and Do Not Track / GPC
- Site permissions policy: allow all (default), ask each time, or block all
- Clear history, cache, cookies or the download list

**Reliability**
- Keyboard shortcuts work the same everywhere. Like Chrome, web apps such as Google Docs, Slack and Figma get the first chance at shortcuts like Ctrl+F or Ctrl+K.
- Google sign-in works (Google blocks most embedded browsers, and Nova handles this).
- Error and crash screens appear in place without breaking Back/Forward, and pages retry automatically when you come back online.
- Native window buttons and Windows 11 snap layouts, and Nova remembers window size and position.
- Mouse back/forward buttons work.

**Look & feel**
- Dark, light and system themes, and 8 accent colours
- Animated new-tab page with a clock, search box and your top sites
- Friendly error screens with an "Open archived copy" button that goes to the Wayback Machine

## Keyboard shortcuts

| Action | Shortcut |
| --- | --- |
| New tab / window / private window | Ctrl+T / Ctrl+N / Ctrl+Shift+N |
| Close tab / reopen closed tab | Ctrl+W / Ctrl+Shift+T |
| Next / previous tab, jump to tab | Ctrl+Tab / Ctrl+Shift+Tab, Ctrl+1…9 |
| Address bar | Ctrl+L or Alt+D |
| Command palette / search tabs | Ctrl+K / Ctrl+Shift+A |
| Find in page | Ctrl+F, F3, Shift+F3 |
| Reload / hard reload | Ctrl+R or F5 / Ctrl+Shift+R |
| Back / forward | Alt+← / Alt+→ |
| Zoom in / out / reset | Ctrl+= / Ctrl+- / Ctrl+0 |
| Bookmark page / bookmarks bar | Ctrl+D / Ctrl+Shift+B |
| History / downloads / notes | Ctrl+H / Ctrl+J / Ctrl+Shift+K |
| Sidebar | Ctrl+Shift+Y |
| Split view / reader / focus mode | Ctrl+Shift+S / Ctrl+Shift+E / Ctrl+Shift+F |
| Screenshot / picture-in-picture | Ctrl+Shift+X / Ctrl+Shift+P |
| Mute / pin / duplicate tab | Ctrl+M / Ctrl+Shift+L / Ctrl+Shift+D |
| Developer tools / view source | F12 / Ctrl+U |
| Settings | Ctrl+, |

On macOS, use Cmd instead of Ctrl.

## Project layout

```
src/
  main.js        main process: windows, sessions, network, downloads, menus, IPC
  preload.js     safe bridge between the UI and the main process
  store.js       JSON persistence (settings, bookmarks, history, session, notes)
  shield.js      optional ad/tracker domain list
  shortcuts.js   keyboard shortcuts (pages get first chance, like Chrome)
  importer.js    Chrome/Edge/Brave/… import (bookmarks, history, extensions)
  passwords.js   encrypted password manager + CSV import/export
  webview-preload.js  in-page helper: password autofill, mouse back/forward
  renderer/      the browser UI (tabs, address bar, panels, palette, settings)
  pages/         built-in new-tab page
test/run.js      end-to-end test (drives the real browser)
.github/workflows/build.yml   CI: test → build installers → publish release
```

Each tab is an isolated, sandboxed `<webview>` with no Node.js access. Your data is stored as JSON files in the OS user-data folder under `nova-data/`.

## Known limitations

- **Netflix, Disney+ and other DRM video** need Google's Widevine module, which standard Electron doesn't include. Nova already turns it on automatically if you build with the Widevine-enabled Electron from [castlabs](https://github.com/castlabs/electron-releases), but distributing that requires a free Widevine signing agreement.
- **Unsigned installers:** see the first-launch steps above. Paid code-signing certificates remove the warnings. Auto-update on macOS also needs a signed app; until then, Mac users update by downloading the new release.
