import { contextBridge, ipcRenderer } from 'electron';
import type { Api } from '../shared/types.ts';

const on = <T>(channel: string) => (cb: (value: T) => void) => {
  ipcRenderer.on(channel, (_e, value: T) => cb(value));
};

const api: Api = {
  catalog: () => ipcRenderer.invoke('catalog'),
  prices: (type) => ipcRenderer.invoke('prices', type),
  checkText: (text) => ipcRenderer.invoke('check-text', text),
  getSettings: () => ipcRenderer.invoke('get-settings'),
  saveSettings: (patch) => ipcRenderer.invoke('save-settings', patch),
  copy: (text) => ipcRenderer.invoke('copy', text),
  pasteSearch: (text) => ipcRenderer.invoke('paste-search', text),
  openTool: (id) => ipcRenderer.invoke('open-tool', id),
  lookUp: (url) => ipcRenderer.invoke('look-up', url),
  closeTool: (id) => ipcRenderer.invoke('close-tool', id),
  toolAction: (action) => ipcRenderer.invoke('tool-action', action),
  toolsBounds: (rect) => ipcRenderer.invoke('tools-bounds', rect),
  openExternal: (url) => ipcRenderer.invoke('open-external', url),
  popupSize: (height) => ipcRenderer.invoke('popup-size', height),
  searchListings: (request) => ipcRenderer.invoke('search-listings', request),
  moreListings: (id) => ipcRenderer.invoke('more-listings', id),
  listFiles: (kind) => ipcRenderer.invoke('list-files', kind),
  readFile: (kind, path) => ipcRenderer.invoke('read-file', kind, path),
  saveFile: (kind, path, text, was) => ipcRenderer.invoke('save-file', kind, path, text, was),
  createFile: (kind, parent, folder, name, text) => ipcRenderer.invoke('create-file', kind, parent, folder, name, text),
  moveFile: (kind, path, parent, name) => ipcRenderer.invoke('move-file', kind, path, parent, name),
  deleteFile: (kind, path) => ipcRenderer.invoke('delete-file', kind, path),
  searchFiles: (kind, query) => ipcRenderer.invoke('search-files', kind, query),
  openFolder: (kind) => ipcRenderer.invoke('open-folder', kind),
  regexData: () => ipcRenderer.invoke('regex-data'),
  getUpdate: () => ipcRenderer.invoke('get-update'),
  checkUpdate: () => ipcRenderer.invoke('check-update'),
  downloadUpdate: () => ipcRenderer.invoke('download-update'),
  installUpdate: () => ipcRenderer.invoke('install-update'),
  onUpdate: on('update'),
  hide: () => ipcRenderer.invoke('hide'),
  barSize: (width, height) => ipcRenderer.invoke('bar-size', width, height),
  onSettings: on('settings'),
  onTools: on('tools-state'),
  onShowTab: on('show-tab'),
  onCheck: on('check'),
};

contextBridge.exposeInMainWorld('toolbelt', api);
