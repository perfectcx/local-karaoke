import { app, BrowserWindow, dialog, ipcMain, Menu, shell } from 'electron';
import fs from 'fs/promises';
import path from 'path';
import { scanLibrary } from './library';
import { getState, patchState } from './store';

// 开发模式由 npm run dev 显式传入 --dev；npm start 始终加载已构建的本地页面
const isDev = process.argv.includes('--dev');

// 禁用硬件加速：纯 2D 界面无需 GPU，避免在部分环境出现
// "GPU process isn't usable. Goodbye." 导致应用启动即退出。
app.disableHardwareAcceleration();

function createWindow(): void {
  const win = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 1040,
    minHeight: 680,
    backgroundColor: '#12121a',
    title: '本地 K 歌',
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  if (isDev) {
    void win.loadURL('http://localhost:5173');
  } else {
    void win.loadFile(path.join(__dirname, '../renderer/index.html'));
  }
}

ipcMain.handle('dialog:selectFolder', async () => {
  const result = await dialog.showOpenDialog({
    properties: ['openDirectory'],
    title: '选择歌曲文件夹',
  });
  return result.canceled || result.filePaths.length === 0 ? null : result.filePaths[0];
});

ipcMain.handle('library:scan', async (_event, folders: string[]) => {
  return scanLibrary(Array.isArray(folders) ? folders : []);
});

ipcMain.handle('state:load', async () => getState());

ipcMain.handle('state:save', async (_event, patch: Partial<ReturnType<typeof getState>>) => {
  return patchState(patch ?? {});
});

ipcMain.handle('file:readAudio', async (_event, filePath: string) => {
  const data = await fs.readFile(filePath);
  return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
});

ipcMain.handle('file:readText', async (_event, filePath: string) => {
  const raw = await fs.readFile(filePath, 'utf8');
  return raw.replace(/^\uFEFF/, '');
});

ipcMain.handle('shell:showItemInFolder', async (_event, filePath: string) => {
  await shell.showItemInFolder(filePath);
});

app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
