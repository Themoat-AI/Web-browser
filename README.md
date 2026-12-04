# Nova Browser

A fast, full-featured desktop web browser built on Chromium (via Electron). It runs on Windows, macOS and Linux.

**Nothing is blocked by default.** Popups, autoplay and site permissions are all allowed, and the ad/tracker shield is off until you turn it on. Secure DNS (DNS-over-HTTPS) is on, which gets around DNS-level filtering, and you can add your own proxy, such as SOCKS5 or Tor, under Settings → Network & access.

## Run it

You need [Node.js](https://nodejs.org) 18 or newer.

```bash
npm install
npm start
```

### Build an installer

```bash
npm run dist        # current OS
npm run dist:win    # Windows .exe (NSIS)
npm run dist:mac    # macOS .dmg
npm run dist:linux  # AppImage + .deb
```

Installers are written to `dist/`.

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

**Look & feel**
- Dark, light and system themes, and 8 accent colours
- Animated new-tab page with a clock, search box and your top sites
- Friendly error pages with an "Open archived copy" button that goes to the Wayback Machine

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
| Sidebar | Ctrl+B |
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
  renderer/      the browser UI (tabs, address bar, panels, palette, settings)
  pages/         built-in new-tab and error pages
```

Each tab is an isolated, sandboxed `<webview>` with no Node.js access. Your data is stored as JSON files in the OS user-data folder under `nova-data/`.
