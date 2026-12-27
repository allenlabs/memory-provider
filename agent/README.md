# PC 로컬 에이전트

Node 24에서 별도 설치 없이 한 번 동기화한다.

```sh
node agent/cli.mjs sync --vault ./vault --server http://127.0.0.1:8787 --token "$TOKEN"
```

숨김 경로와 심볼릭 링크는 제외한다. 다음과 같이 평면 frontmatter로 표시한 노트를 사용한다. 최초 업로드에는 ams_id를 생략할 수 있다.

```md
---
profile: assist
sensitivity: internal
---
회의 메모
```

- assist는 평문을 전송하며 Provider의 활성 Assist 권한이 필요하다.
- sealed(기본값)와 share는 각각 ams-sealed, ams-share 코드 블록에 미리 암호화한 한 줄의 Base64 또는 Base64URL 암호문을 넣는다. 에이전트는 암복호화를 수행하지 않는다.
- GET /export로 비교한 뒤 새 노트를 POST /records로 올리고 서버 ID를 원본에 기록한다. 민감도는 provenance.sensitivity에도 저장한다. 원격에만 있는 활성 레코드는 vault 루트에 ID.md로 생성한다.
- 동일 ID의 내용이 다르면 중단한다. 삭제는 전파하지 않는다. 업로드와 로컬 ID 저장은 별도 단계이므로 중간 실패 시 재시도 전에 서버의 중복 여부를 확인한다.
- 지속 감시에는 vault.mjs의 watchVault(vault, (event, name) => ...)를 사용하고 반환된 watcher.close()로 종료한다. 감시 자체는 네트워크 요청을 보내지 않는다.
