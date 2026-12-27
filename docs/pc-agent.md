# Itnory PC 로컬 에이전트 설계 / Itnory Local PC Agent Design

> **상태: 설계 초안 (구현 전) / Status: Design Draft (Not Yet Implemented)**
>
> 이 문서는 사용자의 PC에서 실행되어 로컬 Obsidian Vault(및 향후 로컬 지식 폴더)를 **Itnory**([Agentic Memory Standard (AMS)](https://github.com/allenlabs/agentic-memory-standard) 호스팅 프로바이더)와 안전하게 동기화하는 로컬 에이전트의 설계를 정의합니다. 기존 프로바이더 API([`src/server.mjs`](../src/server.mjs))나 스토리지 드라이버 계약([`src/drivers/interface.mjs`](../src/drivers/interface.mjs))은 변경하지 않습니다.
>
> This document specifies the design of a local PC agent that runs on the user's machine to synchronize a local Obsidian vault (and future local knowledge folders) with **Itnory** (the hosted provider implementing the [Agentic Memory Standard (AMS)](https://github.com/allenlabs/agentic-memory-standard)). It does not change the provider HTTP API ([`src/server.mjs`](../src/server.mjs)) or the storage driver contract ([`src/drivers/interface.mjs`](../src/drivers/interface.mjs)).

---

## 1. 왜 필요한가 / Why a Local PC Agent Is Needed

### 한국어

1. **Obsidian에는 공식 클라우드 REST API가 없음**
   - Obsidian은 로컬 파일 시스템 우선(local-first) 앱이며, 외부 클라우드 서비스(Itnory)가 원격에서 사용자의 Vault를 읽거나 쓸 수 있는 공식 REST API를 제공하지 않습니다.
   - 커뮤니티 플러그인(예: Local REST API)은 Obsidian 앱이 켜져 있을 때 `localhost`에서만 동작하며, Obsidian Sync는 서드파티 서버 API를 개방하지 않는 독점 E2EE 동기화 서비스입니다.
2. **로컬 Vault 폴더에 대한 직접 접근 필요**
   - Obsidian Vault는 사용자 PC 디스크의 일반 마크다운(`.md`) 파일과 메타데이터 디렉터리로 구성됩니다. 클라우드 서버는 사용자 PC의 로컬 디스크에 직접 접근할 수 없으므로, 사용자 기기 안에서 파일 시스템을 읽고 감시하는 로컬 프로세스가 필요합니다.
3. **기기 내부에서 Zero-Knowledge 암호화 수행 (AMS-Sealed)**
   - Itnory의 기본 프로파일인 **AMS-Sealed**는 암호문(`ciphertext`)만 서버에 저장하며 평문과 키를 절대 받지 않습니다. 로컬 에이전트가 기기 신뢰 경계 내부에서 직접 암호화를 수행해야 평문이 네트워크나 서버로 유출되지 않습니다.
4. **로컬 복호화·검색 및 MCP 브리지 확장 기반**
   - Sealed 레코드는 서버 측 전문 검색이 불가능합니다. 로컬 에이전트는 향후 클라이언트 측 복호화·검색 캐시 및 로컬 AI 도구용 MCP([`src/mcp.mjs`](../src/mcp.mjs)) 브리지 역할을 수행할 수 있는 기반이 됩니다.

### English

1. **Obsidian has no official cloud REST API**
   - Obsidian is a local-first application and provides no official hosted REST API that allows an external service like Itnory to remotely read or write a user's vault.
   - Community plugins (such as Local REST API) only expose `localhost` while the Obsidian desktop app is open, and Obsidian Sync is a proprietary E2EE sync service with no third-party server API.
2. **Direct access to the local vault directory is required**
   - An Obsidian vault consists of plain Markdown (`.md`) files and metadata folders on the user's local filesystem. Because a hosted server cannot access a user's local disk, a local process running on the PC is required to read and watch vault files.
3. **Client-side Zero-Knowledge encryption inside the local trust boundary (AMS-Sealed)**
   - Itnory's default **AMS-Sealed** profile stores ciphertext only and never accepts plaintext or encryption keys. Running the agent locally ensures encryption happens on-device before any bytes leave the machine.
4. **Foundation for local decryption, search, and MCP bridging**
   - Because Sealed records cannot be full-text searched on the server, the local agent also provides the natural place for future client-side decryption, local search indexing, and local MCP ([`src/mcp.mjs`](../src/mcp.mjs)) integration.

---

## 2. 아키텍처 및 동작 구조 / Architecture & Data Flow

```text
+-------------------------------------------------------------------+
|  User PC (Local Trust Boundary / 사용자 PC - 로컬 신뢰 경계)       |
|                                                                   |
|  +----------------------+      +-------------------------------+  |
|  | Obsidian Vault       | ---> | 1. Vault Watcher & Scanner    |  |
|  | (*.md, frontmatter,  | <--- |    OS fs events + debounce +  |  |
|  |  .ams/ sidecar)      |      |    SHA-256 diff & ignore list |  |
|  +----------------------+      +---------------+---------------+  |
|                                                |                  |
|                                                v                  |
|  +----------------------+      +-------------------------------+  |
|  | OS Keychain /        | ---> | 2. Local State & Crypto Engine|  |
|  | Credential Store     |      |    - SQLite sync index/queue  |  |
|  | (Master Key + Token) |      |    - AES-256-GCM (AMS-Sealed) |  |
|  +----------------------+      |    - Fail-closed plaintext    |  |
|                                |      guard (content = null)   |  |
|                                +---------------+---------------+  |
|                                                |                  |
|                                                v                  |
|                                +-------------------------------+  |
|                                | 3. Itnory Sync Client         |  |
|                                |    HTTPS/TLS, Bearer JWT,     |  |
|                                |    batching & retry backoff   |  |
|                                +---------------+---------------+  |
+------------------------------------------------|------------------+
                                                 |  Ciphertext + Envelope
                                                 |  Metadata ONLY (TLS)
                                                 v
                         +------------------------------------------+
                         | Itnory Provider (Cloud / Operator-Blind) |
                         | POST /records, GET /records/:id,         |
                         | DELETE /records/:id, GET /export, ...    |
                         +------------------------------------------+
```

### 2.1 Vault 폴더 감시 / Vault Folder Watcher

- **한국어:**
  - OS 네이티브 파일 시스템 감시(`fs.watch` / FSEvents / ReadDirectoryChangesW / inotify)로 지정된 Vault 경로의 생성·수정·이름 변경·삭제 이벤트를 감지합니다.
  - 편집 중 과도한 동기화를 막기 위해 파일별 디바운스(예: 1~2초)와 `SHA-256` 콘텐츠 해시 비교를 적용해 실제 변경된 파일만 처리합니다.
  - 시작 시 및 주기적(예: 15분마다) 전체 스캔(reconciliation)을 수행해 PC 절전·재시작 중 놓친 파일 변경을 보정합니다.
  - `.obsidian/`, `.trash/`, `.git/`, 임시 파일(`*.tmp`, `*.swp`, `.DS_Store`) 및 사용자 지정 `.itnoryignore` 패턴은 감시 대상에서 제외합니다.
  - 레코드 매핑(`ams_id`, `ams_supersedes`, `ams_status`, `.ams/` 사이드카)은 [`docs/connectors/mapping.md`](./connectors/mapping.md)의 Obsidian Vault 규격을 따릅니다.
- **English:**
  - Watches the configured vault directory using OS-native filesystem events (`fs.watch` / FSEvents / ReadDirectoryChangesW / inotify) for file create, modify, rename, and delete events.
  - Applies per-file debouncing (e.g., 1–2 s) and `SHA-256` content hashing so only genuine content changes trigger sync operations.
  - Runs a startup and periodic reconciliation scan (e.g., every 15 minutes) to catch any changes missed during sleep or restarts.
  - Excludes `.obsidian/`, `.trash/`, `.git/`, temporary files (`*.tmp`, `*.swp`, `.DS_Store`), and user-defined `.itnoryignore` patterns.
  - Follows the Obsidian Vault mapping specification (`ams_id`, `ams_supersedes`, `ams_status`, `.ams/` sidecar) in [`docs/connectors/mapping.md`](./connectors/mapping.md).

### 2.2 클라이언트 암호화 / Client-Side Encryption

- **한국어:**
  - 기본 프로파일은 **AMS-Sealed**입니다. 마크다운 본문(및 민감 frontmatter)을 로컬에서 **AES-256-GCM**으로 암호화하며, 모든 레코드 버전마다 암호학적으로 안전한 새 96-bit IV(nonce)를 생성합니다.
  - 암호문 페이로드는 `base64url` 인코딩된 구조(`alg`, `kid`, `iv`, `ct`, `tag`)로 직렬화하여 `ciphertext` 필드에 담고, `content`는 항상 `null`로 고정합니다.
  - 송신 직전 로컬 게이트에서 `profile === "sealed"`일 때 `content === null`인지 재검증하여 평문 유출을 원천 차단합니다(Fail-Closed).
  - 암호화되지 않는 AMS 엔벨로프 메타데이터(`id`, `owner`, `profile`, `type`, `provenance`, `derived_from`, `supersedes`, `created_at`)에는 민감 개인정보(PII)나 로컬 절대 경로를 넣지 않습니다(`provenance.source`는 예: `"pc-agent:obsidian"`처럼 비식별 값만 사용).
- **English:**
  - Defaults to the **AMS-Sealed** profile. Markdown bodies (and sensitive frontmatter) are encrypted locally with **AES-256-GCM** using a freshly generated 96-bit random IV (nonce) for every record version.
  - The encrypted payload is serialized as `base64url` (`alg`, `kid`, `iv`, `ct`, `tag`) into `ciphertext`, while `content` is strictly set to `null`.
  - A local pre-flight guard verifies `content === null` for every `sealed` record before transmission (fail-closed).
  - Unencrypted AMS envelope metadata (`id`, `owner`, `profile`, `type`, `provenance`, `derived_from`, `supersedes`, `created_at`) must not contain PII or raw local file paths (e.g., `provenance.source` uses a non-identifying value such as `"pc-agent:obsidian"`).

### 2.3 Itnory 동기화 / Itnory Synchronization

- **한국어:**
  - **로컬 상태 저장소:** 로컬 SQLite(예: `~/.local/share/itnory-agent/state.db`)에 `파일 경로 ↔ ams_id ↔ 해시 ↔ 원격 커서` 매핑과 오프라인 대기 큐를 유지합니다.
  - **불변 버전 관리 (`supersedes`):** 기존 노트가 수정되면 기존 레코드를 덮어쓰지 않고 새 `MemoryRecord`를 암호화해 업로드하며 `supersedes`로 이전 레코드를 연결합니다.
  - **삭제 전파 (`forget`):** 추적 중이던 파일이 삭제되면(정책에 따라 확인 후) `DELETE /records/:id`를 호출해 연쇄 `forget`을 수행하고 로컬 `.ams/tombstones.jsonl`에 기록합니다. 삭제(tombstone)는 지연된 편집보다 항상 우선합니다(Negative-wins).
  - **프로바이더 한도 및 재시도:** 업로드 전 프로바이더 제한([`src/store.mjs`](../src/store.mjs): 레코드당 최대 `256 KiB`, 사용자당 최대 `10,000`건)을 사전 검증하고, 대용량 노트는 청킹 또는 경고 처리합니다. 네트워크 오류나 `429`/`5xx` 응답 시 지수 백오프(exponential backoff)로 재시도합니다.
  - **API 매핑 / Provider Endpoints Used:**
    - `POST /records` — 암호화된 신규/갱신 레코드 업로드 / Upload encrypted new or superseding record
    - `GET /records/:id`, `GET /export` — 원격 암호문 조회 및 초기/복구 동기화 / Fetch remote ciphertext and initial/recovery sync
    - `DELETE /records/:id` — 삭제 전파(연쇄 `forget`) / Propagate deletions (cascading `forget`)
    - `POST /import` — 백업 번들 명시적 복원 / Explicit restore from an export bundle
- **English:**
  - **Local state store:** Maintains a local SQLite database (e.g., `~/.local/share/itnory-agent/state.db`) tracking `file path ↔ ams_id ↔ content hash ↔ sync cursor` plus an offline retry queue.
  - **Immutable versioning (`supersedes`):** When an existing note changes, the agent encrypts and uploads a new `MemoryRecord` linked via `supersedes` rather than overwriting the previous record in place.
  - **Deletion propagation (`forget`):** When a tracked file is deleted (subject to policy), the agent calls `DELETE /records/:id` for cascading `forget` and records the tombstone in `.ams/tombstones.jsonl`. Tombstones always take precedence over stale edits (negative-wins).
  - **Provider limits & retries:** Validates provider caps ([`src/store.mjs`](../src/store.mjs): `256 KiB` per record, `10,000` records per user) before upload, handling oversized notes via chunking or warning. Transient network errors and `429`/`5xx` responses use exponential backoff.

---

## 3. 설치 및 실행 방법 (계획 UX) / Installation & Usage (Planned UX)

> 아래 명령과 경로는 설계 사양이며, 구현 단계에서 패키지명과 배포 채널이 확정됩니다.
> The commands and paths below describe the planned user experience; exact package names and release channels will be finalized during implementation.

### 3.1 설치 / Installation

- **한국어:** 단일 실행 바이너리(macOS/Windows/Linux) 또는 Node.js(LTS 22+) CLI 패키지로 배포하는 것을 목표로 합니다.
- **English:** Targeted for distribution as a standalone binary (macOS/Windows/Linux) or a Node.js (LTS 22+) CLI package.

```bash
# Option A: npm (Node.js 22+)
npm install -g @itnory/pc-agent

# Option B: macOS (Homebrew, planned)
brew install allenlabs/tap/itnory-agent
```

### 3.2 초기 설정 / Initial Setup

```bash
# 1. Initialize vault path, sign in to Itnory, and generate local Sealed key
#    Vault 경로 등록, Itnory 인증, 로컬 Sealed 키 생성 (OS 키체인 저장)
itnory-agent init --vault "/path/to/MyObsidianVault"

# 2. Display / verify offline recovery key backup
#    오프라인 복구 키 백업 확인 (키 분실 시 복구 불가)
itnory-agent key export-recovery
```

설정 파일 예시 (`~/.config/itnory-agent/config.json`) — **암호화 키와 인증 토큰은 이 파일에 저장하지 않고 OS 키체인에만 저장합니다 / Never store encryption keys or auth tokens in this file; keep them in the OS keychain:**

```json
{
  "endpoint": "https://api.itnory.example",
  "profile": "sealed",
  "vaultPath": "/Users/alice/Documents/ObsidianVault",
  "include": ["AMS/**/*.md"],
  "ignore": [".obsidian/**", ".trash/**", ".git/**", "**/*.tmp"],
  "debounceMs": 1500,
  "reconcileIntervalMinutes": 15,
  "keyRef": "keychain:itnory-sealed-master-v1"
}
```

### 3.3 실행 및 백그라운드 서비스 / Running & Background Service

```bash
# Foreground run (useful for initial verification and debugging)
# 포그라운드 실행 (초기 검증 및 디버깅용)
itnory-agent start

# One-shot manual sync / 수동 1회 동기화
itnory-agent sync --once

# Check sync status, queue depth, and last error / 상태 확인
itnory-agent status

# Register as OS background service (starts automatically on login)
# OS 백그라운드 서비스 등록 (로그인 시 자동 실행)
#   - macOS:   launchd (~/Library/LaunchAgents/com.allenlabs.itnory-agent.plist)
#   - Linux:   systemd --user (~/.config/systemd/user/itnory-agent.service)
#   - Windows: Task Scheduler / Windows Service
itnory-agent service install
itnory-agent service uninstall
```

---

## 4. 보안 설계 / Security Design

| 영역 / Area | 설계 원칙 (한국어) | Design Principle (English) |
|---|---|---|
| **키 보관 / Key Custody** | 암호화 키는 **로컬 기기에만** 생성·저장되며(macOS Keychain, Windows DPAPI/Credential Manager, Linux Secret Service) Itnory 서버로 절대 전송되지 않음. | Encryption keys are generated and stored **strictly locally** (macOS Keychain, Windows DPAPI/Credential Manager, Linux Secret Service) and are never sent to Itnory. |
| **평문 격리 / Plaintext Boundary** | **평문은 기기 밖으로 절대 나가지 않음.** 에이전트 송신 게이트와 Itnory 프로바이더([`src/store.mjs`](../src/store.mjs))가 이중으로 `sealed` 평문을 차단(Fail-Closed). | **Plaintext never leaves the device.** Both the agent pre-flight guard and the Itnory provider ([`src/store.mjs`](../src/store.mjs)) reject plaintext on `sealed` records (defense in depth). |
| **전송 보안 / Transport** | 모든 통신은 HTTPS(TLS 1.2+/1.3)로 암호화. 인증 토큰은 단기 액세스 토큰 + 키체인 보관, 로그 출력 금지. | All traffic uses HTTPS (TLS 1.2+/1.3). Auth tokens are short-lived, stored in the OS keychain, and never logged. |
| **메타데이터 최소화 / Metadata Minimization** | 암호화되지 않는 `provenance`·엔벨로프 필드에 노트 제목·로컬 경로·PII를 넣지 않음([`docs/privacy.md`](./privacy.md) §2.3 준수). | Never place note titles, local file paths, or PII in unencrypted `provenance` or envelope fields (per [`docs/privacy.md`](./privacy.md) §2.3). |
| **파일 시스템 최소 권한 / Least Privilege FS** | 사용자가 명시한 `vaultPath` 하위만 접근하며, 경로 순회(`..`) 및 Vault 외부로 향하는 심볼릭 링크를 차단. | Restricts filesystem access strictly to the configured `vaultPath`, blocking path traversal (`..`) and symlinks escaping the vault. |
| **로그·크래시 안전성 / Safe Diagnostics** | 로그·에러 리포트에는 파일 본문, 키, 토큰, 복호화된 내용을 절대 기록하지 않음. | Logs and crash reports must never include note contents, keys, tokens, or decrypted payloads. |

- **한국어 (키 복구 및 암호화 소거):** Itnory는 Zero-Knowledge 구조이므로 운영자도 암호문을 복호화하거나 분실된 키를 복구할 수 없습니다. 사용자는 초기 설정 시 복구 키를 안전한 오프라인 매체(또는 비밀번호 관리자)에 백업해야 합니다. 반대로 로컬 키를 영구 폐기하면 서버에 남아 있는 모든 Sealed 암호문을 즉시 해독 불가능하게 만드는 **암호화 소거(Cryptographic Erasure)**로 활용할 수 있습니다. 평문이 기기 밖으로 유출되는 경로는 [`SECURITY.md`](../SECURITY.md) 기준 치명적(critical) 취약점으로 취급합니다.
- **English (Key Recovery & Cryptographic Erasure):** Under Zero-Knowledge custody, Itnory operators cannot decrypt Sealed records or recover lost keys. Users must back up their recovery key offline (or in a password manager) during setup. Conversely, permanently destroying the local key performs immediate **cryptographic erasure**, rendering all corresponding server-side ciphertext permanently unreadable. Any path that leaks Sealed plaintext off-device is treated as a critical vulnerability per [`SECURITY.md`](../SECURITY.md).

---

## 5. 한계 및 트레이드오프 / Limitations & Trade-offs

### 한국어

1. **PC가 꺼지거나 절전 모드일 때 동기화 중단**
   - 로컬 에이전트는 사용자 PC에서 실행되는 프로세스이므로, PC 전원이 꺼지거나 절전(sleep/hibernate) 상태이거나 오프라인이면 동기화가 즉시 멈춥니다.
   - PC가 다시 켜지고 네트워크가 복구되면 누적된 변경분을 일괄(catch-up) 동기화합니다. 상시(24/7) 백그라운드 동기화가 필요하면 항상 켜져 있는 기기(홈 서버/미니 PC 등)에서 실행해야 합니다.
2. **모바일 단독 Vault 변경의 즉시 반영 불가**
   - 스마트폰에서 Obsidian 노트를 수정하더라도, 해당 변경 파일이 PC의 로컬 Vault에 동기화되고 PC 에이전트가 실행 중일 때만 Itnory로 암호화 업로드됩니다.
3. **키 분실 시 데이터 영구 복구 불가**
   - 키가 로컬에만 존재하므로 기기 고장·초기화 등으로 키와 복구 백업을 모두 잃어버리면 Itnory에 저장된 Sealed 레코드는 복호화할 수 없습니다.
4. **서버 측 전문 검색 불가**
   - Itnory 서버는 암호문만 보유하므로 서버 측 키워드/의미 검색이 불가능합니다. 검색은 로컬 기기에서 복호화한 인덱스를 통해 수행해야 합니다.
5. **다중 PC 동시 편집 충돌 및 OS 감시 한계**
   - 여러 PC에서 같은 Vault를 동시에 편집하거나 서드파티 클라우드 드라이브(iCloud/Dropbox/OneDrive)와 함께 사용할 경우 파일 잠금 경합이나 동기화 충돌이 발생할 수 있습니다. 에이전트는 기존 ID를 덮어쓰지 않고 `supersedes` 분기 레코드로 안전하게 보존하지만, 최종 병합은 사용자 확인이 필요할 수 있습니다.
   - 파일 수가 매우 많은 Vault에서는 Linux `inotify` 워치 상한(`fs.inotify.max_user_watches`) 조정이 필요할 수 있습니다.
6. **외부 히스토리의 평문 잔존**
   - 에이전트가 `forget`을 수행하더라도 Obsidian 내장 File Recovery, `.trash/`, OS 휴지통, Git 히스토리, 서드파티 Sync 버전 기록에 과거 평문이 남아 있을 수 있습니다.

### English

1. **Sync stops when the PC is off or asleep**
   - Because the agent runs locally on the user's machine, synchronization halts whenever the PC is powered off, sleeping/hibernating, or offline.
   - Once the PC wakes and reconnects, the agent performs a catch-up sync for pending changes. Always-on (24/7) sync requires running the agent on an always-on machine (e.g., a home server or mini PC).
2. **No direct mobile-only vault sync**
   - Edits made in Obsidian on a mobile device are not uploaded to Itnory until those files reach the PC's local vault and the PC agent is running.
3. **Permanent data loss if encryption keys are lost**
   - Because keys remain strictly local, losing both the device key and the offline recovery backup makes all stored Sealed ciphertext permanently unrecoverable.
4. **No server-side full-text search**
   - Itnory only holds ciphertext for Sealed records and cannot index or search their contents on the server; search must happen locally after decryption.
5. **Multi-PC edit conflicts and OS watcher constraints**
   - Running the agent across multiple PCs on a shared vault—or alongside third-party cloud drives (iCloud/Dropbox/OneDrive)—can cause file-lock contention or edit conflicts. The agent avoids silent overwrites by creating immutable `supersedes` branches, but manual reconciliation may still be needed.
   - Very large vaults on Linux may require raising `fs.inotify.max_user_watches`.
6. **Residual plaintext outside agent control**
   - Even after `forget` removes tracked files and cloud ciphertext, prior plaintext copies may persist in Obsidian File Recovery, `.trash/`, the OS recycle bin, Git history, or third-party sync version history.

---

## 참고 문서 / References

- [README](../README.md) — AMS 프로파일 및 내보내기/복원 규격 / AMS profiles & export/restore semantics
- [Security Policy](../SECURITY.md) — Sealed 평문 유출 치명 취약점 정책 / Plaintext leakage policy
- [Privacy Policy (Draft)](./privacy.md) — §2.1 AMS-Sealed, §2.3 엔벨로프 메타데이터 / AMS-Sealed & envelope metadata
- [Connector Field Mapping](./connectors/mapping.md) — §3 Obsidian Vault 매핑 규격 / Obsidian Vault mapping spec
- [Google Drive Connector Design](./connectors/google-drive.md) — 참고용 커넥터 설계 형식 / Reference connector design style
