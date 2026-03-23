/**
 * MCS Spring Boot 로그 파서
 * 지원 형식:
 *   Spring Boot 3.x  : 2026-03-18T13:16:08.516+09:00  INFO 28315 --- [mcs] [main] com.example.App : msg
 *   커스텀(공백 분리): 2026-03-17 13:52:02.462 +09:00  INFO 18893 --- [mcs] [main] o.h.e.Logger : msg
 *   Spring Boot 2.x  : 2024-01-18 14:21:04.028  INFO 12345 --- [main] com.example.App : msg
 */

const LEVEL_COLORS = {
  TRACE: '#94a3b8',
  DEBUG: '#60a5fa',
  INFO:  '#4ade80',
  WARN:  '#fbbf24',
  ERROR: '#f87171',
};

// 기본 패턴 - named capture group 방식
// 필수 그룹: timestamp, level, message
// 선택 그룹: pid, appName, thread, logger
const DEFAULT_PATTERN_REGEX = /^(?<timestamp>\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}[.,]\d{3}(?:\s*[+-]\d{2}:\d{2})?)\s+(?<level>TRACE|DEBUG|INFO|WARN|ERROR)\s+(?<pid>\d+)\s+---\s+(?:\[(?<appName>[^\]]*)\]\s+(?=\[))?\[(?<thread>[^\]]+)\]\s+(?<logger>[\w.$]+(?:\s+\S+)*?)\s*:\s*(?<message>.*)$/;

const DEFAULT_PATTERN = {
  id: 'default',
  name: '설정1 - Spring Boot (기본)',
  regex: DEFAULT_PATTERN_REGEX.source,
  isDefault: true,
};

// 프리셋 2: 브래킷 구분 형식
// [datetime][threadId][threadName][level][logger][message...]
const PRESET_PATTERN_2 = {
  id: 'preset2',
  name: '설정2 - 브래킷 구분 형식',
  regex: String.raw`^\[(?<datetime>\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{3})\]\[(?<threadId>\d+)\]\[(?<threadName>[^\]]+)\]\[(?<level>[^\]]+)\]\[(?<logger>[^\]]+)\](?<message>.*)$`,
  isDefault: true,
};

// 모든 내장 프리셋 목록 (순서 = UI 표시 순서)
const BUILTIN_PATTERNS = [DEFAULT_PATTERN, PRESET_PATTERN_2];

/**
 * 파싱 실패 시 반환하는 CONTINUATION 엔트리
 */
function makeContinuationEntry(line, lineNumber) {
  const trimmed = line.trim();
  return {
    id: `${lineNumber}-${Date.now()}`,
    lineNumber,
    timestamp: null,
    timestampMs: null,
    level: 'CONTINUATION',
    pid: null,
    appName: null,
    thread: null,
    logger: null,
    loggerShort: null,
    message: trimmed,
    raw: line,
    isStackTrace: trimmed.startsWith('\tat') || trimmed.startsWith('Caused by:') || trimmed.startsWith('\t...'),
  };
}

/**
 * named capture group regex로 단일 로그 라인 파싱
 * 필수 named group: timestamp, level, message
 * 선택 named group: pid, appName, thread, logger
 * @param {string} line
 * @param {number} lineNumber
 * @param {object} patternDef - { id, name, regex, isDefault }
 * @returns {object}
 */
function parseLineWithPattern(line, lineNumber = 0, patternDef) {
  const trimmed = line.trim();
  if (!trimmed) return null;

  let regex;
  try {
    regex = new RegExp(patternDef.regex);
  } catch {
    return makeContinuationEntry(line, lineNumber);
  }

  const match = trimmed.match(regex);
  if (match?.groups) {
    const g = match.groups;

    // 그룹명 별칭(alias) 지원
    // timestamp  ← datetime, ts
    // pid        ← threadId, processId
    // thread     ← threadName, th
    // appName    ← app, service
    const rawTs  = g.timestamp  || g.datetime  || g.ts        || null;
    const rawPid = g.pid        || g.threadId  || g.processId || null;
    const rawThread  = g.thread     || g.threadName || g.th        || '';
    const rawAppName = g.appName    || g.app       || g.service    || rawThread;

    const level = (g.level || '').toUpperCase();

    if (!LEVEL_COLORS[level]) {
      return makeContinuationEntry(line, lineNumber);
    }

    // ISO 8601 정규화: "2026-03-18 14:21:04.028 +09:00" → "2026-03-18T14:21:04.028+09:00"
    let isoTs = rawTs;
    if (isoTs) {
      isoTs = isoTs
        .replace(/^(\d{4}-\d{2}-\d{2}) (\d{2})/, '$1T$2')
        .replace(/(\.\d{3}) ([+-]\d{2}:\d{2})$/, '$1$2');
    }

    const logger = (g.logger || '').trim();
    return {
      id: `${lineNumber}-${Date.now()}`,
      lineNumber,
      timestamp: isoTs,
      timestampMs: (() => { try { return isoTs ? new Date(isoTs).getTime() : null; } catch { return null; } })(),
      level,
      levelColor: LEVEL_COLORS[level],
      pid: rawPid ? parseInt(rawPid, 10) : null,
      appName: rawAppName.trim(),
      thread: rawThread.trim(),
      logger,
      loggerShort: logger.split('.').pop() || logger,
      message: (g.message || '').trim(),
      raw: line,
      isStackTrace: false,
    };
  }

  return makeContinuationEntry(line, lineNumber);
}

/**
 * 단일 로그 라인 파싱 (기본 패턴 사용)
 * @param {string} line
 * @param {number} lineNumber
 * @returns {object|null}
 */
function parseLine(line, lineNumber = 0) {
  return parseLineWithPattern(line, lineNumber, DEFAULT_PATTERN);
}

/**
 * 멀티라인 로그 병합 (스택트레이스를 이전 로그에 붙임)
 * @param {object[]} entries
 * @returns {object[]}
 */
function mergeMultilineEntries(entries) {
  const merged = [];
  for (const entry of entries) {
    if (entry.level === 'CONTINUATION' && merged.length > 0) {
      const last = merged[merged.length - 1];
      last.message += '\n' + entry.message;
      last.raw += '\n' + entry.raw;
      if (entry.isStackTrace) last.hasStackTrace = true;
    } else {
      merged.push({ ...entry, hasStackTrace: false });
    }
  }
  return merged;
}

/**
 * 로그 파일 전체 파싱
 * @param {string} content - 파일 전체 내용
 * @param {object} [patternDef] - 사용할 패턴 (없으면 기본 패턴)
 * @returns {object[]}
 */
function parseLogContent(content, patternDef = DEFAULT_PATTERN) {
  const lines = content.split('\n');
  const raw = lines.map((line, i) => parseLineWithPattern(line, i + 1, patternDef)).filter(Boolean);
  return mergeMultilineEntries(raw);
}

/**
 * Elasticsearch 인덱싱용 문서 변환
 * @param {object} entry
 * @param {string} source - 'MCS_SERVICE' | 'MCS_UI'
 * @param {string} filePath
 */
function toEsDocument(entry, source, filePath) {
  return {
    '@timestamp': entry.timestamp ? new Date(entry.timestampMs).toISOString() : new Date().toISOString(),
    'log.level': entry.level,
    'log.logger': entry.logger,
    'log.logger_short': entry.loggerShort,
    'log.line': entry.lineNumber,
    'process.pid': entry.pid,
    'service.name': entry.appName || source,
    'source.file': filePath,
    'source.type': source,
    thread: entry.thread,
    message: entry.message,
    has_stack_trace: entry.hasStackTrace || false,
    raw: entry.raw,
  };
}

module.exports = {
  parseLine,
  parseLineWithPattern,
  parseLogContent,
  mergeMultilineEntries,
  toEsDocument,
  LEVEL_COLORS,
  DEFAULT_PATTERN,
  PRESET_PATTERN_2,
  BUILTIN_PATTERNS,
};
