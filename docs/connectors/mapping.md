# AMS 커넥터 매핑 사양 (`MemoryRecord` → 네이티브 저장소)

이 문서는 **Agentic Memory Standard (AMS)** 의 `MemoryRecord` 데이터 모델과 관련 거버넌스 객체(`grants`, `exposures`)를 네 가지 외부 저장소/지식 도구(**Obsidian Vault**, **Notion**, **EdgeEver**, **Google Drive**)의 네이티브 구조에 매핑하기 위한 설계 사양이다.

> **문서 범위:** 본 문서는 매핑 규격, 암호문/평문 선택 기준, 삭제 전파 가능성, 충돌 해결 정책을 정의하는 **설계 사양서**이며, 커넥터 코드 구현은 포함하지 않는다.

---

## 1. 기준 `MemoryRecord` 모델 및 AMS 프로파일

본 저장소의 `Provider` 구현([`src/store.mjs`](../../src/store.mjs), [`src/drivers/interface.mjs`](../../src/drivers/interface.mjs))과 AMS 표준 개념 모델을 기준으로 매핑 대상 필드를 다음과 같이 정의한다.

### 1.1 AMS 프로파일 요약

| 프로파일 | 저장 페이로드 | 서버/저장소 측 열람·검색 | 필수 조건 |
|---|---|---|---|
| **AMS-Sealed** | 암호문(`ciphertext`) 전용, 평문 거부 | 불가 (클라이언트 측 복호화·검색) | 클라이언트 로컬 키 보관 (Zero-Knowledge) |
| **AMS-Connected-Share** | 수신자용 재암호화 암호문(`ciphertext`) 전용 | 불가 (공유 열람 시 `share-read` 노출 로그 기록) | 활성 `share` 타입 `DisclosureGrant` |
| **AMS-Connected-Assist** | 평문(`content`) 허용 (Opt-in) | 가능 (저장소/서버 측 검색·요약·에이전트 처리) | 활성 `assist` 타입 `DisclosureGrant` + `assist-write` 노출 로그 기록 |

### 1.2 매핑 대상 필드 정의

| `MemoryRecord` 필드 | 저장소 구현(`src/store.mjs`) 대응 | 설명 |
|---|---|---|
| **`id`** | `id` (UUID), 보조 엔벨로프 `owner`, `type`, `created_at` | 레코드 전역 고유 식별자. 기존 ID는 덮어쓰지 않고 불변(append-only) 식별자로 취급한다. |
| **`provenance`** | `provenance` (`{ source, ... }`), 계보 `derived_from[]` | 기억의 출처(작성 주체, 도구, 세션, 증거 참조)와 파생 원본 레코드 ID 목록(`derived_from`). **Sealed 모드에서는 `provenance`에 민감 PII를 넣지 않는다.** |
| **`supersession`** | `supersedes` (`id \| null`), `status` (`active \| superseded \| forgotten`) | 기존 레코드를 대체하는 불변 버전 체인. 수정 시 새 `id`를 발급하고 `supersedes`로 이전 레코드를 가리키며, 이전 레코드는 `superseded`로 전이한다. |
| **`sensitivity`** | 표준 분류 메타데이터 + `profile` (`sealed \| share \| assist`) | 민감도 등급(예: `public`, `internal`, `confidential`, `restricted`). 저장 계층에서는 `profile` 선택과 평문 저장 허용 여부를 결정하는 정책 기준으로 동작한다. |
| **`payload/ciphertext`** | `content` (평문) / `ciphertext` (암호문, 예: `base64url(iv \|\| ct \|\| tag)`) | 실제 메모리 본문. `sealed`/`share`는 `content: null`과 `ciphertext` 필수, `assist`는 `content` 필수. |
| **`grants`** | `ams_grants` (`id`, `owner`, `kind`, `grantee`, `scope`, `expires_at`, `revoked`, `active`) | `share` / `assist` / `training` 권한 레코드. 내보내기/가져오기 복원 시 기본값 `active: false`로 비활성 임포트하며, `revoked`는 항상 우선한다. |
| **`exposures`** | `ams_exposures` (`id`, `record_id`, `kind`, `owner`, `grantee`, `at`) | `assist-write`, `share-read` 등 평문/공유 접근이 발생한 시점과 대상을 기록하는 append-only 감사 로그(`explain` 조회 대상). |

---

## 2. 커넥터별 요약 비교

| 항목 | Obsidian Vault | Notion | EdgeEver | Google Drive |
|---|---|---|---|---|
| **기본 네이티브 단위** | 마크다운 파일(`.md`) + YAML frontmatter + `.ams/` 사이드카 | Database 페이지(속성 + 블록) + 보조 DB 2개 | EdgeEver 노트(Tri-Format + frontmatter) + 전용 노트북/태그 | Drive 파일(JSON/Blob) + `appProperties` + `appDataFolder` |
| **기본 권장 모드** | 로컬 신뢰 경계: 평문(`assist`) 가능 / 클라우드 동기화 시 암호문(`sealed`) 권장 | **암호문(`sealed`) 기본 권장** (Notion 서버 인덱싱·휴지통 잔존 대응) | 자체 호스팅 단일 테넌트: 평문(`assist`) / 공용·멀티클라이언트·고민감: 암호문(`sealed`) | **암호문(`sealed`) 기본 권장** (클라우드 공급자 블라인드 유지) |
| **네이티브 검색 호환** | 평문 시 전문 검색/그래프 호환, 암호문 시 메타데이터 검색만 가능 | 평문 시 검색·AI 호환, 암호문 시 속성 필터만 가능 | 평문 시 `content_text` FTS·MCP 호환, 암호문 시 태그/노트북 필터만 가능 | 평문 시 Drive 전문 검색 가능, 암호문 시 `appProperties` 쿼리만 가능 |
| **삭제 전파(`forget`)** | **부분 지원** (커넥터가 `derived_from` 순회 후 파일 소거·툼스톤 기록; Sync/Git/`.trash` 잔존 주의) | **제한적 지원** (API 영구 삭제 불가 — 본문 소거 후 `in_trash`만 가능, 버전 히스토리 잔존 → 암호화 소거 필수) | **높음** (REST/MCP로 연쇄 소거·하드 삭제 가능; 오프라인 SQLite 캐시는 다음 델타 동기화 시 반영) | **높음** (`files.delete`로 영구 삭제·리비전 제거 가능; 타인 사본/Workspace Vault는 암호화 소거 필수) |
| **충돌 감지 메커니즘** | 파일 해시/`mtime` + 동기화 엔진 충돌 파일(`sync-conflict`) | `last_edited_time` 비교 (API 수준 `ETag`/`If-Match` 부재) | SQLite 델타 동기화 버전/`updated_at` | `ETag`(`If-Match`), `version`, `headRevisionId` |
| **충돌 기본 정책** | 불변 분기(`supersedes` 새 파일) + Tombstone/Revoked 최우선 | 불변 분기(새 페이지 생성 + `supersedes` Relation) + Tombstone 최우선 | 불변 분기(새 노트 생성) + 델타 병합 시 Tombstone 최우선 | 조건부 쓰기(`If-Match`) 또는 불변 새 파일 + Tombstone 최우선 |

---

## 3. Obsidian Vault

### 3.1 네이티브 구조 개요

- **저장 위치:** Vault 내 전용 디렉터리(예: `AMS/records/<id>.md`)에 레코드별 마크다운 파일을 배치하고, Vault 루트 하위 숨김 폴더(`.ams/`)에 커넥터 관리용 사이드카 로그(`grants.jsonl`, `exposures.jsonl`, `tombstones.jsonl`, `index.json`)를 둔다.
- **Obsidian Properties 제약:** YAML frontmatter는 중첩 객체도 문법상 허용하지만, Obsidian Properties UI는 평면(flat) 키와 문자열 리스트를 가장 안정적으로 렌더링·편집한다. 따라서 핵심 식별/필터 필드는 `ams_*` 접두사의 평면 키로 노출하고, 중첩 세부 필드는 점 표기 또는 YAML 매핑/JSON 문자열로 일관되게 직렬화한다.

### 3.2 `MemoryRecord` 필드 매핑 표

| `MemoryRecord` 필드 | 네이티브 매핑 위치 / 형식 | 세부 표현 및 제약 | 손실·주의사항 |
|---|---|---|---|
| **`id`** | YAML frontmatter `ams_id` + 파일명 `<id>.md` | `ams_id: "<uuid>"`, 보조 키 `ams_owner`, `ams_type`, `ams_created_at` (ISO-8601). 파일명을 사용자가 변경해도 `ams_id`를 불변 진실 원천(SoT)으로 사용한다. | 사용자가 파일 복제(Duplicate) 시 `ams_id`가 중복될 수 있으므로 동기화 시 중복 ID 탐지 필요. |
| **`provenance`** | YAML frontmatter `ams_source`, `ams_provenance`, `ams_derived_from` | `ams_source: "agent:claude"`, 상세 출처는 `ams_provenance` YAML 객체(또는 `ams_provenance_*` 평면 키), `ams_derived_from: ["[[<parent-id>]]"]` 또는 순수 UUID 리스트. | Obsidian 위키링크(`[[...]]`)를 쓰면 백링크/그래프 탐색이 가능하나, 파일 rename 시 링크가 바뀌므로 커넥터는 UUID 리스트를 정규 값으로 유지 권장. Sealed 시 PII 기재 금지. |
| **`supersession`** | YAML frontmatter `ams_supersedes`, `ams_status` | `ams_supersedes: "<prev-uuid>"` (초기값 `null`), `ams_status: "active" \| "superseded" \| "forgotten"`. 대체된 노트는 선택적으로 `AMS/archive/`로 이동하거나 태그 `#ams/superseded` 부여. | 사용자가 Obsidian에서 `active` 노트를 직접 편집하면 새 `supersedes` 없이 내용만 변경됨 → 커넥터 감시자가 해시 변경을 감지해 새 버전 레코드로 승격하거나 정책에 따라 거부해야 함. |
| **`sensitivity`** | YAML frontmatter `ams_sensitivity`, `ams_profile`, `tags` | `ams_sensitivity: "public" \| "internal" \| "confidential" \| "restricted"`, `ams_profile: "sealed" \| "share" \| "assist"`. 보조 태그 `tags: [ams/sealed, ams/confidential]`. | 사용자가 태그나 `ams_profile`을 수동으로 `assist`로 낮춰도 활성 `Assist` grant 없이는 평문 전환 금지. |
| **`payload/ciphertext`** | 마크다운 본문 (frontmatter 하단) | **`assist`(평문):** 일반 마크다운 본문으로 저장.<br>**`sealed` / `share`(암호문):** 본문에 전용 펜스드 코드 블록(```` ```ams-sealed ```` 또는 ```` ```ams-share ````)으로 `base64url` 암호문(및 alg/kid 헤더 JSON)을 저장하거나, 대용량(>256KB) 시 `.ams/blobs/<id>.enc` 참조 링크 저장. | 암호문 블록을 사용자가 실수로 편집하면 AES-GCM 인증 태그 검증 실패로 복호화 불가. 커넥터는 체크섬 검증 및 읽기 전용 경고 배너 주석 권장. |
| **`grants`** | 사이드카 `.ams/grants.jsonl` (또는 `AMS/grants/<grant-id>.md` frontmatter) | 레코드 단위 frontmatter에 직접 내장하면 `scope: "all"`이나 다중 레코드 grant 갱신·철회 시 대량 파일 수정이 발생하므로, 중앙 원장 `.ams/grants.jsonl`을 정본으로 두고 각 노트의 `ams_grant_refs`는 읽기 전용 캐시로만 유지. | Obsidian은 로컬 파일 시스템이므로 OS 권한이 곧 파일 접근권이다. `grants`는 파일 시스템 ACL을 대체하지 않고 AMS 프로토콜/에이전트 정책 집행용으로 동작. |
| **`exposures`** | 사이드카 `.ams/exposures.jsonl` (append-only) | 한 줄당 1건의 JSON 이벤트(`{ id, record_id, kind, owner, grantee, at }`). 개별 마크다운 노트를 수정하지 않아 편집 충돌과 불필요한 Sync 트래픽을 방지한다. | 사용자가 Vault를 직접 열어 로컬에서 읽는 행위는 OS 수준이므로 커넥터가 감지할 수 없음(커넥터/MCP/에이전트 경유 접근만 기록). |

### 3.3 평문 / 암호문 선택 정책

- **평문(`AMS-Connected-Assist`) 선택 조건:** Vault가 완전히 오프라인/로컬 디스크 암호화(FileVault/BitLocker/LUKS) 환경에만 존재하고, 사용자가 활성 `Assist` grant를 부여했으며, Obsidian의 네이티브 전문 검색·그래프 뷰·직접 편집을 원할 때. `sensitivity`가 `public`/`internal`인 레코드에 적합.
- **암호문(`AMS-Sealed` / `AMS-Connected-Share`) 선택 조건:** Vault가 iCloud, Dropbox, Google Drive, 서드파티 Git 원격 저장소 등 신뢰할 수 없는 클라우드 동기화 채널을 경유하거나, `sensitivity`가 `confidential`/`restricted`인 경우. **기본값은 `AMS-Sealed`**.
- **전환 규칙:** `sealed`/`share` 파일에서 본문에 평문이 감지되면 커넥터는 동기화를 차단(fail-closed)한다.

### 3.4 삭제 전파 가능 여부

- **전파 수준:** **부분 지원 (커넥터 주도 연쇄 삭제 가능, 외부 히스토리 잔존 주의)**.
- **동작 방식:** `forget(id)` 실행 시 커넥터는 `.ams/index.json` 또는 Vault 전체의 `ams_derived_from` 그래프를 BFS로 순회해 파생 레코드를 모두 수집한다. 각 대상 파일의 본문(`content`/`ciphertext`)을 즉시 소거하고 frontmatter를 `ams_status: "forgotten"`으로 갱신하거나 파일을 제거한 뒤, `.ams/tombstones.jsonl`에 `{ id, forgotten_at }` 툼스톤을 기록한다.
- **잔존 리스크 및 한계:**
  - Obsidian 내장 **File Recovery** 스냅샷, `.trash/`(또는 OS 휴지통), **Obsidian Sync 버전 히스토리**, **Git 커밋 히스토리**에는 과거 평문이 남을 수 있다.
  - 따라서 `AMS-Sealed` 레코드에 대해서는 로컬 복호화 키 폐기(또는 키 로테이션)를 통한 **암호화 소거(Cryptographic Erasure)**를 최종 삭제 보장으로 병행한다.

### 3.5 충돌 정책

- **충돌 유형별 처리:**
  1. **동시 편집 충돌(오프라인 다중 기기 / Sync 충돌 파일 `*.sync-conflict-*`):** 기존 `ams_id`를 덮어쓰지 않는다. 원격/로컬 양측 변경 중 커넥터 기준 버전(또는 먼저 커밋된 버전)을 유지하고, 충돌 본은 새 `ams_id`를 발급해 `ams_supersedes: <base-id>`로 분기(fork) 레코드를 생성한 뒤 사용자 병합 대기 플래그(`ams_conflict: true`)를 표기한다.
  2. **삭제 vs 편집 충돌:** `.ams/tombstones.jsonl` 또는 `ams_status: "forgotten"`이 **항상 승리(Negative-wins)**. 삭제된 레코드를 다른 기기에서 편집해 다시 동기화하더라도 부활시키지 않고 건너뛰며 `loss_report`에 `tombstone`으로 기록한다.
  3. **Grant 철회 vs 재동기화 충돌:** `revoked: true`가 항상 우선하며, `.ams/grants.jsonl` 병합 시 단조 증가(revoked는 false로 되돌릴 수 없음)를 강제한다.

---

## 4. Notion

### 4.1 네이티브 구조 개요

- **3-데이터베이스(DB) 토폴로지:**
  1. **`AMS Records` DB:** 페이지 1개 = `MemoryRecord` 1개. 구조화 메타데이터는 페이지 **속성(Properties)**, 실제 `content`/`ciphertext` 본문은 페이지 **블록(Blocks)**에 저장한다.
  2. **`AMS Grants` DB:** `DisclosureGrant` 1건 = 페이지 1개. `AMS Records` DB와 Relation으로 연결(단 `scope: "all"`은 별도 Select/Checkbox로 표현).
  3. **`AMS Exposures` DB:** 노출 감사 이벤트 1건 = 페이지 1개(append-only 생성, 수정 금지). `AMS Records` DB와 Relation 연결.
- **Notion API 핵심 제약:**
  - 단일 `rich_text` 텍스트 세그먼트 최대 **2,000자**, 단일 블록 append 요청 최대 100블록.
  - Notion API는 **영구 삭제(hard delete)를 제공하지 않으며** `archived: true` / `in_trash: true` 처리만 가능하다.
  - HTTP `ETag`/`If-Match` 기반 낙관적 잠금을 제공하지 않는다.

### 4.2 `MemoryRecord` 필드 매핑 표

| `MemoryRecord` 필드 | 네이티브 매핑 위치 / 형식 | 세부 표현 및 제약 | 손실·주의사항 |
|---|---|---|---|
| **`id`** | `AMS Records` DB 속성 `AMS ID` (`Title` 또는 `Rich text`) | `AMS ID`에 UUID 저장(유일 키 인덱스 역할). 보조 속성: `Owner` (`Rich text`), `Type` (`Select`), `Created At` (`Date`). Notion 자체 `page_id`와는 별도 매핑 테이블/속성으로 분리 유지. | Notion `Title` 속성은 고유(UNIQUE) 제약을 강제하지 않으므로 커넥터가 중복 `AMS ID`를 조회·방지해야 한다. |
| **`provenance`** | DB 속성 `Source` (`Rich text`), `Provenance JSON` (`Rich text`), `Derived From` (`Relation` → `AMS Records` self-relation) | `Source`에 `provenance.source`를 평면 저장해 필터링 가능하게 하고, 추가 provenance 속성은 `Provenance JSON`에 직렬화. `Derived From`은 동일 DB 자기 참조 Relation으로 계보 DAG 구성. | `Rich text` 속성 2,000자 제한 초과 시 분할 저장 또는 페이지 내 메타데이터 `code` 블록으로 이관 필요. Notion 서버가 속성 텍스트를 인덱싱하므로 Sealed 시 PII 금지. |
| **`supersession`** | DB 속성 `Supersedes` (`Relation` → `AMS Records` self-relation), `Status` (`Select`: `active`, `superseded`, `forgotten`) | 업데이트 시 기존 페이지를 덮어쓰지 않고 **새 페이지를 생성**하여 `Supersedes` Relation을 이전 페이지에 연결하고, 이전 페이지의 `Status`를 `superseded`로 변경한다. | 사용자가 Notion UI에서 `active` 페이지 본문을 직접 수정하면 `supersedes` 체인이 깨질 수 있음 → 읽기 전용 안내 또는 동기화 시 스냅샷 비교로 새 버전 페이지 발행. |
| **`sensitivity`** | DB 속성 `Sensitivity` (`Select`: `public`, `internal`, `confidential`, `restricted`), `Profile` (`Select`: `sealed`, `share`, `assist`) | `Select` 속성으로 뷰 필터·권한 정책 분리. `Profile`이 `sealed`/`share`인 페이지는 커넥터 쓰기 계층에서 평문 블록 생성을 차단한다. | Notion UI 사용자가 `Select` 값을 임의 변경할 수 있으므로, 커넥터는 `Profile` 변경 시 서버 측(또는 로컬 정책 원장) 검증 없이는 복호화/평문 재기록을 수행하지 않는다. |
| **`payload/ciphertext`** | 페이지 본문 블록 (`Blocks`) | **`assist`(평문):** 일반 Notion 블록(`paragraph`, `heading`, `bulleted_list_item` 등)으로 마크다운 변환 저장.<br>**`sealed` / `share`(암호문):** `code` 블록(`language: "plain text"`, caption: `ams-sealed-v1`)에 암호문을 **2,000자 미만 청크 단위**로 순서대로 분할 저장하거나, 대용량 시 암호화된 `.enc` 파일 첨부/외부 링크 사용. | 평문 ↔ Notion 블록 변환 시 일부 마크다운 서식 손실 가능(원본 해시 일치가 중요하면 `code` 블록 원문 보관). 암호문 청크 순서가 UI에서 드래그로 뒤바뀌면 복호화 실패 → 청크별 시퀀스 번호 JSON 래핑 권장. |
| **`grants`** | 별도 `AMS Grants` DB 페이지 속성 | `Grant ID` (`Title`), `Owner` (`Rich text`), `Kind` (`Select`: `share`/`assist`/`training`), `Grantee` (`Rich text`), `Scope Mode` (`Select`: `all`/`records`), `Scoped Records` (`Relation` → `AMS Records`), `Expires At` (`Date`), `Revoked` (`Checkbox`), `Active` (`Checkbox`, 임포트 시 기본 `false`). | **Notion 페이지 공유(Share) 권한 ≠ AMS `DisclosureGrant`**. Notion 워크스페이스 멤버가 페이지에 접근해도 `sealed`/`share` 암호문은 복호화할 수 없으나, `assist` 평문 페이지는 Notion 권한에 그대로 노출된다. |
| **`exposures`** | 별도 `AMS Exposures` DB 페이지 속성 (append-only) | `Exposure ID` (`Title`), `Record` (`Relation` → `AMS Records`), `Kind` (`Select`: `assist-write`/`share-read`), `Owner` (`Rich text`), `Grantee` (`Rich text`), `At` (`Date`). | Notion UI에서의 일반 열람 이벤트는 Notion Enterprise Audit Log 영역이며 일반 API로 실시간 수집 불가. AMS 커넥터/MCP 경유 접근만 정확히 기록된다. |

### 4.3 평문 / 암호문 선택 정책

- **기본값: 암호문(`AMS-Sealed`) 강제 권장.** Notion은 멀티테넌트 SaaS이며 서버 측 전문 인덱싱, 페이지 버전 히스토리, 워크스페이스 검색 및 Notion AI 인덱싱 대상이 될 수 있다.
- **평문(`AMS-Connected-Assist`) 허용 범위:** `sensitivity`가 `public`/`internal`이고, 활성 `Assist` grant가 존재하며, 사용자가 Notion 내 검색·협업·문서 편집 이점을 명시적으로 선택한 경우에 한정한다.
- **`AMS-Connected-Share`:** 수신자 공개키/공유키로 재암호화한 `ciphertext`를 블록에 저장하고, Notion 공유 권한은 전송 채널 역할만 수행한다.

### 4.4 삭제 전파 가능 여부

- **전파 수준:** **제한적 지원 (논리적 소거 + 연쇄 전파 가능, 물리적 영구 삭제 불가)**.
- **동작 방식:**
  1. `AMS Records` DB에서 `Derived From` Relation을 재귀 조회하여 대상 및 모든 파생 페이지 목록을 산출한다.
  2. **선행 스크러빙(Scrubbing):** 각 페이지의 모든 본문 블록을 API로 삭제(`DELETE /v1/blocks/:id`)하고, `Provenance JSON` 등 메타데이터를 최소 툼스톤 상태로 축소한 뒤 `Status`를 `forgotten`으로 변경한다.
  3. 툼스톤을 DB에 `Status = forgotten`으로 유지(부활 방지)하거나, UI에서 숨겨야 할 경우 `in_trash: true` 처리하되 별도 로컬/외부 툼스톤 인덱스에 ID를 보관한다.
- **근본 한계:**
  - Notion API는 휴지통 영구 비우기를 지원하지 않으며(최소 30일 휴지통 보관), 요금제에 따라 **페이지 버전 히스토리(7일~무제한)**에 삭제 전 평문 블록이 그대로 남는다.
  - 따라서 `assist` 평문 레코드의 완전 파기는 Notion API만으로 보장할 수 없으며, 법적 삭제 요구(GDPR/PIPA)가 있는 민감 기억은 반드시 **`AMS-Sealed`로 저장 후 키 폐기(Cryptographic Erasure)** 해야 한다.

### 4.5 충돌 정책

- **낙관적 잠금 부재 대응:** Notion API에는 `If-Match`가 없으므로 **불변 페이지(append-only) 모델**을 기본 정책으로 채택한다. 업데이트는 기존 페이지를 수정하는 대신 새 페이지를 생성(`Supersedes` 연결)한 후, 이전 페이지의 `Status`만 `superseded`로 전이한다.
- **동시 업데이트 분기:** 두 클라이언트가 동일한 `active` 페이지 `A`를 동시에 업데이트해 `B1`, `B2`를 생성한 경우(둘 다 `Supersedes = A`), 둘 다 보존하고 동기화 시 `last_edited_time`과 `AMS ID` 사전순을 기준으로 결정적 승자(또는 사용자 해결 대상 충돌 표시)를 지정한 뒤 후속 병합 레코드 `C`가 양쪽을 계승하도록 처리한다.
- **UI 직접 편집 충돌:** 커넥터가 마지막 동기화 시 기록한 `last_edited_time`과 현재 Notion 페이지의 `last_edited_time`이 다르면, 기존 레코드를 덮어쓰지 않고 변경 내용을 새 `AMS ID` + `Supersedes` 레코드로 승격한다.
- **부정 상태 우선(Negative-wins):** `Status = forgotten` 또는 `Revoked = true`는 어떤 동시 편집/재임포트보다 항상 우선하며, `in_trash: true` 페이지를 임포트로 복원하지 않는다.

---

## 5. EdgeEver

### 5.1 네이티브 구조 개요

- **EdgeEver 저장 아키텍처:** Cloudflare Workers + D1 SQLite + R2(또는 Docker + 로컬 SQLite) 기반의 자체 호스팅 AI-네이티브 노트 시스템. 데스크톱/모바일 클라이언트는 로컬 SQLite 캐시와 델타 동기화(delta sync)를 수행한다.
- **Tri-Format 노트 직렬화:** 모든 노트는 (1) `content_json`(TipTap/ProseMirror 에디터 정본), (2) `content_markdown`(YAML frontmatter 포함 마크다운 — API/MCP/내보내기용), (3) `content_text`(전문 검색 FTS·요약용 평문 추출)의 세 형식으로 관리된다.
- **조직 및 접근 구조:** 계층적 **Notebooks** 트리, 다중 **Tags**, **REST API**(`/api/openapi.json`), 노트북 단위 읽기/쓰기 스코프를 지원하는 내장 **MCP 서버**.
- **권장 배치:** 전용 루트 노트북 `AMS/` 하위에 `AMS/Records`, `AMS/Archive`(superseded), `AMS/System`(grants/exposures/tombstones 관리 노트 또는 JSON 첨부)로 분리 배치한다.

### 5.2 `MemoryRecord` 필드 매핑 표

| `MemoryRecord` 필드 | 네이티브 매핑 위치 / 형식 | 세부 표현 및 제약 | 손실·주의사항 |
|---|---|---|---|
| **`id`** | 노트 `content_markdown` frontmatter `ams_id` + 노트 메타데이터/제목 규칙 | `ams_id: "<uuid>"`, `ams_owner`, `ams_type`, `ams_created_at`를 frontmatter에 기록. EdgeEver 내부 `note.id`와 `ams_id` 매핑은 커넥터 인덱스 또는 전용 태그(`ams:id:<uuid>`)로 상호 참조한다. | EdgeEver UI에서 TipTap(`content_json`) 편집 후 저장할 때 커스텀 frontmatter가 보존되는지 버전별 검증 필요(미보존 시 노트 상단 구조화 메타 블록 또는 R2 JSON 사이드카 병행). |
| **`provenance`** | `content_markdown` frontmatter `ams_source`, `ams_provenance`, `ams_derived_from` + 태그 `ams:src:<source>` | `provenance.source`는 검색·필터 편의를 위해 태그와 frontmatter 양쪽에 매핑. `derived_from[]`은 UUID 배열로 저장하고 필요 시 내부 노트 링크로 보조 연결한다. | `content_text` 추출 파이프라인이 본문/메타를 인덱싱하므로 `sealed` 모드에서는 `provenance`에 민감 정보를 절대 포함하지 않는다. |
| **`supersession`** | frontmatter `ams_supersedes`, `ams_status` + 노트북 이동(`AMS/Records` → `AMS/Archive`) + 태그 `ams:status:<status>` | 업데이트 시 기존 노트를 수정하지 않고 새 노트를 생성해 `ams_supersedes`에 이전 `ams_id`를 기록한다. 이전 노트는 `ams:status:superseded` 태그를 붙이고 `AMS/Archive` 노트북으로 이동한다. | 사용자가 구버전 노트를 직접 편집하면 분기가 발생하므로, `AMS/Archive` 노트북에는 읽기 전용 MCP/API 토큰 스코프를 권장. |
| **`sensitivity`** | frontmatter `ams_sensitivity`, `ams_profile` + 계층 노트북/태그(`ams:sens:<level>`, `ams:profile:<profile>`) | 민감도별 하위 노트북 분리(예: `AMS/Records/Sealed`, `AMS/Records/Assist`)를 통해 EdgeEver의 **노트북 화이트리스트 API/MCP 토큰**으로 에이전트 접근 경계를 물리적으로 분리할 수 있다. | EdgeEver 자체는 클라이언트 측 E2EE를 기본 제공하지 않는다. 노트북 분리는 접근 제어 경계일 뿐, 암호학적 기밀성은 `AMS-Sealed`가 담당한다. |
| **`payload/ciphertext`** | 노트 본문 (Tri-Format: `content_markdown` / `content_json` / `content_text`) | **`assist`(평문):** 일반 마크다운/리치텍스트로 기록 → EdgeEver가 `content_json`·`content_text`를 자동 생성하여 FTS 및 내장 AI/MCP 활용 가능.<br>**`sealed` / `share`(암호문):** 마크다운 코드 블록(```` ```ams-sealed ````) 또는 R2 첨부 파일(`.ams.enc`)에 `ciphertext` 저장. **`content_text`에는 평문이 절대 생성되지 않도록** 암호문 외 설명문만 남기거나 비워 둔다. | Tri-Format 변환 과정에서 TipTap 에디터가 긴 base64 문자열에 공백/줄바꿈을 삽입할 수 있으므로, `ciphertext` 파싱 시 공백 정규화 또는 R2 바이너리 첨부 방식을 우선 권장. |
| **`grants`** | `AMS/System` 노트북 내 `grants` 원장 노트(JSON 코드 블록 또는 R2 JSON 첨부) + EdgeEver API/MCP 노트북 토큰 매핑 | AMS `DisclosureGrant` 전체 필드는 `AMS/System/grants.json`에 정본으로 보관한다. `assist` grant가 활성화된 경우에만 해당 `scope` 노트북에 대한 EdgeEver MCP 읽기/쓰기 토큰 발급을 허용하는 방식으로 연동한다. | EdgeEver API/MCP 토큰은 노트북 단위 스코프이므로 개별 레코드 단위(`scope: [id1, id2]`) 세밀한 제어는 AMS 커넥터 미들웨어가 추가 집행해야 한다. |
| **`exposures`** | `AMS/System` 노트북 내 일별/세션별 append-only 감사 노트(또는 R2 `exposures-YYYYMM.jsonl` 첨부) | AMS 커넥터 및 MCP 게이트웨이를 통한 `assist-write`, `share-read` 이벤트를 JSONL로 누적 기록. | EdgeEver 자체 웹/모바일 앱에서 소유자가 직접 열람하거나, 커넥터를 우회해 EdgeEver 내장 MCP에 직접 붙은 에이전트 호출은 별도 EdgeEver 서버 로그 연동 없이는 AMS `exposures`에 자동 반영되지 않는다. |

### 5.3 평문 / 암호문 선택 정책

- **자체 호스팅 신뢰 경계 고려:** EdgeEver는 사용자가 직접 통제하는 Cloudflare 계정(D1/R2) 또는 Docker/NAS 환경에 배포된다.
  - **평문(`AMS-Connected-Assist`) 적합 사례:** 단일 소유자 자체 호스팅(Docker/NAS 등) + 활성 `Assist` grant + `sensitivity`가 `public`/`internal`이며 EdgeEver의 Tri-Format FTS, 마인드맵/테이블, 내장 AI(BYOK), 내장 MCP 검색을 적극 활용하려는 경우.
  - **암호문(`AMS-Sealed`) 적합 사례:** Cloudflare D1/R2 등 퍼블릭 클라우드 인프라 운영자를 신뢰 경계에서 제외하려는 경우, 고민감(`confidential`/`restricted`) 기록, 또는 모바일/데스크톱 로컬 SQLite 캐시 탈취 위험을 차단하려는 경우.
- **중요 주의:** EdgeEver 내장 AI 기능(BYOK)이나 외부 MCP 클라이언트를 연결할 때, `AMS/Records/Sealed` 노트북은 토큰 화이트리스트에서 제외하거나 암호문만 노출되도록 차단해야 한다.

### 5.4 삭제 전파 가능 여부

- **전파 수준:** **높음 (API 기반 연쇄 소거 및 하드 삭제 가능, 오프라인 캐시 지연 반영 주의)**.
- **동작 방식:**
  1. 커넥터가 `ams_derived_from` 그래프를 탐색해 삭제 대상 `ams_id` 집합을 구한다.
  2. 각 노트의 본문(`content_markdown`, `content_json`, `content_text`)과 R2 첨부를 빈 값으로 덮어쓴 뒤 REST API로 휴지통 이동 및 영구 삭제(hard delete)를 수행한다.
  3. `AMS/System/tombstones.jsonl`에 삭제된 `ams_id`를 영구 기록한다.
- **잔존 리스크 및 한계:**
  - **오프라인 로컬 SQLite 캐시:** 오프라인 상태인 데스크톱/모바일 기기는 다음 델타 동기화 전까지 삭제 전 노트를 로컬에 보유한다.
  - **인프라 백업:** Cloudflare D1 Time Travel(최대 30일) 또는 Docker 호스트 스냅샷 백업에 평문이 일시 잔존할 수 있다. 즉각적인 파기가 필요하면 `AMS-Sealed` + 암호화 소거를 사용한다.

### 5.5 충돌 정책

- **델타 동기화 충돌 대응:** EdgeEver 클라이언트는 오프라인 편집 후 델타 동기화를 수행하므로 동일 노트에 대한 동시 편집이 발생할 수 있다.
  - 커넥터는 기존 노트를 제자리 수정하지 않는 **불변 노트(append-only `supersedes`) 정책**을 기본으로 하여 델타 충돌 면적을 최소화한다.
  - 사용자가 오프라인 기기에서 기존 `active` 노트를 직접 수정해 서버 상태와 충돌(`updated_at`/버전 불일치)한 경우, 덮어쓰기 대신 충돌 버전을 새 `ams_id` + `ams_supersedes` 분기 노트로 분리 저장한다.
- **삭제 vs 오프라인 편집 충돌:** `AMS/System/tombstones.jsonl`의 `forgotten` 기록이 **항상 우선(Negative-wins)**. 오프라인 기기가 삭제된 노트의 수정 델타를 나중에 올려도 커넥터가 이를 거부하고 로컬 삭제를 전파한다.
- **Grant 철회 우선:** `revoked: true`인 grant는 즉시 해당 노트북의 MCP/API 접근을 차단하며, 이전 백업 ZIP 임포트 시에도 부활시키지 않고 비활성(`active: false`) 또는 스킵 처리한다.

---

## 6. Google Drive

### 6.1 네이티브 구조 개요

- **저장 위치 선택:**
  - **`appDataFolder` (권장 — `AMS-Sealed` 기본):** 사용자 Drive UI에 노출되지 않는 앱 전용 숨김 공간. 사용자가 임의로 파일을 수정·이동·삭제해 AMS 불변성을 깨뜨릴 위험이 낮고, `grants`/`exposures`/`tombstones` 원장 보관에 이상적이다.
  - **전용 가시 폴더(예: `My Drive/AMS/`):** 사용자가 Drive UI에서 파일을 직접 확인하거나 `AMS-Connected-Share` 파일 전송, Google Drive 검색(`assist`)을 원할 때 사용.
- **파일 구조:** 레코드 1건 = Drive 파일 1개 (`<id>.ams.json` 또는 암호문 바이너리 `<id>.ams.enc`). 빠른 조회·필터링용 핵심 엔벨로프 필드는 Drive v3 **`appProperties`**(해당 OAuth 앱에만 비공개로 보이는 키-값 메타데이터)에 복제 인덱싱하고, 전체 레코드 JSON은 파일 본문에 저장한다.
- **Google Drive API 핵심 제약:**
  - `appProperties` / `properties`: 단일 항목 **키 + 값 합계 최대 124바이트(UTF-8)**, 파일당 비공개(`appProperties`) 최대 30개 / 공개(`properties`) 최대 30개(전체 앱 합산 최대 100개). 따라서 긴 배열(`derived_from`)이나 상세 `provenance`, `ciphertext`는 반드시 파일 본문에 두어야 한다.

### 6.2 `MemoryRecord` 필드 매핑 표

| `MemoryRecord` 필드 | 네이티브 매핑 위치 / 형식 | 세부 표현 및 제약 | 손실·주의사항 |
|---|---|---|---|
| **`id`** | 파일 본문 `id` + `appProperties.ams_id` + 파일명 `<id>.ams.json` | `appProperties`에 `ams_id`(UUID, 36B), `ams_owner`, `ams_type`, `ams_created_at` 저장(124B 제한 내 안전). Drive 자체 `fileId`와는 별도로 `ams_id`를 정본 식별자로 사용하며 `appProperties has { key='ams_id' and value='...' }` 쿼리로 조회. | `appProperties`는 동일한 OAuth Client ID(앱)만 읽을 수 있다. 멀티 앱 상호운용이 필요하면 비민감 식별 키(`ams_id`, `ams_status`)에 한해 `properties`(공개) 사용을 선택할 수 있다. |
| **`provenance`** | 파일 본문 `provenance` & `derived_from[]` + `appProperties.ams_source` | `appProperties.ams_source`에는 출처 식별자만 단축 저장(≤100B). 상세 `provenance` 객체와 가변 길이 `derived_from` 배열은 파일 본문 JSON 엔벨로프에 저장. | `appProperties`와 Drive 파일명은 Google 서버에 평문 인덱싱되므로 Sealed 모드에서 `ams_source`나 파일명에 PII를 넣지 않는다. |
| **`supersession`** | 파일 본문 `supersedes`, `status` + `appProperties.ams_supersedes`, `appProperties.ams_status` | 업데이트 시 기존 파일을 덮어쓰지 않고 **새 Drive 파일**을 생성(`ams_supersedes = <prev-id>`, `ams_status = "active"`)하고, 이전 파일의 `appProperties.ams_status`만 `superseded`로 패치한다. | 기존 파일을 제자리 덮어쓰기(multipart update)하면 Drive Revisions로 구버전이 쌓이지만 AMS `supersedes` ID 체인과 불일치하므로 파일 단위 불변 생성을 원칙으로 한다. |
| **`sensitivity`** | 파일 본문 `sensitivity`, `profile` + `appProperties.ams_sensitivity`, `appProperties.ams_profile` | `appProperties` 쿼리로 특정 민감도/프로파일 레코드만 서버 측 필터링 가능. `profile`이 `sealed`/`share`이면 MIME 타입을 `application/vnd.ams.sealed+json` 또는 `application/octet-stream`으로 지정해 Google Docs 변환·OCR·전문 인덱싱을 방지한다. | MIME 타입을 `text/plain`이나 Google Docs로 변환 업로드하면 Google 측 OCR/검색 인덱싱이 동작하므로 `sealed`/`share`에서는 엄격히 금지한다. |
| **`payload/ciphertext`** | Drive 파일 본문 (`media` 스트림) | **`assist`(평문):** `application/vnd.ams.record+json` (또는 `text/markdown`) 본문에 `content` 평문 저장.<br>**`sealed` / `share`(암호문):** `application/vnd.ams.sealed+json`(엔벨로프 + `ciphertext`) 또는 순수 암호문 바이너리 저장. Drive는 최대 5TB까지 지원하므로 대용량 페이로드나 청크 분할 부담이 적음(단 Provider 정책 `maxRecordBytes` 별도 적용). | `assist` 평문을 Google Docs 네이티브 포맷으로 저장하면 JSON/마크다운 무손실 왕복(round-trip)이 깨지므로 일반 파일(non-Workspace MIME) 유지를 권장. |
| **`grants`** | `appDataFolder` 내 `grants.jsonl` (또는 `grants/<grant-id>.json`) + 선택적 Drive Permissions API 연동 | AMS `DisclosureGrant` 정본은 `appDataFolder`에 저장한다. `share` grant 발행 시 수신자에게 암호문 파일을 전달하기 위해 Drive **Permissions API**(`role: "reader"`)를 보조 전송 채널로 사용할 수 있으나, 권한 판정 정본은 항상 AMS grant 원장이다. | Drive에서 파일을 공유 해제해도 이미 다운로드·사본 생성된 파일은 회수 불가. 따라서 공유 대상은 반드시 `AMS-Connected-Share` 재암호문이어야 하며, 복원 시 임포트된 grant는 `active: false`로 유지. |
| **`exposures`** | `appDataFolder` 내 append-only `exposures-<YYYYMM>.jsonl` (선택적으로 Drive Activity API 보조 참조) | `assist-write`, `share-read` 이벤트를 커넥터가 JSONL로 기록. Google Workspace 환경에서는 Drive Activity API의 열람/다운로드 이벤트를 보조 감사 신호로 수집해 교차 검증 가능. | `appDataFolder` 외부의 일반 Drive 공유 파일은 타 사용자가 웹 UI에서 직접 다운로드할 수 있어, AMS 커넥터를 거치지 않은 열람은 Activity API 없이는 포착되지 않는다. |

### 6.3 평문 / 암호문 선택 정책

- **기본값: 암호문(`AMS-Sealed`) + `appDataFolder` 저장.** Google Drive는 클라우드 저장소이므로 Zero-Knowledge 보장을 위해 `ciphertext` 전용 저장과 `application/octet-stream` / `application/vnd.ams.sealed+json` MIME 타입 사용을 기본으로 한다.
- **평문(`AMS-Connected-Assist`) 허용 조건:** 사용자가 활성 `Assist` grant를 발급하고, `sensitivity`가 `public`/`internal`이며, Drive의 네이티브 검색/뷰어 연동이 명시적으로 필요한 경우에만 전용 가시 폴더에 평문 저장을 허용한다.
- **공유(`AMS-Connected-Share`):** Drive Permissions API로 수신자에게 읽기 권한을 부여하더라도 파일 본문은 반드시 수신자용으로 재암호화된 `ciphertext`여야 한다.

### 6.4 삭제 전파 가능 여부

- **전파 수준:** **높음 (API 영구 삭제 + 리비전 제거 가능, 단 외부 사본·Workspace Vault 예외)**.
- **동작 방식:**
  1. `appDataFolder`의 계보 인덱스(또는 파일 엔벨로프의 `derived_from`)를 순회하여 파생 레코드 파일 목록을 산출한다.
  2. 각 파일에 대해 휴지통 이동(`trashed: true`)이 아닌 **`files.delete`** 를 호출해 파일 본문과 모든 Drive 리비전을 즉시 영구 삭제한다(소유자 권한 필요).
  3. `appDataFolder/tombstones.jsonl`에 삭제된 `ams_id`를 영구 기록한다(선택적으로 본문이 비워진 0바이트 툼스톤 메타 파일 `ams_status: "forgotten"` 유지).
- **잔존 리스크 및 한계:**
  - 공유된 파일에 대해 수신자가 "사본 만들기" 또는 로컬 다운로드를 수행한 경우, 원본 `files.delete`로 외부 사본을 지울 수 없다.
  - 기업용 **Google Workspace Vault** 보존 규칙(Retention/Hold)이 적용된 계정은 `files.delete` 후에도 Vault 아카이브에 보관될 수 있다.
  - 따라서 완전한 파기 보장은 **`AMS-Sealed` 암호화 + 로컬 키 폐기(Cryptographic Erasure)** 와의 결합으로 달성한다.

### 6.5 충돌 정책

- **조건부 동시성 제어:** Drive API는 파일 메타데이터/본문 업데이트 시 HTTP `ETag` (`If-Match`) 및 단조 증가 `version` / `headRevisionId` 검증을 지원한다.
  - `grants.jsonl` / `exposures.jsonl` / `tombstones.jsonl` 등 원장 파일 갱신 시 `If-Match: <etag>`를 강제하고, `412 Precondition Failed` 발생 시 최신 원장을 재조회해 append-only 병합 후 재시도한다.
- **레코드 업데이트 충돌:** 레코드 자체는 불변 새 파일 생성(`ams_supersedes`)을 기본으로 하므로 본문 덮어쓰기 충돌이 발생하지 않는다. 동일 부모 `A`에서 동시 분기(`B1`, `B2`)가 생기면 둘 다 유지하고, `created_at` 및 `ams_id` 기반 결정적 최신 판정 또는 후속 병합 레코드로 수렴한다.
- **부정 상태 우선(Negative-wins):** `tombstones.jsonl`의 `forgotten` ID 및 `grants.jsonl`의 `revoked: true`는 원장 병합 및 백업 임포트 시 항상 승리하며, 삭제된 파일이 다른 클라이언트의 지연 업로드로 재등장하면 커넥터가 즉시 `files.delete`로 정리하고 `loss_report`에 `tombstone`으로 기록한다.

---

## 7. 전 커넥터 공통 설계 불변식 (Invariants)

네 커넥터 구현 시 저장소 차이와 무관하게 반드시 지켜야 하는 AMS 핵심 불변식은 다음과 같다.

1. **평문/암호문 경계 강제 (Fail-Closed):**
   - `profile`이 `sealed` 또는 `share`인 레코드는 어떠한 커넥터에서도 평문 `content` 쓰기를 거부한다.
   - `profile`이 `assist`인 레코드는 만료·철회되지 않은 활성 `Assist` grant가 검증될 때만 평문 쓰기·검색을 허용하고, 즉시 `assist-write` 노출 이벤트를 기록한다.
   - 모든 `sealed` 레코드의 평문 엔벨로프 메타데이터(`provenance`, frontmatter 키, Notion 속성, EdgeEver 태그, Drive `appProperties`/파일명)에는 민감 개인정보(PII)를 넣지 않는다.
2. **불변 식별자 및 `supersedes` 체인 보존:**
   - 기존 `MemoryRecord.id`의 본문을 제자리 덮어쓰지 않는다. 수정은 새 `id` 발급 + `supersedes` 연결 + 이전 레코드 `status: "superseded"` 전이로 표현한다.
3. **부정 상태 최우선 (Tombstone & Revocation Precedence):**
   - 동기화·병합·임포트 순서와 무관하게 `forgotten`(tombstone) 레코드와 `revoked` grant가 live 항목보다 항상 우선한다([`src/store.mjs`](../../src/store.mjs)의 `importAll` 규칙과 동일).
   - 외부 저장소에서 가져온(imported) grant는 재승인 전까지 항상 `active: false`로 비활성화한다.
4. **연쇄 삭제 전파 + 암호화 소거 보완:**
   - 네이티브 저장소 자체는 `derived_from` 연쇄 삭제를 알지 못하므로, `forget(id)`의 DAG 순회와 연쇄 소거는 **커넥터 오케스트레이터**가 책임진다.
   - 플랫폼 휴지통·버전 히스토리·오프라인 캐시·클라우드 백업·공유 사본 등 물리 삭제가 불가능한 잔존 경로에 대해서는 **`AMS-Sealed` 암호문 저장 + 키 폐기(Cryptographic Erasure)**를 최종 보장으로 둔다.
5. **네이티브 권한과 AMS `DisclosureGrant`의 분리:**
   - Obsidian OS 파일 권한, Notion 공유, EdgeEver MCP 토큰, Google Drive Permissions는 전송·격리 보조 수단일 뿐이며, AMS 프로토콜 수준의 권한 판정과 감사(`exposures`) 정본은 항상 AMS `grants`/`exposures` 원장을 기준으로 한다.
