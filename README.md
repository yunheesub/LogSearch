# MCS Log Viewer

MCS_SERVICE / MCS_UI 로그를 검색·분석하는 Electron + ELK 기반 데스크탑 앱

## 아키텍처

```
MCS_SERVICE_LOG/*.log ──┐
                        ├─► Filebeat ──► Logstash ──► Elasticsearch ◄── Electron App
MCS_UI/**/*.log ────────┘                                ▲
                                                         └─ (직접 인덱싱도 가능)
```

## 시작하기

### 1. ELK 스택 실행 (Docker 필요)

```bash
cd elk/
docker-compose up -d
# Elasticsearch: http://localhost:9200
# Kibana:        http://localhost:5601
```

### 2. Filebeat 설정 및 실행

```bash
# config/filebeat.yml 에서 로그 경로 확인 후:
filebeat -c config/filebeat.yml -e
```

### 3. Electron 앱 실행

```bash
npm install
npm start
```

### 4. 빌드 (배포용)

```bash
npm run build:mac   # macOS .dmg
npm run build:win   # Windows .exe
npm run build:all   # 둘 다
```

## 기능

| 탭 | 기능 |
|---|---|
| **검색** | Elasticsearch 기반 전문 검색, 레벨/소스/시간 필터, 집계 통계 |
| **실시간** | 로그 파일 tail -f (chokidar), 새 줄 실시간 표시 |
| **파일** | .log / .log.gz 직접 로딩, 로컬 필터, ES 인덱싱 |
| **설정** | ES 연결 설정, 로그 파싱 패턴 관리, ELK 빠른 시작 안내 |

## 로그 포맷

### 기본 지원 포맷 (Spring Boot)

Spring Boot 기본 로그 포맷을 파싱합니다:

```
# Spring Boot 3.x (ISO 8601)
2026-03-18T13:16:08.516+09:00  INFO 28315 --- [appName] [thread] com.example.Logger : 메시지

# Spring Boot 2.x (공백 구분)
2026-03-17 13:52:02.462 +09:00  INFO 18893 --- [appName] [thread] com.example.Logger : 메시지

# 타임존 없음
2024-01-18 14:21:04.028  INFO 12345 --- [thread] com.example.Logger : 메시지
```

### 커스텀 파싱 패턴

**설정 탭 > 로그 파싱 패턴** 에서 Named Capture Group 정규식으로 커스텀 패턴을 추가할 수 있습니다.

#### Named Group 규칙

| 그룹 | 필수 | 설명 |
|------|------|------|
| `(?<timestamp>...)` | 필수 | 타임스탬프 |
| `(?<level>...)` | 필수 | 로그 레벨 (TRACE/DEBUG/INFO/WARN/ERROR) |
| `(?<message>...)` | 필수 | 메시지 본문 |
| `(?<pid>...)` | 선택 | 프로세스 ID |
| `(?<thread>...)` | 선택 | 스레드명 |
| `(?<logger>...)` | 선택 | 로거 클래스명 |
| `(?<appName>...)` | 선택 | 앱 이름 |

#### 커스텀 패턴 예시

아래 형식의 로그:
```
[2026-03-23 08:48:32.689][1][main][DEBUG][com.example.Service][method:126][요청 처리 시작][sql/query.xml]
```

정규식:
```
^\[(?<timestamp>\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{3})\]\[(?<pid>\d+)\]\[(?<thread>[^\]]+)\]\[(?<level>TRACE|DEBUG|INFO|WARN|ERROR)\]\[(?<logger>[^\]]+)\]\[[^\]]*\]\[(?<message>[^\]]*)\]
```

#### 패턴 관리 방법

1. **설정** 탭으로 이동
2. **로그 파싱 패턴** 섹션에서 `+ 패턴 추가` 클릭
3. 이름과 정규식 입력
4. 실제 로그 라인을 붙여넣어 **테스트** 후 파싱 결과 확인
5. **저장** 후 라디오 버튼으로 활성 패턴 선택
6. 이후 **파일** 탭과 **실시간** 탭에서 선택된 패턴으로 파싱됨

## ELK 없이 사용

Elasticsearch 없이도 **파일** 탭과 **실시간** 탭을 사용할 수 있습니다.
- `.log` / `.log.gz` 파일 직접 열기
- 로컬 필터링 (레벨, 키워드)
- 실시간 파일 감시

## 요구사항

- Node.js 18+
- Docker (ELK 스택 실행 시)
- macOS 12+ / Windows 10+

---

## 패치 노트

### v1.1.0 (2026-03-23)

#### 신규 기능

- **커스텀 로그 파싱 패턴** — 설정 탭에 패턴 관리 섹션 추가
  - Named Capture Group 기반 정규식으로 패턴 정의
  - 패턴 추가 / 편집 / 삭제
  - 실제 로그 라인으로 파싱 결과 즉시 테스트
  - 라디오 버튼으로 활성 패턴 전환
  - 선택된 패턴이 파일 탭·실시간 탭·ES 인덱싱에 모두 적용됨
  - 패턴은 앱 재시작 후에도 유지됨 (electron-store 저장)

#### 내부 변경

- `src/logParser.js` — 기존 numbered capture group 방식에서 named capture group 방식으로 리팩토링. `parseLineWithPattern(line, lineNumber, patternDef)` 함수 추가. `DEFAULT_PATTERN` 객체 export
- `src/logWatcher.js` — `readLogFile(filePath, patternDef)` / `watchFile(filePath, onNewLine, patternDef)` 에 패턴 파라미터 추가
- `src/ipcHandlers.js` — `log:parse`, `log:watch`, `log:index` 핸들러에 `patternId` 파라미터 추가. `pattern:list`, `pattern:save`, `pattern:delete`, `pattern:setActive`, `pattern:test` IPC 핸들러 신규 추가
- `preload.js` — `listPatterns`, `savePattern`, `deletePattern`, `setActivePattern`, `testPattern` API 노출. `parseLogFile`, `watchLogFile` 시그니처에 `patternId` 파라미터 추가
- `renderer/index.html` — 설정 탭에 로그 파싱 패턴 섹션 추가
- `renderer/app.js` — 패턴 목록 렌더링, 추가/편집/삭제/테스트/활성화 UI 로직 추가
- `renderer/styles.css` — 패턴 관리 UI 스타일 추가

---

### v1.0.0 (초기 릴리즈)

- Elasticsearch 기반 로그 검색 (레벨/소스/시간 필터, 집계 통계)
- 로그 파일 직접 로딩 (.log / .log.gz)
- 실시간 파일 감시 (tail -f)
- ES 직접 인덱싱
- 다크/라이트 테마
