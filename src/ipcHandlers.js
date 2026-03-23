const path = require('path');
const { randomUUID } = require('crypto');
const { readLogFile, getLogFiles, watchFile, unwatchFile } = require('./logWatcher');
const { parseLineWithPattern, DEFAULT_PATTERN, BUILTIN_PATTERNS } = require('./logParser');
const esClient = require('./esClient');

// 활성 watcher -> webContents 참조
const activeWatchers = new Map();

/** 내장 프리셋 + store에 저장된 커스텀 패턴을 합쳐 반환 */
function getStoredPatterns(store) {
  const custom = store.get('logPatterns', []);
  return [...BUILTIN_PATTERNS, ...custom];
}

/** patternId로 패턴 정의를 resolve. 없으면 기본 패턴 반환 */
function resolvePattern(store, patternId) {
  const id = patternId || store.get('activePatternId', 'default');
  const builtin = BUILTIN_PATTERNS.find(p => p.id === id);
  if (builtin) return builtin;
  const custom = store.get('logPatterns', []);
  return custom.find(p => p.id === id) || DEFAULT_PATTERN;
}

function registerIpcHandlers(ipcMain, store, dialog, shell) {
  // ─────────────────────────────────────────
  // Elasticsearch
  // ─────────────────────────────────────────
  ipcMain.handle('es:connect', async (_, config) => {
    try {
      const result = await esClient.connect(config);
      store.set('esConfig', config);
      return { success: true, ...result };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  ipcMain.handle('es:disconnect', async () => {
    await esClient.disconnect();
    return { success: true };
  });

  ipcMain.handle('es:status', () => esClient.getStatus());

  ipcMain.handle('es:getIndices', async () => {
    try {
      return { success: true, indices: await esClient.getIndices() };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  ipcMain.handle('es:search', async (_, params) => {
    try {
      return { success: true, ...(await esClient.searchLogs(params)) };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  ipcMain.handle('es:stats', async (_, index) => {
    try {
      return { success: true, ...(await esClient.getIndexStats(index)) };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  // ─────────────────────────────────────────
  // 로그 파일
  // ─────────────────────────────────────────
  ipcMain.handle('log:openFile', async (event) => {
    const result = await dialog.showOpenDialog({
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: 'Log Files', extensions: ['log', 'log.gz', 'gz'] },
        { name: 'All Files', extensions: ['*'] },
      ],
      defaultPath: store.get('lastLogDir', ''),
    });

    if (result.canceled) return { canceled: true };
    if (result.filePaths.length > 0) {
      store.set('lastLogDir', path.dirname(result.filePaths[0]));
      store.set('lastLogFile', result.filePaths[0]);
    }
    return { canceled: false, filePaths: result.filePaths };
  });

  ipcMain.handle('log:openFolder', async () => {
    const result = await dialog.showOpenDialog({
      properties: ['openDirectory'],
      defaultPath: store.get('lastLogDir', ''),
    });

    if (result.canceled) return { canceled: true };
    const dirPath = result.filePaths[0];
    store.set('lastLogDir', dirPath);
    const files = getLogFiles(dirPath);
    return { canceled: false, dirPath, files };
  });

  // 다이얼로그 없이 폴더에서 파일 목록 반환 (새로고침용)
  ipcMain.handle('log:getFilesFromDir', async (_, dirPath) => {
    try {
      const files = getLogFiles(dirPath);
      return { success: true, files };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  ipcMain.handle('log:parse', async (_, data) => {
    try {
      const filePath = typeof data === 'string' ? data : data?.filePath;
      const patternId = typeof data === 'object' ? data?.patternId : null;
      const patternDef = resolvePattern(store, patternId);
      const entries = await readLogFile(filePath, patternDef);
      return { success: true, entries, total: entries.length };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  ipcMain.handle('log:watch', async (event, data) => {
    const filePath = typeof data === 'string' ? data : data?.filePath;
    const patternId = typeof data === 'object' ? data?.patternId : null;

    if (activeWatchers.has(filePath)) {
      return { success: true, message: 'Already watching' };
    }

    const patternDef = resolvePattern(store, patternId);
    const webContents = event.sender;
    watchFile(filePath, (entry) => {
      if (!webContents.isDestroyed()) {
        webContents.send('log:newLine', { filePath, entry });
      }
    }, patternDef);

    activeWatchers.set(filePath, webContents);
    return { success: true };
  });

  ipcMain.handle('log:unwatch', async (_, filePath) => {
    unwatchFile(filePath);
    activeWatchers.delete(filePath);
    return { success: true };
  });

  ipcMain.handle('log:index', async (_, { filePath, source, index, patternId }) => {
    try {
      const patternDef = resolvePattern(store, patternId);
      const entries = await readLogFile(filePath, patternDef);
      const result = await esClient.indexLogs(entries, source, filePath, index);
      return { success: true, ...result };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  // ─────────────────────────────────────────
  // 설정
  // ─────────────────────────────────────────
  ipcMain.handle('settings:get', () => {
    return {
      esConfig: store.get('esConfig', {
        host: 'http://localhost:9200',
        username: '',
        password: '',
        index: 'mcs-logs-*',
      }),
      lastLogDir:  store.get('lastLogDir',  ''),
      lastLogFile: store.get('lastLogFile', ''),
      theme: store.get('theme', 'dark'),
      pageSize: store.get('pageSize', 100),
      logPatterns: getStoredPatterns(store),
      activePatternId: store.get('activePatternId', 'default'),
    };
  });

  // ─────────────────────────────────────────
  // 로그 파싱 패턴
  // ─────────────────────────────────────────
  ipcMain.handle('pattern:list', () => {
    return getStoredPatterns(store);
  });

  ipcMain.handle('pattern:save', (_, pattern) => {
    const patterns = getStoredPatterns(store);
    const existing = patterns.findIndex(p => p.id === pattern.id);

    // regex 유효성 검사
    try { new RegExp(pattern.regex); } catch (e) {
      return { success: false, error: `유효하지 않은 정규식: ${e.message}` };
    }

    if (existing >= 0) {
      if (patterns[existing].isDefault) {
        return { success: false, error: '기본 패턴은 수정할 수 없습니다' };
      }
      patterns[existing] = { ...pattern, isDefault: false };
    } else {
      patterns.push({ ...pattern, id: randomUUID(), isDefault: false });
    }

    store.set('logPatterns', patterns.filter(p => !p.isDefault));
    return { success: true, patterns: getStoredPatterns(store) };
  });

  ipcMain.handle('pattern:delete', (_, id) => {
    if (id === 'default') return { success: false, error: '기본 패턴은 삭제할 수 없습니다' };
    const patterns = store.get('logPatterns', []).filter(p => p.id !== id);
    store.set('logPatterns', patterns);
    if (store.get('activePatternId') === id) {
      store.set('activePatternId', 'default');
    }
    return { success: true, patterns: getStoredPatterns(store) };
  });

  ipcMain.handle('pattern:setActive', (_, id) => {
    const all = getStoredPatterns(store);
    const found = all.find(p => p.id === id);
    if (!found) return { success: false, error: '패턴을 찾을 수 없습니다' };
    store.set('activePatternId', id);
    return { success: true };
  });

  ipcMain.handle('pattern:test', (_, { regex, sampleLine }) => {
    try {
      const patternDef = { id: 'test', name: 'test', regex };
      const { parseLineWithPattern: plwp } = require('./logParser');
      const entry = plwp(sampleLine, 1, patternDef);
      return { success: true, entry };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  ipcMain.handle('settings:save', (_, settings) => {
    Object.entries(settings).forEach(([k, v]) => store.set(k, v));
    return { success: true };
  });

  // ─────────────────────────────────────────
  // 유틸
  // ─────────────────────────────────────────
  ipcMain.handle('util:openExternal', (_, url) => {
    shell.openExternal(url);
  });
}

module.exports = { registerIpcHandlers };
