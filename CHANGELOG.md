# Changelog

## 2026-03-23

### 파일 탭 — 무한 스크롤
- 기존 2,000건 제한 + "ES 인덱싱 후 검색하세요" 메시지 제거
- 500건씩 배치 렌더링 후 스크롤 끝에 도달하면 자동으로 다음 배치 로드
- 필터·파일 변경 시 스크롤 상태 초기화

### 실시간 탭 — 파일 감시 안정화
- chokidar `usePolling: false` → `usePolling: true`, `interval: 250ms` 로 변경
  - macOS FSEvents + JVM(Spring Boot) 조합에서 이벤트 누락·지연 문제 해결
- `disableGlobbing: true` 추가 (파일 경로 glob 오해석 방지)
- 스택 트레이스(CONTINUATION 라인) 무시 → 이전 엔트리에 병합 후 방출하도록 개선

### 설정 — 폰트 설정 추가
- 폰트 패밀리 선택: 시스템 기본 / Consolas / Cascadia Code / D2Coding / 나눔고딕코딩 / JetBrains Mono / Courier New
- 폰트 크기 선택: 11px ~ 16px (기본 13px)
- 설정 저장 시 즉시 적용, 재시작 후에도 유지

### CSS — 폰트 크기 변수화
- `body` 및 로그 테이블 셀(`th`, `td`, `.timestamp-cell`, `.thread-cell`, `.logger-cell`, `.stream-ts`)의 하드코딩된 `font-size`를 `var(--log-font-size)` 로 통일
- 폰트 크기 설정 변경이 테이블 전체에 즉시 반영되도록 수정

### UI — 사이드바 조정
- 사이드바 너비: 64px → 68px
- 탭 아이콘 크기: 18px → 19px
- 탭 라벨 크기: 9px → 10px
- 로고 아이콘 크기: 22px → 23px
- 로고 텍스트: `MCS Log Viewer` → `Log Viewer`
