const chokidar = require('chokidar');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const readline = require('readline');
const { parseLine, parseLineWithPattern, mergeMultilineEntries, DEFAULT_PATTERN } = require('./logParser');

const watchers = new Map(); // filePath -> FSWatcher
const filePositions = new Map(); // filePath -> lastByteOffset

/**
 * 로그 파일 전체 읽기 (일반 + gz 지원)
 * @param {string} filePath
 * @param {object} [patternDef] - 사용할 파싱 패턴 (없으면 기본 패턴)
 * @returns {Promise<object[]>}
 */
async function readLogFile(filePath, patternDef = DEFAULT_PATTERN) {
  const isGz = filePath.endsWith('.gz');
  const entries = [];
  let lineNumber = 0;

  return new Promise((resolve, reject) => {
    let stream;
    try {
      const rawStream = fs.createReadStream(filePath);
      stream = isGz ? rawStream.pipe(zlib.createGunzip()) : rawStream;
    } catch (err) {
      return reject(err);
    }

    const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });

    rl.on('line', (line) => {
      lineNumber++;
      const entry = parseLineWithPattern(line, lineNumber, patternDef);
      if (entry) entries.push(entry);
    });

    rl.on('close', () => resolve(mergeMultilineEntries(entries)));
    rl.on('error', reject);
    stream.on('error', reject);
  });
}

/**
 * 디렉토리에서 로그 파일 목록 조회
 * @param {string} dirPath
 * @returns {object[]} { name, path, size, mtime, isGz }[]
 */
function getLogFiles(dirPath) {
  if (!fs.existsSync(dirPath)) return [];

  return fs
    .readdirSync(dirPath)
    .filter((f) => f.endsWith('.log') || f.endsWith('.log.gz'))
    .map((f) => {
      const fullPath = path.join(dirPath, f);
      const stat = fs.statSync(fullPath);
      return {
        name: f,
        path: fullPath,
        size: stat.size,
        sizeHuman: formatBytes(stat.size),
        mtime: stat.mtime.toISOString(),
        isGz: f.endsWith('.gz'),
      };
    })
    .sort((a, b) => new Date(b.mtime) - new Date(a.mtime));
}

/**
 * 실시간 파일 감시 시작 (tail -f 방식)
 * @param {string} filePath
 * @param {Function} onNewLine - (entry) => void
 * @param {object} [patternDef] - 사용할 파싱 패턴 (없으면 기본 패턴)
 */
function watchFile(filePath, onNewLine, patternDef = DEFAULT_PATTERN) {
  if (watchers.has(filePath)) return;

  // 현재 파일 크기 기억 (기존 내용 skip)
  try {
    const stat = fs.statSync(filePath);
    filePositions.set(filePath, stat.size);
  } catch {
    filePositions.set(filePath, 0);
  }

  let buffer = '';
  let lineCount = 0;
  let pendingEntry = null; // 스택 트레이스 병합용

  const watcher = chokidar.watch(filePath, {
    persistent: true,
    usePolling: true,  // FSEvents 대신 폴링 사용 (macOS + JVM 파일 쓰기 호환성)
    interval: 250,     // 250ms 간격으로 파일 크기 변화 감지
    ignoreInitial: true,
    disableGlobbing: true, // 파일 경로를 글로브 패턴으로 해석하지 않음
  });

  watcher.on('change', (changedPath) => {
    const lastPos = filePositions.get(filePath) || 0;

    try {
      const stat = fs.statSync(changedPath);
      if (stat.size < lastPos) {
        // 파일 rotate
        filePositions.set(filePath, 0);
        buffer = '';
        pendingEntry = null;
      }

      const fd = fs.openSync(changedPath, 'r');
      const readSize = stat.size - lastPos;
      if (readSize <= 0) return;

      const chunk = Buffer.alloc(readSize);
      fs.readSync(fd, chunk, 0, readSize, lastPos);
      fs.closeSync(fd);

      filePositions.set(filePath, stat.size);
      buffer += chunk.toString('utf-8');

      const lines = buffer.split('\n');
      buffer = lines.pop(); // 마지막 불완전 라인 보관

      for (const line of lines) {
        if (!line.trim()) continue;
        lineCount++;
        const entry = parseLineWithPattern(line, lineCount, patternDef);
        if (!entry) continue;

        if (entry.level === 'CONTINUATION') {
          // 스택 트레이스: 이전 엔트리 메시지에 합산
          if (pendingEntry) {
            pendingEntry.message += '\n' + entry.message;
            pendingEntry.hasStackTrace = true;
          }
        } else {
          // 새 로그 라인: 이전에 쌓인 엔트리 먼저 방출
          if (pendingEntry) {
            onNewLine(pendingEntry);
          }
          pendingEntry = entry;
        }
      }

      // 남은 pendingEntry 방출 (더 이상 continuation이 없을 때)
      if (pendingEntry && buffer === '') {
        onNewLine(pendingEntry);
        pendingEntry = null;
      }
    } catch (err) {
      console.error('Watch error:', err);
    }
  });

  watchers.set(filePath, watcher);
}

/**
 * 파일 감시 중지
 * @param {string} filePath
 */
function unwatchFile(filePath) {
  const watcher = watchers.get(filePath);
  if (watcher) {
    watcher.close();
    watchers.delete(filePath);
    filePositions.delete(filePath);
  }
}

function formatBytes(bytes) {
  if (bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
}

module.exports = { readLogFile, getLogFiles, watchFile, unwatchFile };
