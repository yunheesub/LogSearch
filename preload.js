const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  // Elasticsearch 연결
  esConnect: (config) => ipcRenderer.invoke('es:connect', config),
  esDisconnect: () => ipcRenderer.invoke('es:disconnect'),
  esGetStatus: () => ipcRenderer.invoke('es:status'),
  esGetIndices: () => ipcRenderer.invoke('es:getIndices'),
  esSearch: (params) => ipcRenderer.invoke('es:search', params),
  esGetStats: (index) => ipcRenderer.invoke('es:stats', index),

  // 로그 파일 직접 로딩 (ES 없이)
  openLogFile: () => ipcRenderer.invoke('log:openFile'),
  openLogFolder: () => ipcRenderer.invoke('log:openFolder'),
  getFilesFromDir: (dirPath) => ipcRenderer.invoke('log:getFilesFromDir', dirPath),
  parseLogFile: (filePath, patternId) => ipcRenderer.invoke('log:parse', { filePath, patternId }),
  watchLogFile: (filePath, patternId) => ipcRenderer.invoke('log:watch', { filePath, patternId }),
  unwatchLogFile: (filePath) => ipcRenderer.invoke('log:unwatch', filePath),
  indexLogFile: (params) => ipcRenderer.invoke('log:index', params),

  // 설정
  getSettings: () => ipcRenderer.invoke('settings:get'),
  saveSettings: (settings) => ipcRenderer.invoke('settings:save', settings),

  // 로그 파싱 패턴
  listPatterns: () => ipcRenderer.invoke('pattern:list'),
  savePattern: (pattern) => ipcRenderer.invoke('pattern:save', pattern),
  deletePattern: (id) => ipcRenderer.invoke('pattern:delete', id),
  setActivePattern: (id) => ipcRenderer.invoke('pattern:setActive', id),
  testPattern: (params) => ipcRenderer.invoke('pattern:test', params),

  // 실시간 로그 스트림 수신
  onLogLine: (callback) => {
    ipcRenderer.on('log:newLine', (_, data) => callback(data));
  },
  offLogLine: () => {
    ipcRenderer.removeAllListeners('log:newLine');
  },

  // 도움말
  getHelpContent: () => ipcRenderer.invoke('help:getContent'),

  // 유틸
  openExternal: (url) => ipcRenderer.invoke('util:openExternal', url),
  platform: process.platform,
});
