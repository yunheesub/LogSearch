const { Client } = require('@elastic/elasticsearch');
const { toEsDocument } = require('./logParser');

let client = null;
let connectionConfig = null;

const DEFAULT_INDEX = 'mcs-logs-*';

/**
 * Elasticsearch 연결
 */
async function connect(config = {}) {
  const {
    host = 'http://localhost:9200',
    username = '',
    password = '',
    apiKey = '',
    index = DEFAULT_INDEX,
  } = config;

  const clientConfig = { node: host };

  if (apiKey) {
    clientConfig.auth = { apiKey };
  } else if (username && password) {
    clientConfig.auth = { username, password };
  }

  const newClient = new Client(clientConfig);

  // 연결 테스트 - 실패 시 client를 변경하지 않음
  try {
    const info = await newClient.info();
    client = newClient;
    connectionConfig = { host, username, password, apiKey, index };
    return {
      connected: true,
      version: info.version?.number,
      clusterName: info.cluster_name,
    };
  } catch (err) {
    try { await newClient.close(); } catch {}
    throw err;
  }
}

/**
 * 연결 해제
 */
async function disconnect() {
  if (client) {
    await client.close();
    client = null;
    connectionConfig = null;
  }
}

/**
 * 연결 상태 확인
 */
function getStatus() {
  return { connected: !!client, config: connectionConfig };
}

/**
 * 인덱스 목록 조회
 */
async function getIndices() {
  if (!client) throw new Error('Not connected to Elasticsearch');

  const result = await client.cat.indices({ format: 'json', h: 'index,health,docs.count,store.size,creation.date' });
  return result
    .filter((i) => !i.index.startsWith('.'))
    .sort((a, b) => a.index.localeCompare(b.index));
}

/**
 * 인덱스 생성 (MCS 로그용 매핑)
 */
async function ensureIndex(index = DEFAULT_INDEX) {
  if (!client) throw new Error('Not connected');

  const exists = await client.indices.exists({ index });
  if (exists) return { created: false, index };

  await client.indices.create({
    index,
    mappings: {
      properties: {
        '@timestamp':      { type: 'date' },
        'log.level':       { type: 'keyword' },
        'log.logger':      { type: 'keyword' },
        'log.logger_short':{ type: 'keyword' },
        'log.line':        { type: 'integer' },
        'process.pid':     { type: 'integer' },
        'service.name':    { type: 'keyword' },
        'source.file':     { type: 'keyword' },
        'source.type':     { type: 'keyword' },
        thread:            { type: 'keyword' },
        message:           { type: 'text', analyzer: 'standard' },
        has_stack_trace:   { type: 'boolean' },
        raw:               { type: 'text', index: false },
      },
    },
    settings: {
      number_of_shards: 1,
      number_of_replicas: 0,
    },
  });

  return { created: true, index };
}

/**
 * 로그 엔트리 배치 인덱싱
 */
async function indexLogs(entries, source, filePath, index = DEFAULT_INDEX) {
  if (!client) throw new Error('Not connected');

  await ensureIndex(index);

  const BATCH = 500;
  let total = 0;

  for (let i = 0; i < entries.length; i += BATCH) {
    const batch = entries.slice(i, i + BATCH);
    const operations = batch.flatMap((entry) => [
      { index: { _index: index } },
      toEsDocument(entry, source, filePath),
    ]);

    const result = await client.bulk({ operations, refresh: false });
    total += batch.length;

    if (result.errors) {
      const errored = result.items.filter((i) => i.index?.error);
      console.warn(`Bulk index errors: ${errored.length}`);
    }
  }

  await client.indices.refresh({ index });
  return { indexed: total };
}

/**
 * 로그 검색
 * @param {object} params
 * @param {string} params.index
 * @param {string} params.query - 검색 텍스트
 * @param {string[]} params.levels - ['INFO','ERROR',...]
 * @param {string[]} params.sources - ['MCS_SERVICE','MCS_UI']
 * @param {string} params.from - ISO timestamp
 * @param {string} params.to - ISO timestamp
 * @param {string} params.thread
 * @param {string} params.logger
 * @param {number} params.size
 * @param {number} params.page
 * @param {string} params.sortOrder - 'asc'|'desc'
 */
async function searchLogs(params = {}) {
  if (!client) throw new Error('Not connected');

  const {
    index = DEFAULT_INDEX,
    query = '',
    levels = [],
    sources = [],
    from = null,
    to = null,
    thread = '',
    logger = '',
    size = 100,
    page = 0,
    sortOrder = 'desc',
  } = params;

  const must = [];
  const filter = [];

  // 전문 검색
  if (query) {
    must.push({
      multi_match: {
        query,
        fields: ['message', 'log.logger', 'thread'],
        type: 'best_fields',
      },
    });
  }

  // 레벨 필터
  if (levels.length > 0) {
    filter.push({ terms: { 'log.level': levels } });
  }

  // 소스 필터
  if (sources.length > 0) {
    filter.push({ terms: { 'source.type': sources } });
  }

  // 시간 범위
  if (from || to) {
    const range = {};
    if (from) range.gte = from;
    if (to) range.lte = to;
    filter.push({ range: { '@timestamp': range } });
  }

  // 스레드 필터
  if (thread) {
    filter.push({ term: { thread } });
  }

  // 로거 필터
  if (logger) {
    filter.push({ wildcard: { 'log.logger': `*${logger}*` } });
  }

  const esQuery = {
    bool: {
      must: must.length > 0 ? must : [{ match_all: {} }],
      filter,
    },
  };

  const result = await client.search({
    index,
    from: page * size,
    size,
    sort: [{ '@timestamp': sortOrder }],
    query: esQuery,
    aggs: {
      levels: { terms: { field: 'log.level', size: 10 } },
      sources: { terms: { field: 'source.type', size: 10 } },
      per_hour: {
        date_histogram: {
          field: '@timestamp',
          calendar_interval: 'hour',
          min_doc_count: 1,
        },
      },
    },
  });

  return {
    total: result.hits.total?.value ?? 0,
    hits: result.hits.hits.map((h) => ({ id: h._id, ...h._source })),
    aggregations: result.aggregations,
    page,
    size,
  };
}

/**
 * 인덱스 통계
 */
async function getIndexStats(index = DEFAULT_INDEX) {
  if (!client) throw new Error('Not connected');

  try {
    const stats = await client.indices.stats({ index });
    // wildcard(mcs-logs-*)의 경우 여러 인덱스 합산
    const allStats = Object.values(stats.indices);
    return {
      docsCount: allStats.reduce((sum, i) => sum + (i?.primaries?.docs?.count ?? 0), 0),
      storeSize: allStats.reduce((sum, i) => sum + (i?.primaries?.store?.size_in_bytes ?? 0), 0),
    };
  } catch {
    return { docsCount: 0, storeSize: 0 };
  }
}

module.exports = { connect, disconnect, getStatus, getIndices, ensureIndex, indexLogs, searchLogs, getIndexStats };
