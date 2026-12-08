import { contextBridge, ipcRenderer } from 'electron';
import type { KaraokeAPI } from '../shared/types';

const api: KaraokeAPI = {
  selectFolder: () => ipcRenderer.invoke('dialog:selectFolder'),
  scanLibrary: (folders) => ipcRenderer.invoke('library:scan', folders),
  loadState: () => ipcRenderer.invoke('state:load'),
  saveState: (patch) => ipcRenderer.invoke('state:save', patch),
  readAudio: (filePath) => ipcRenderer.invoke('file:readAudio', filePath),
  readText: (filePath) => ipcRenderer.invoke('file:readText', filePath),
  showInFolder: (filePath) => ipcRenderer.invoke('shell:showItemInFolder', filePath),
};

contextBridge.exposeInMainWorld('karaokeAPI', api);
