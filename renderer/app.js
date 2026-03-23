/**
 * MCS Log Viewer - Renderer Process
 * Electron + ELK 기반 로그 뷰어
 */

'use strict';

// ─────────────────────────────────────────
// 상태 관리
// ─────────────────────────────────────────
const state = {
  // 검색 탭
  esConnected: false,
  searchPage: 0,
  searchTotal: 0,
  searchPageSize: 100,
  currentIndex: 'mcs-logs-*',

  // 파일 탭
  fileEntries: [],
  filteredEntries: [],
  selectedFilePath: null,  // 마지막으로 로드한 파일 경로
  lastFolderPath: null,    // 마지막으로 연 폴더 경로 (새로고침용)
  loadedFiles: [],

  // 스트림 탭
  streamEntries: [],
  watchingFile: null,
  streamErrorOnly: false,
  autoScroll: true,

  // 설정
  settings: {},

  // 파싱 패턴
  logPatterns: [],
  activePatternId: 'default',
  editingPatternId: null,
};

// ─────────────────────────────────────────
// DOM 헬퍼
// ─────────────────────────────────────────
const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => [...document.querySelectorAll(sel)];

function show(el)  { el?.classList.remove('hidden'); }
function hide(el)  { el?.classList.add('hidden'); }
function toggle(el, cond) { el?.classList.toggle('hidden', !cond); }
function setLoading(el, on) { el?.classList.toggle('btn-loading', on); }

function toast(msg, type = 'info', duration = 3000) {
  const t = document.createElement('div');
  t.className = `toast ${type}`;
  t.textContent = msg;
  $('#toast-container').appendChild(t);
  setTimeout(() => t.remove(), duration);
}

// ─────────────────────────────────────────
// 탭 전환
// ─────────────────────────────────────────
function switchTab(name) {
  $$('.nav-btn').forEach(b => b.classList.toggle('active', b.dataset.tab === name));
  $$('.tab-content').forEach(t => t.classList.toggle('active', t.id === `tab-${name}`));
}

$$('.nav-btn').forEach(btn => {
  if (btn.dataset.tab) btn.addEventListener('click', () => switchTab(btn.dataset.tab));
});

// ─────────────────────────────────────────
// 테마 관리
// ─────────────────────────────────────────
const FONT_FAMILY_MAP = {
  system:    "'SF Mono', 'Menlo', 'Consolas', 'Liberation Mono', monospace",
  consolas:  "'Consolas', monospace",
  cascadia:  "'Cascadia Code', 'Cascadia Mono', monospace",
  d2coding:  "'D2Coding', monospace",
  nanum:     "'NanumGothicCoding', monospace",
  jetbrains: "'JetBrains Mono', monospace",
  courier:   "'Courier New', monospace",
};

function applyFont(family = 'system', size = '13px') {
  const fontValue = FONT_FAMILY_MAP[family] || FONT_FAMILY_MAP.system;
  document.documentElement.style.setProperty('--log-font-family', fontValue);
  document.documentElement.style.setProperty('--log-font-size', size);

  const familyEl = $('#font-family');
  const sizeEl = $('#font-size');
  if (familyEl) familyEl.value = FONT_FAMILY_MAP[family] ? family : 'system';
  if (sizeEl) sizeEl.value = size;
}

function applyTheme(theme) {
  document.body.classList.toggle('light', theme === 'light');

  const icon  = $('#theme-icon');
  const label = $('#theme-label');
  if (icon)  icon.textContent  = theme === 'light' ? '🌙' : '☀️';
  if (label) label.textContent = theme === 'light' ? '다크' : '라이트';

  // 설정 탭 라디오 동기화
  $$('input[name="theme"]').forEach(r => { r.checked = r.value === theme; });
}

$('#btn-theme-toggle').addEventListener('click', async () => {
  const current = document.body.classList.contains('light') ? 'light' : 'dark';
  const next = current === 'light' ? 'dark' : 'light';
  applyTheme(next);
  await window.electronAPI.saveSettings({ theme: next });
});

$$('input[name="theme"]').forEach(r => {
  r.addEventListener('change', async (e) => {
    applyTheme(e.target.value);
    await window.electronAPI.saveSettings({ theme: e.target.value });
  });
});

// ─────────────────────────────────────────
// 컬럼 리사이즈
// ─────────────────────────────────────────
function initColumnResize(table) {
  const ths = [...table.querySelectorAll('thead th')];

  ths.forEach((th) => {
    // 마지막 컬럼은 핸들 불필요 (남은 공간 채움)
    const handle = document.createElement('div');
    handle.className = 'col-resizer';
    th.appendChild(handle);

    handle.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();

      const startX   = e.pageX;
      const startW   = th.getBoundingClientRect().width;
      handle.classList.add('is-dragging');
      document.body.classList.add('col-resizing');

      function onMouseMove(e) {
        const newW = Math.max(40, startW + (e.pageX - startX));
        th.style.width = newW + 'px';
        // 테이블 전체 너비를 실제 컬럼 합으로 맞춰서 수평 스크롤 확보
        const totalW = ths.reduce((sum, t) => sum + t.getBoundingClientRect().width, 0);
        table.style.width = totalW + 'px';
      }

      function onMouseUp() {
        handle.classList.remove('is-dragging');
        document.body.classList.remove('col-resizing');
        document.removeEventListener('mousemove', onMouseMove);
        document.removeEventListener('mouseup', onMouseUp);
      }

      document.addEventListener('mousemove', onMouseMove);
      document.addEventListener('mouseup', onMouseUp);
    });
  });
}

// ─────────────────────────────────────────
// ES 상태 표시
// ─────────────────────────────────────────
function updateEsBadge(connected) {
  state.esConnected = connected;
  const badge = $('#es-status-badge');
  badge.className = `es-badge ${connected ? 'connected' : 'disconnected'}`;
  badge.querySelector('.badge-text').textContent = connected ? 'ES 연결됨' : 'ES 미연결';
}

// ─────────────────────────────────────────
// 설정 로드
// ─────────────────────────────────────────
async function loadSettings() {
  const s = await window.electronAPI.getSettings();
  state.settings = s;
  state.searchPageSize = s.pageSize || 100;
  state.currentIndex = s.esConfig?.index || 'mcs-logs-*';

  if (s.esConfig) {
    $('#es-host').value     = s.esConfig.host     || 'http://localhost:9200';
    $('#es-username').value = s.esConfig.username || '';
    $('#es-password').value = s.esConfig.password || '';
    $('#es-apikey').value   = s.esConfig.apiKey   || '';
    $('#es-index').value    = s.esConfig.index    || 'mcs-logs-*';
  }
  $('#page-size').value = s.pageSize || 100;
  $('#index-select').value = state.currentIndex;

  // 마지막으로 열었던 파일/폴더 경로 복원 (새로고침 버튼에서 사용)
  if (s.lastLogDir)  state.lastFolderPath   = s.lastLogDir;
  if (s.lastLogFile) state.selectedFilePath = s.lastLogFile;

  // 저장된 테마 적용
  applyTheme(s.theme || 'dark');

  // 저장된 폰트 적용
  applyFont(s.fontFamily || 'system', s.fontSize || '13px');

  // 패턴 로딩
  if (s.logPatterns) {
    state.logPatterns = s.logPatterns;
    state.activePatternId = s.activePatternId || 'default';
    renderPatternList();
  }
}

// ─────────────────────────────────────────
// ═════════ 설정 탭 ═════════
// ─────────────────────────────────────────
$('#btn-es-connect').addEventListener('click', async () => {
  const config = {
    host:     $('#es-host').value.trim(),
    username: $('#es-username').value.trim(),
    password: $('#es-password').value.trim(),
    apiKey:   $('#es-apikey').value.trim(),
    index:    $('#es-index').value.trim() || 'mcs-logs-*',
  };

  const result = document.getElementById('es-connect-result');
  result.textContent = '연결 중...';
  result.className = 'form-result';

  setLoading($('#btn-es-connect'), true);
  $('#btn-es-disconnect').disabled = true;

  const res = await window.electronAPI.esConnect(config);

  setLoading($('#btn-es-connect'), false);
  $('#btn-es-disconnect').disabled = false;

  if (res.success) {
    result.textContent = `✓ 연결 성공 (ES ${res.version}, ${res.clusterName})`;
    result.className = 'form-result success';
    updateEsBadge(true);
    state.currentIndex = config.index;
    refreshIndices();
    toast('Elasticsearch 연결 성공', 'success');
  } else {
    result.textContent = `✕ ${res.error}`;
    result.className = 'form-result error';
    updateEsBadge(false);
    toast(`연결 실패: ${res.error}`, 'error');
  }
});

$('#btn-es-disconnect').addEventListener('click', async () => {
  await window.electronAPI.esDisconnect();
  updateEsBadge(false);
  const r = $('#es-connect-result');
  r.textContent = '연결 해제됨';
  r.className = 'form-result';
  toast('연결 해제', 'info');
});

$('#btn-save-settings').addEventListener('click', async () => {
  const fontFamily = $('#font-family').value;
  const fontSize = $('#font-size').value;
  const settings = {
    pageSize: parseInt($('#page-size').value, 10),
    fontFamily,
    fontSize,
  };
  applyFont(fontFamily, fontSize);
  await window.electronAPI.saveSettings(settings);
  state.searchPageSize = settings.pageSize;
  const r = $('#settings-result');
  r.textContent = '저장됨';
  r.className = 'form-result success';
  setTimeout(() => r.textContent = '', 2000);
});

$('#btn-open-kibana').addEventListener('click', () => {
  window.electronAPI.openExternal('http://localhost:5601');
});

// ─────────────────────────────────────────
// ═════════ 로그 파싱 패턴 관리 ═════════
// ─────────────────────────────────────────

function renderPatternList() {
  const container = $('#pattern-list');
  if (!container) return;

  container.innerHTML = state.logPatterns.map(p => `
    <div class="pattern-item ${p.id === state.activePatternId ? 'active' : ''}">
      <label class="pattern-item-main">
        <input type="radio" name="active-pattern" value="${p.id}"
          ${p.id === state.activePatternId ? 'checked' : ''} />
        <span class="pattern-item-name">${escapeHtml(p.name)}</span>
        ${p.isDefault ? '<span class="pattern-badge">기본</span>' : ''}
      </label>
      <div class="pattern-item-actions">
        <button class="btn btn-xs btn-outline" data-action="expand-pattern" data-id="${p.id}">정규식 보기</button>
        ${!p.isDefault ? `<button class="btn btn-xs btn-outline" data-action="edit-pattern" data-id="${p.id}">편집</button>` : ''}
        ${!p.isDefault ? `<button class="btn btn-xs btn-danger" data-action="delete-pattern" data-id="${p.id}">삭제</button>` : ''}
      </div>
      <div class="pattern-regex-preview hidden" id="preview-${p.id}">
        <code>${escapeHtml(p.regex)}</code>
      </div>
    </div>
  `).join('');

  // 라디오 버튼 - 활성 패턴 변경
  container.querySelectorAll('input[name="active-pattern"]').forEach(radio => {
    radio.addEventListener('change', async (e) => {
      const id = e.target.value;
      const res = await window.electronAPI.setActivePattern(id);
      if (res.success) {
        state.activePatternId = id;
        renderPatternList();
        toast(`패턴 변경: ${state.logPatterns.find(p => p.id === id)?.name}`, 'success');
      }
    });
  });

  // 정규식 보기 토글
  container.querySelectorAll('[data-action="expand-pattern"]').forEach(btn => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.id;
      const preview = $(`#preview-${id}`);
      const isHidden = preview.classList.contains('hidden');
      preview.classList.toggle('hidden', !isHidden);
      btn.textContent = isHidden ? '정규식 숨기기' : '정규식 보기';
    });
  });

  // 편집
  container.querySelectorAll('[data-action="edit-pattern"]').forEach(btn => {
    btn.addEventListener('click', () => {
      const p = state.logPatterns.find(x => x.id === btn.dataset.id);
      if (!p) return;
      state.editingPatternId = p.id;
      $('#pattern-name').value = p.name;
      $('#pattern-regex').value = p.regex;
      $('#pattern-test-input').value = '';
      hide($('#pattern-test-result'));
      show($('#pattern-form'));
      hide($('#pattern-add-action'));
    });
  });

  // 삭제
  container.querySelectorAll('[data-action="delete-pattern"]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const id = btn.dataset.id;
      const p = state.logPatterns.find(x => x.id === id);
      if (!confirm(`"${p?.name}" 패턴을 삭제하시겠습니까?`)) return;
      const res = await window.electronAPI.deletePattern(id);
      if (res.success) {
        state.logPatterns = res.patterns;
        if (state.activePatternId === id) state.activePatternId = 'default';
        renderPatternList();
        toast('패턴 삭제됨', 'info');
      } else {
        toast(res.error, 'error');
      }
    });
  });
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// 패턴 추가 버튼
$('#btn-pattern-add').addEventListener('click', () => {
  state.editingPatternId = null;
  $('#pattern-name').value = '';
  $('#pattern-regex').value = '';
  $('#pattern-test-input').value = '';
  hide($('#pattern-test-result'));
  show($('#pattern-form'));
  hide($('#pattern-add-action'));
});

// 패턴 취소 버튼
$('#btn-pattern-cancel').addEventListener('click', () => {
  hide($('#pattern-form'));
  show($('#pattern-add-action'));
  $('#pattern-form-result').textContent = '';
});

// 패턴 테스트 버튼
$('#btn-pattern-test').addEventListener('click', async () => {
  const regex = $('#pattern-regex').value.trim();
  const sampleLine = $('#pattern-test-input').value.trim();
  const resultEl = $('#pattern-test-result');

  if (!regex) { toast('정규식을 입력하세요', 'error'); return; }
  if (!sampleLine) { toast('테스트할 로그 라인을 입력하세요', 'error'); return; }

  const res = await window.electronAPI.testPattern({ regex, sampleLine });
  show(resultEl);

  if (!res.success) {
    resultEl.className = 'pattern-test-result error';
    resultEl.innerHTML = `<strong>오류:</strong> ${escapeHtml(res.error)}`;
    return;
  }

  const e = res.entry;
  if (e.level === 'CONTINUATION') {
    resultEl.className = 'pattern-test-result warn';
    resultEl.innerHTML = `<strong>파싱 실패</strong> — 패턴이 로그 라인과 일치하지 않습니다.<br>
      Named Group (timestamp, level, message)이 포함되어 있는지 확인하세요.`;
  } else {
    resultEl.className = 'pattern-test-result success';
    resultEl.innerHTML = `
      <strong>파싱 성공</strong>
      <table class="parse-result-table">
        <tr><td>timestamp</td><td>${escapeHtml(e.timestamp || '-')}</td></tr>
        <tr><td>level</td><td>${escapeHtml(e.level)}</td></tr>
        <tr><td>pid</td><td>${escapeHtml(String(e.pid ?? '-'))}</td></tr>
        <tr><td>thread</td><td>${escapeHtml(e.thread || '-')}</td></tr>
        <tr><td>logger</td><td>${escapeHtml(e.logger || '-')}</td></tr>
        <tr><td>message</td><td>${escapeHtml(e.message || '-')}</td></tr>
      </table>`;
  }
});

// 패턴 저장 버튼
$('#btn-pattern-save').addEventListener('click', async () => {
  const name = $('#pattern-name').value.trim();
  const regex = $('#pattern-regex').value.trim();
  const resultEl = $('#pattern-form-result');

  if (!name) { toast('패턴 이름을 입력하세요', 'error'); return; }
  if (!regex) { toast('정규식을 입력하세요', 'error'); return; }

  const pattern = {
    id: state.editingPatternId || '',
    name,
    regex,
    isDefault: false,
  };

  const res = await window.electronAPI.savePattern(pattern);
  if (res.success) {
    state.logPatterns = res.patterns;
    renderPatternList();
    hide($('#pattern-form'));
    show($('#pattern-add-action'));
    resultEl.textContent = '';
    toast('패턴 저장됨', 'success');
  } else {
    resultEl.textContent = res.error;
    resultEl.className = 'form-result error';
  }
});

// ─────────────────────────────────────────
// ═════════ 검색 탭 ═════════
// ─────────────────────────────────────────
async function refreshIndices() {
  const res = await window.electronAPI.esGetIndices();
  if (!res.success) return;

  const sel = $('#index-select');
  sel.innerHTML = '';

  // mcs-logs-YYYY.MM.dd 형태의 날짜 인덱스가 있으면 와일드카드 옵션 추가
  const mcsIndices = res.indices.filter(i => i.index.startsWith('mcs-logs-'));
  if (mcsIndices.length > 0) {
    const totalDocs = mcsIndices.reduce((sum, i) => sum + parseInt(i['docs.count'] || 0, 10), 0);
    const opt = document.createElement('option');
    opt.value = 'mcs-logs-*';
    opt.textContent = `mcs-logs-* (전체 ${mcsIndices.length}일, ${totalDocs.toLocaleString()}건)`;
    sel.appendChild(opt);
  }

  res.indices.forEach(idx => {
    const opt = document.createElement('option');
    opt.value = idx.index;
    opt.textContent = `${idx.index} (${idx['docs.count'] || 0})`;
    sel.appendChild(opt);
  });

  if (sel.querySelector(`option[value="${state.currentIndex}"]`)) {
    sel.value = state.currentIndex;
  } else if (mcsIndices.length > 0) {
    sel.value = 'mcs-logs-*';
    state.currentIndex = 'mcs-logs-*';
  } else if (res.indices.length > 0) {
    sel.value = res.indices[0].index;
    state.currentIndex = res.indices[0].index;
  }
}

$('#index-select').addEventListener('change', (e) => {
  state.currentIndex = e.target.value;
});

$('#time-range').addEventListener('change', (e) => {
  toggle($('#custom-time-range'), e.target.value === 'custom');
});

function getTimeRange() {
  const v = $('#time-range').value;
  if (!v || v === 'custom') {
    return {
      from: v === 'custom' ? $('#time-from').value || null : null,
      to:   v === 'custom' ? $('#time-to').value   || null : null,
    };
  }
  const units = { m: 'minutes', h: 'hours', d: 'days' };
  const match = v.match(/^(\d+)([mhd])$/);
  if (!match) return { from: null, to: null };
  const [, n, unit] = match;
  const ms = { m: 60000, h: 3600000, d: 86400000 }[unit];
  return {
    from: new Date(Date.now() - parseInt(n) * ms).toISOString(),
    to: null,
  };
}

async function doSearch(page = 0) {
  if (!state.esConnected) {
    toast('Elasticsearch에 먼저 연결하세요', 'error');
    switchTab('settings');
    return;
  }

  const searchBtns = [$('#btn-search'), $('#btn-refresh-search'), $('#btn-prev'), $('#btn-next')];
  searchBtns.forEach(b => setLoading(b, true));
  $('#log-table-container').classList.add('is-loading');

  const query   = $('#search-query').value.trim();
  const levels  = $$('.level-cb:checked').map(el => el.value);
  const sources = $$('.source-cb:checked').map(el => el.value);
  const { from, to } = getTimeRange();

  const params = {
    index: state.currentIndex,
    query, levels, sources, from, to,
    sortOrder: 'desc', // 항상 최신순 고정
    size: state.searchPageSize,
    page,
  };

  try {
    const res = await window.electronAPI.esSearch(params);
    if (!res.success) {
      toast(`검색 실패: ${res.error}`, 'error');
      return;
    }

    state.searchPage  = page;
    state.searchTotal = res.total;

    renderSearchResults(res);
  } finally {
    searchBtns.forEach(b => setLoading(b, false));
    $('#log-table-container').classList.remove('is-loading');
  }
}

function renderSearchResults(res) {
  const tbody = $('#log-tbody');
  const table = $('#log-table');
  const empty = $('#log-empty');
  const stats = $('#search-stats');
  const pagination = $('#pagination');

  tbody.innerHTML = '';

  if (res.hits.length === 0) {
    hide(table); show(empty);
    hide(stats); hide(pagination);
    return;
  }

  show(table); hide(empty);
  show(stats); show(pagination);

  // 통계
  $('#stat-total').textContent = `총 ${res.total.toLocaleString()}건`;
  const levelAgg = res.aggregations?.levels?.buckets || [];
  $('#level-agg').innerHTML = levelAgg.map(b =>
    `<span class="agg-badge level-${b.key}" style="background:var(--${b.key.toLowerCase()}20,rgba(255,255,255,.05));color:var(--${b.key.toLowerCase()})">
      ${b.key}: ${b.doc_count.toLocaleString()}
    </span>`
  ).join('');

  // 페이지네이션
  const totalPages = Math.ceil(res.total / state.searchPageSize);
  const cur = state.searchPage + 1;
  $('#page-info').textContent = `${cur} / ${totalPages} 페이지`;
  $('#btn-prev').disabled = state.searchPage === 0;
  $('#btn-next').disabled = state.searchPage >= totalPages - 1;

  // 로그 행
  res.hits.forEach(hit => {
    const tr = document.createElement('tr');
    tr.className = `level-${hit['log.level'] || ''}`;
    tr.innerHTML = `
      <td class="timestamp-cell">${hit['@timestamp'] ? formatTs(hit['@timestamp']) : '-'}</td>
      <td><span class="level-chip level-${hit['log.level']}">${hit['log.level'] || '-'}</span></td>
      <td class="thread-cell">${esc(hit['source.type'] || '-')}</td>
      <td class="thread-cell">${esc(hit.thread || '-')}</td>
      <td class="logger-cell" title="${esc(hit['log.logger'] || '')}">${esc(hit['log.logger_short'] || hit['log.logger'] || '-')}</td>
      <td title="${esc(hit.message || '')}">${esc(truncate(hit.message || '', 200))}</td>
    `;
    tr.addEventListener('click', () => showDetailModal(hit));
    tbody.appendChild(tr);
  });
}

$('#btn-search').addEventListener('click', () => doSearch(0));
$('#search-query').addEventListener('keydown', e => { if (e.key === 'Enter') doSearch(0); });
$('#btn-refresh-search').addEventListener('click', () => doSearch(state.searchPage));
$('#btn-prev').addEventListener('click', () => doSearch(state.searchPage - 1));
$('#btn-next').addEventListener('click', () => doSearch(state.searchPage + 1));

// ─────────────────────────────────────────
// ═════════ 파일 탭 ═════════
// ─────────────────────────────────────────
let allFileEntries = [];
let fileVisibleEntries = [];  // 역순 정렬된 표시용 항목
let fileRenderedCount = 0;    // 현재까지 렌더링된 항목 수
const FILE_PAGE_SIZE = 500;   // 한 번에 렌더링할 항목 수

// 파일 탭 스크롤 리스너 (최초 1회만 등록)
(function setupFileInfiniteScroll() {
  const container = document.getElementById('file-log-container');
  if (!container) return;
  container.addEventListener('scroll', () => {
    if (fileRenderedCount >= fileVisibleEntries.length) return;
    const { scrollTop, scrollHeight, clientHeight } = container;
    if (scrollHeight - scrollTop - clientHeight < 300) {
      appendFileRows();
    }
  });
})();

// 새로고침: 마지막으로 열었던 파일/폴더 재로드
async function refreshFiles() {
  const hasFolder = !!state.lastFolderPath;
  const hasFile   = !!state.selectedFilePath;

  if (!hasFolder && !hasFile) {
    toast('이전에 열어본 파일이 없습니다', 'info');
    return;
  }

  setLoading($('#btn-refresh-files'), true);

  try {
    // 폴더가 있으면 파일 목록 갱신
    if (hasFolder) {
      const res = await window.electronAPI.getFilesFromDir(state.lastFolderPath);
      if (res.success && res.files.length > 0) {
        state.loadedFiles = res.files;
        renderFileList(res.files);
        $$('.file-chip').forEach(c =>
          c.classList.toggle('active', c.dataset.path === state.selectedFilePath)
        );
      }
    }

    // 파일 재로드
    if (hasFile) {
      await loadFileIntoTab(state.selectedFilePath);
      toast('새로고침 완료', 'success');
    } else if (hasFolder && state.loadedFiles.length > 0) {
      await loadFileIntoTab(state.loadedFiles[0].path);
      toast('새로고침 완료', 'success');
    }
  } finally {
    setLoading($('#btn-refresh-files'), false);
  }
}

$('#btn-refresh-files').addEventListener('click', refreshFiles);

$('#btn-open-file').addEventListener('click', async () => {
  setLoading($('#btn-open-file'), true);
  const res = await window.electronAPI.openLogFile();
  setLoading($('#btn-open-file'), false);
  if (res.canceled) return;
  for (const fp of res.filePaths) {
    await loadFileIntoTab(fp);
  }
});

$('#btn-open-folder').addEventListener('click', async () => {
  setLoading($('#btn-open-folder'), true);
  const res = await window.electronAPI.openLogFolder();
  setLoading($('#btn-open-folder'), false);
  if (res.canceled) return;

  state.lastFolderPath = res.dirPath;
  state.loadedFiles = res.files;
  renderFileList(res.files);
  if (res.files.length > 0) {
    await loadFileIntoTab(res.files[0].path);
  }
});

function renderFileList(files) {
  const container = $('#file-list');
  container.innerHTML = '';
  show(container);

  files.forEach(f => {
    const chip = document.createElement('div');
    chip.className = 'file-chip';
    chip.dataset.path = f.path;
    chip.innerHTML = `
      <span>${f.name}</span>
      <span class="file-chip-size">${f.sizeHuman}</span>
      ${f.isGz ? '<span class="file-chip-gz">gz</span>' : ''}
    `;
    chip.addEventListener('click', () => {
      $$('.file-chip').forEach(c => c.classList.remove('active'));
      chip.classList.add('active');
      loadFileIntoTab(f.path);
    });
    container.appendChild(chip);
  });
}

async function loadFileIntoTab(filePath) {
  state.selectedFilePath = filePath;
  window.electronAPI.saveSettings({ lastLogFile: filePath });

  // 해당 파일 칩에 로딩 표시
  $$('.file-chip').forEach(c => c.classList.toggle('chip-loading', c.dataset.path === filePath));
  $('#file-log-container').classList.add('is-loading');

  try {
    const res = await window.electronAPI.parseLogFile(filePath, state.activePatternId);
    if (!res.success) {
      toast(`파일 로드 실패: ${res.error}`, 'error');
      return;
    }

    allFileEntries = res.entries;
    show($('#file-search-bar'));
    $('#btn-index-to-es').disabled = false;
    applyFileFilter();
    toast(`로드 완료: ${res.total.toLocaleString()}건`, 'success');
  } finally {
    $$('.file-chip').forEach(c => c.classList.remove('chip-loading'));
    $('#file-log-container').classList.remove('is-loading');
  }
}

function applyFileFilter() {
  const query = $('#file-search-query').value.toLowerCase();
  const levels = $$('.file-level-cb:checked').map(el => el.value);

  state.filteredEntries = allFileEntries.filter(e => {
    if (e.level === 'CONTINUATION') return false;
    if (!levels.includes(e.level)) return false;
    if (query && !e.message?.toLowerCase().includes(query) &&
        !e.logger?.toLowerCase().includes(query) &&
        !e.thread?.toLowerCase().includes(query)) return false;
    return true;
  });

  renderFileTable(state.filteredEntries);
  $('#file-stats').textContent = `${state.filteredEntries.length.toLocaleString()} / ${allFileEntries.length.toLocaleString()}건`;
}

function renderFileTable(entries) {
  const tbody = $('#file-log-tbody');
  const table = $('#file-log-table');
  const empty = $('#file-empty');

  tbody.innerHTML = '';
  fileVisibleEntries = [...entries].reverse();
  fileRenderedCount = 0;

  if (entries.length === 0) {
    hide(table); show(empty);
    return;
  }
  show(table); hide(empty);

  appendFileRows();
}

function appendFileRows() {
  const tbody = $('#file-log-tbody');

  // 기존 sentinel 제거
  const sentinel = document.getElementById('file-scroll-sentinel');
  if (sentinel) sentinel.remove();

  const end = Math.min(fileRenderedCount + FILE_PAGE_SIZE, fileVisibleEntries.length);
  const fragment = document.createDocumentFragment();

  for (let i = fileRenderedCount; i < end; i++) {
    const entry = fileVisibleEntries[i];
    const tr = document.createElement('tr');
    tr.className = `level-${entry.level}`;
    tr.innerHTML = `
      <td style="color:var(--text-muted)">${entry.lineNumber}</td>
      <td class="timestamp-cell">${entry.timestamp ? formatTs(entry.timestamp) : '-'}</td>
      <td><span class="level-chip level-${entry.level}">${entry.level}</span></td>
      <td class="thread-cell">${esc(entry.thread || '-')}</td>
      <td class="logger-cell" title="${esc(entry.logger || '')}">${esc(entry.loggerShort || entry.logger || '-')}</td>
      <td title="${esc(entry.message || '')}">${esc(truncate(entry.message || '', 200))}</td>
    `;
    tr.addEventListener('click', () => showDetailModal(entry));
    fragment.appendChild(tr);
  }

  fileRenderedCount = end;
  tbody.appendChild(fragment);

  // 아직 남은 항목이 있으면 sentinel 추가
  if (fileRenderedCount < fileVisibleEntries.length) {
    const tr = document.createElement('tr');
    tr.id = 'file-scroll-sentinel';
    tr.innerHTML = `<td colspan="6" style="text-align:center;color:var(--text-muted);padding:10px;font-size:11px;cursor:default">
      ↓ ${(fileVisibleEntries.length - fileRenderedCount).toLocaleString()}건 더 있습니다 — 스크롤하여 더 보기
    </td>`;
    tbody.appendChild(tr);
  }
}

$('#file-search-query').addEventListener('input', applyFileFilter);
$$('.file-level-cb').forEach(cb => cb.addEventListener('change', applyFileFilter));

$('#btn-index-to-es').addEventListener('click', async () => {
  if (!state.esConnected) {
    toast('먼저 Elasticsearch에 연결하세요', 'error');
    switchTab('settings');
    return;
  }
  if (!state.selectedFilePath) return;

  const source = state.selectedFilePath.includes('MCS_UI') ? 'MCS_UI' : 'MCS_SERVICE';
  setLoading($('#btn-index-to-es'), true);

  try {
    const res = await window.electronAPI.indexLogFile({
      filePath: state.selectedFilePath,
      source,
      index: state.currentIndex,
    });

    if (res.success) {
      toast(`인덱싱 완료: ${res.indexed.toLocaleString()}건`, 'success');
    } else {
      toast(`인덱싱 실패: ${res.error}`, 'error');
    }
  } finally {
    setLoading($('#btn-index-to-es'), false);
  }
});

// ─────────────────────────────────────────
// ═════════ 스트림 탭 ═════════
// ─────────────────────────────────────────
$('#btn-open-watch-file').addEventListener('click', async () => {
  setLoading($('#btn-open-watch-file'), true);
  const res = await window.electronAPI.openLogFile();
  if (res.canceled || !res.filePaths.length) {
    setLoading($('#btn-open-watch-file'), false);
    return;
  }
  const fp = res.filePaths[0];
  await startWatching(fp);
  setLoading($('#btn-open-watch-file'), false);
});

async function startWatching(filePath) {
  if (state.watchingFile) {
    await window.electronAPI.unwatchLogFile(state.watchingFile);
    window.electronAPI.offLogLine();
  }

  state.watchingFile = filePath;
  state.streamEntries = [];

  const streamLog = $('#stream-log');
  streamLog.innerHTML = '';
  show(streamLog);
  hide($('#stream-empty'));
  show($('#stream-info-bar'));
  $('#stream-file-path').textContent = filePath;
  $('#stream-count').textContent = '0 줄';

  window.electronAPI.onLogLine((data) => {
    if (data.filePath !== state.watchingFile) return;
    const entry = data.entry;

    if (state.streamErrorOnly && entry.level !== 'ERROR') return;

    state.streamEntries.push(entry);
    $('#stream-count').textContent = `${state.streamEntries.length} 줄`;

    appendStreamLine(entry);

    if (state.autoScroll) {
      $('#stream-log-container').scrollTop = 0; // 최신 로그가 상단이므로 top으로 스크롤
    }
  });

  const res = await window.electronAPI.watchLogFile(filePath, state.activePatternId);
  if (!res.success) {
    toast(`감시 실패: ${res.error}`, 'error');
    return;
  }
  toast(`감시 시작: ${filePath.split(/[/\\]/).pop()}`, 'success');
}

function appendStreamLine(entry) {
  const streamLog = $('#stream-log');
  const line = document.createElement('div');
  line.className = `stream-line level-${entry.level}`;
  line.innerHTML = `
    <span class="stream-ts">${entry.timestamp ? entry.timestamp.substring(0, 19) : '--:--:--'}</span>
    <span class="stream-level level-${entry.level}">${entry.level}</span>
    <span class="stream-msg">${esc(truncate(entry.message || '', 300))}</span>
  `;
  line.addEventListener('click', () => showDetailModal(entry));
  // 최신 로그를 상단에 prepend
  streamLog.insertBefore(line, streamLog.firstChild);

  // 최대 1000줄 유지 — 오래된 것(하단)부터 제거
  while (streamLog.children.length > 1000) {
    streamLog.removeChild(streamLog.lastChild);
  }
}

$('#btn-stop-watch').addEventListener('click', async () => {
  if (state.watchingFile) {
    await window.electronAPI.unwatchLogFile(state.watchingFile);
    window.electronAPI.offLogLine();
    state.watchingFile = null;
  }
  hide($('#stream-info-bar'));
  toast('감시 중지', 'info');
});

$('#btn-clear-stream').addEventListener('click', () => {
  $('#stream-log').innerHTML = '';
  state.streamEntries = [];
  $('#stream-count').textContent = '0 줄';
});

$('#toggle-autoscroll').addEventListener('change', (e) => {
  state.autoScroll = e.target.checked;
});

$('#toggle-stream-errors-only').addEventListener('change', (e) => {
  state.streamErrorOnly = e.target.checked;
});

// ─────────────────────────────────────────
// 로그 상세 모달
// ─────────────────────────────────────────
function showDetailModal(entry) {
  const modal = $('#log-detail-modal');
  const body = $('#modal-body');

  const fields = [
    ['시간',   entry['@timestamp'] || entry.timestamp || '-'],
    ['레벨',   entry['log.level'] || entry.level || '-'],
    ['소스',   entry['source.type'] || entry.appName || '-'],
    ['PID',    entry['process.pid'] || entry.pid || '-'],
    ['스레드', entry.thread || '-'],
    ['로거',   entry['log.logger'] || entry.logger || '-'],
    ['파일',   entry['source.file'] || entry.filePath || '-'],
  ];

  body.innerHTML = `
    <div>
      ${fields.map(([k, v]) => `
        <div class="detail-row">
          <span class="detail-key">${k}</span>
          <span class="detail-val">${esc(String(v))}</span>
        </div>
      `).join('')}
    </div>
    <div class="detail-message ${(entry['log.level'] || entry.level) === 'ERROR' ? 'has-error' : ''}"
         title="더블클릭으로 전체 선택">${esc(entry.message || entry.raw || '')}</div>
  `;

  // 더블클릭 시 메시지 박스 전체 텍스트 선택
  const msgBox = body.querySelector('.detail-message');
  if (msgBox) {
    msgBox.addEventListener('dblclick', () => {
      const selection = window.getSelection();
      const range = document.createRange();
      range.selectNodeContents(msgBox);
      selection.removeAllRanges();
      selection.addRange(range);
    });
  }

  show(modal);
}

$('#modal-close').addEventListener('click', () => hide($('#log-detail-modal')));
$('#modal-backdrop').addEventListener('click', () => hide($('#log-detail-modal')));
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') hide($('#log-detail-modal'));
});

// ─────────────────────────────────────────
// 유틸
// ─────────────────────────────────────────
function esc(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function truncate(str, max) {
  return str.length > max ? str.substring(0, max) + '…' : str;
}

function formatTs(ts) {
  try {
    return new Date(ts).toLocaleString('ko-KR', {
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
      hour12: false,
    });
  } catch {
    return ts;
  }
}

// ─────────────────────────────────────────
// 초기화
// ─────────────────────────────────────────
(async function init() {
  await loadSettings();

  // 컬럼 리사이즈 초기화
  initColumnResize($('#log-table'));
  initColumnResize($('#file-log-table'));

  // 현재 ES 연결 상태 확인
  try {
    const status = await window.electronAPI.esGetStatus();
    updateEsBadge(status.connected);
    if (status.connected) {
      refreshIndices();
    } else {
      // 자동 연결 시도 (저장된 설정 또는 기본값 localhost:9200)
      const cfg = state.settings.esConfig || {};
      const autoConfig = {
        host:     cfg.host     || 'http://localhost:9200',
        username: cfg.username || '',
        password: cfg.password || '',
        apiKey:   cfg.apiKey   || '',
        index:    cfg.index    || 'mcs-logs-*',
      };
      toast('Elasticsearch 자동 연결 시도 중...', 'info', 2000);
      const res = await window.electronAPI.esConnect(autoConfig);
      if (res.success) {
        updateEsBadge(true);
        refreshIndices();
        toast(`ES 연결 완료 (v${res.version})`, 'success');
      } else {
        toast(`ES 자동 연결 실패: ${res.error}`, 'error', 5000);
      }
    }
  } catch (err) {
    console.error('ES 초기화 오류:', err);
    updateEsBadge(false);
  }
})();
