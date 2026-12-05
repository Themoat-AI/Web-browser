'use strict';
const { contextBridge, ipcRenderer } = require('electron');

const inv = (ch) => (...a) => ipcRenderer.invoke(ch, ...a);
const on = (ch) => (fn) => { const h = (_e, p) => fn(p); ipcRenderer.on(ch, h); return () => ipcRenderer.removeListener(ch, h); };

contextBridge.exposeInMainWorld('nova', {
  platform: process.platform,
  getSettings: inv('store:get-settings'),
  setSettings: inv('store:set-settings'),
  getBookmarks: inv('store:get-bookmarks'),
  addBookmark: inv('store:add-bookmark'),
  removeBookmark: inv('store:remove-bookmark'),
  updateBookmark: inv('store:update-bookmark'),
  getHistory: inv('store:get-history'),
  addHistory: inv('store:add-history'),
  removeHistory: inv('store:remove-history'),
  topSites: inv('store:top-sites'),
  getNotes: inv('store:get-notes'),
  setNotes: inv('store:set-notes'),
  getSession: inv('store:get-session'),
  setSession: inv('store:set-session'),
  getDownloads: inv('store:get-downloads'),
  clearDownloads: inv('store:clear-downloads'),
  downloadAction: inv('download:action'),
  clearData: inv('clear-data'),
  windowAction: inv('window:action'),
  capturePage: inv('capture-page'),
  saveScreenshot: inv('save-screenshot'),
  copyImage: inv('copy-image'),
  savePage: inv('save-page'),
  openFileDialog: inv('open-file-dialog'),
  chooseFolder: inv('choose-folder'),
  shieldCount: inv('shield-count'),
  shieldReset: (id) => ipcRenderer.send('shield-reset', id),
  appInfo: inv('app-info'),
  setDefaultBrowser: inv('set-default-browser'),
  pw: {
    list: inv('pw:list'), reveal: inv('pw:reveal'), remove: inv('pw:remove'), add: inv('pw:add'),
    respond: inv('pw:respond'), importCsv: inv('pw:import-csv'), exportCsv: inv('pw:export-csv')
  },
  importer: { detect: inv('import:detect'), run: inv('import:run') },
  ext: { list: inv('ext:list'), loadUnpacked: inv('ext:load-unpacked'), toggle: inv('ext:toggle'), remove: inv('ext:remove'), open: inv('ext:open') },
  update: { install: inv('update:install'), check: inv('update:check') },
  onPwOffer: on('pw-offer'),
  onUpdateReady: on('update-ready'),
  onExtensions: on('extensions-changed'),
  onCommand: on('command'),
  onOpenTab: on('open-tab'),
  onDownload: on('download-updated'),
  onSettings: on('settings-changed'),
  onBookmarks: on('bookmarks-changed'),
  onShield: on('shield-count'),
  onWindowState: on('window-state')
});
