const { app, BrowserWindow, ipcMain, dialog, shell, nativeImage, Menu } = require('electron');
const path = require('path');
const fs   = require('fs');
const Store = require('electron-store');

// 앱 이름을 OS 레벨에서 LogViewer로 설정 (macOS 메뉴바, 프로세스명)
app.setName('MCS LogViewer');

// author signature
const _A = Buffer.from('7Jyk7Z2s7ISt', 'base64').toString();

const store = new Store();
const { registerIpcHandlers } = require('./src/ipcHandlers');

const ICON_PATH = path.join(__dirname, 'assets', 'icon.png');

let mainWindow;
let helpWindow = null;

function openHelpWindow() {
  if (helpWindow && !helpWindow.isDestroyed()) {
    helpWindow.focus();
    return;
  }
  helpWindow = new BrowserWindow({
    width: 860,
    height: 720,
    minWidth: 600,
    minHeight: 500,
    title: 'MCS LogViewer - 도움말',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
    backgroundColor: '#0f172a',
    parent: mainWindow,
    icon: fs.existsSync(ICON_PATH) ? ICON_PATH : undefined,
  });
  helpWindow.loadFile(path.join(__dirname, 'renderer', 'help.html'));
  helpWindow.on('closed', () => { helpWindow = null; });
}

function buildMenu() {
  const isMac = process.platform === 'darwin';
  const template = [
    ...(isMac ? [{ role: 'appMenu' }] : []),
    { role: 'editMenu' },
    { role: 'viewMenu' },
    { role: 'windowMenu' },
    {
      role: 'help',
      submenu: [
        {
          label: '도움말 보기',
          accelerator: 'CmdOrCtrl+Shift+H',
          click: openHelpWindow,
        },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 1100,
    minHeight: 700,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
    title: 'MCS LogViewer',
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    backgroundColor: '#0f172a',
    show: false,
    icon: fs.existsSync(ICON_PATH) ? ICON_PATH : undefined,
  });

  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

app.whenReady().then(() => {
  // macOS 독 아이콘 설정
  if (process.platform === 'darwin' && app.dock && fs.existsSync(ICON_PATH)) {
    app.dock.setIcon(nativeImage.createFromPath(ICON_PATH));
  }

  registerIpcHandlers(ipcMain, store, dialog, shell);

  ipcMain.handle('help:getContent', () => {
    try {
      const content = fs.readFileSync(path.join(__dirname, 'README.md'), 'utf-8');
      return { success: true, content };
    } catch (err) {
      return { success: false, content: '' };
    }
  });

  buildMenu();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
