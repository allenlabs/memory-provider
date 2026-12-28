import { resolveProviderMode, providerModeUrl } from "../../src/mode.mjs";

const translations = {
  ko: {
    title: "Itnory — AI 에이전트를 위한 나만의 메모리",
    beta: "베타 기간 무료",
    modeLabel: "현재 모드",
    modeCurrentBadge: "현재 모드",
    modeSealedName: "Sealed",
    modeConnectedName: "Connected",
    modeAllName: "Sealed + Connected",
    modeSealedDesc: "암호문 전용 — Sealed 프로파일 연산만 허용해요.",
    modeConnectedDesc: "Share · Assist · 커넥터 평문 연산만 허용해요.",
    modeAllDesc: "모든 프로파일(Sealed · Connected)이 활성화되어 있어요.",
    modeSwitchToConnected: "Connected 모드로 이동",
    modeSwitchToSealed: "Sealed 모드로 이동",
    modeBackToPortal: "메인으로 돌아가기",
    portalTitle: "Itnory — 모드 선택 (Sealed / Connected)",
    portalBadge: "메인 포털",
    portalModeDesc: "모드 선택 및 대기 명단 전용 포털이에요. 데이터 API는 각 모드 서브도메인에서 제공돼요.",
    portalHeadline: "내 메모리의 보호 수준을<br>직접 선택하세요",
    portalIntro: "Itnory는 보안 보장을 물리적으로 분리하기 위해 Sealed와 Connected 두 모드를 별도 서브도메인으로 운영해요. 아래에서 각 모드의 설명과 보장 범위를 확인한 뒤 원하는 모드로 이동하거나, 먼저 베타 대기 명단에 등록해 보세요.",
    portalChooseLabel: "모드 선택",
    portalGuaranteeLabel: "보장 범위",
    portalSealedBadge: "암호문 전용",
    portalSealedSummary: "메모리를 Itnory로 보내기 전에 내 기기에서 암호화해요. 암호화된 메모리만 저장되며 Itnory 운영자도 내용을 읽을 수 없어요. Sealed 프로파일 연산과 암호문 외부 저장소 동기화만 허용돼요.",
    portalSealedGuarantee: "Itnory Provider(서버·DB·운영자)는 평문이나 복호화 키를 절대 보지 못해요. 단, Notion, EdgeEver, Obsidian 같은 외부 저장소를 선택하면 해당 외부 저장소 운영자에 대해서는 보장하지 않아요.",
    portalSealedCta: "Sealed 모드로 이동",
    portalConnectedBadge: "공유 · Assist · 커넥터",
    portalConnectedSummary: "원하는 메모리만 골라 지정한 사람과 공유(Share)할 수 있고, 내가 Assist 접근을 직접 허용한 경우에만 메모리 원문을 검색·처리해요. 외부 커넥터 평문 동기화도 명시적 connector_plaintext grant 하에서만 동작해요.",
    portalConnectedGuarantee: "Share 레코드는 암호문으로만 저장돼요. Assist 평문 저장·검색과 외부 커넥터 평문 전송은 사용자가 명시적으로 발급한 grant 범위 내에서만 허용되며 모든 노출이 기록돼요. Sealed 배포와 DB·JWT audience가 물리적으로 분리돼요.",
    portalConnectedCta: "Connected 모드로 이동",
    portalApiNotice: "이 메인 포털은 모드 선택과 대기 명단 등록 전용이에요. 데이터 API(/records, /search, /grants 등)는 선택한 모드의 서브도메인에서만 호출할 수 있어요. 모드 간 이동은 설정 변경이 아니라 export/import 마이그레이션으로 진행돼요.",
    portalWaitlistTitle: "베타 대기 명단 등록",
    headline: "AI 에이전트는 기억하고<br>내 정보는 내가 지켜요",
    intro: "AI 에이전트가 내 취향과 진행 중인 프로젝트를 기억해요. Sealed를 쓰면 메모리를 Itnory로 보내기 전에 내 기기에서 암호화해요. 암호를 풀 수 있는 키는 나만 가지고 있어요.",
    email: "이메일 주소",
    join: "대기 명단에 등록하기",
    note: "베타 기간에는 두 요금제 모두 무료예요. 결제할 필요 없이 이용해 보세요.",
    plans: "베타 요금제",
    sealed: "Itnory에는 암호화된 메모리만 저장돼요. Itnory 운영자도 내용을 읽을 수 없어요.",
    connected: "원하는 메모리만 골라 내가 지정한 사람과 공유할 수 있어요. Itnory는 내가 Assist 접근을 직접 허용한 경우에만 메모리 원문을 처리할 수 있어요.",
    scope: "Sealed 보장은 Itnory Provider가 내용을 읽을 수 없다는 뜻이에요. Notion, EdgeEver, Obsidian 같은 외부 저장소를 선택하면 그 저장소 운영자에 대해서는 보장하지 않아요. 외부 저장소에 평문을 넣는 것은 사용자의 명시적 선택이에요.",
    joining: "등록 중…",
    invalid: "이메일 주소를 확인해 주세요.",
    success: "대기 명단에 등록됐어요. 초대장이 준비되면 이메일로 보내드릴게요.",
    failure: "이메일 주소를 저장하지 못했어요. 다시 시도해 주세요.",
    language: "언어 선택",
    connectBadge: "외부 저장소",
    connectTitle: "Notion 연결",
    connectIntro: "내 Notion 데이터베이스에 Itnory 메모리를 동기화할 수 있어요. Notion 토큰은 서버에 저장되거나 기록되지 않으며 요청 시에만 일회성으로 사용돼요. 원하면 이 브라우저의 localStorage에만 보관할 수 있어요.",
    plaintextWarningTitle: "평문 grant 경고:",
    plaintextWarning: "Sealed/Share 암호문은 별도 권한 없이 동기화돼요. Assist 평문 레코드를 Notion으로 보내려면 명시적인 connector_plaintext grant가 필요해요. 평문이 Notion에 저장되면 Notion 운영자 및 워크스페이스 권한 범위에 노출되며 Sealed 보장이 적용되지 않아요.",
    apiTokenLabel: "Itnory 액세스 토큰 (Bearer)",
    apiTokenPlaceholder: "내 Itnory Bearer 토큰",
    notionTokenLabel: "Notion Integration 토큰",
    notionTokenPlaceholder: "secret_... 또는 ntn_...",
    databaseIdLabel: "Notion 데이터베이스 ID",
    databaseIdPlaceholder: "32자리 데이터베이스 ID 또는 UUID",
    rememberToken: "이 브라우저 localStorage에 토큰 저장",
    savedTokenLabel: "저장된 토큰:",
    savedTokenNone: "없음 (요청 시에만 사용)",
    testToken: "토큰 유효성 검사",
    syncNow: "지금 동기화",
    rotateToken: "새 토큰으로 교체 (Rotate)",
    deleteToken: "저장된 토큰 삭제",
    connectTesting: "Notion 토큰 유효성을 검사하는 중…",
    connectTestValid: "Notion 토큰이 유효해요.",
    connectTestValidDb: "Notion 토큰과 데이터베이스({db}) 접근이 확인됐어요.",
    connectTestInvalid: "Notion 토큰이 유효하지 않아요.",
    connectTestDbDenied: "토큰은 유효하지만 데이터베이스에 접근할 수 없어요. Integration 공유 설정을 확인해 주세요.",
    connectSyncing: "Notion으로 레코드를 동기화하는 중…",
    connectSynced: "동기화 완료: {pushed}건 전송, {skipped}건 건너뜀.",
    connectSavedLocal: "토큰을 이 브라우저의 localStorage에 저장했어요. 서버에는 저장되지 않아요.",
    connectRotated: "저장된 Notion 토큰을 새 토큰으로 교체했어요.",
    connectRotatePrompt: "교체할 새 Notion 토큰을 입력한 뒤 다시 눌러 주세요.",
    connectDeleted: "브라우저에 저장된 Notion 토큰을 삭제했어요.",
    connectUnauthorized: "Itnory 액세스 토큰을 확인해 주세요.",
    connectInvalid: "Notion 토큰과 데이터베이스 ID를 확인해 주세요.",
    connectTokenRequired: "Notion 토큰을 입력해 주세요.",
    connectError: "요청을 처리하지 못했어요. 잠시 후 다시 시도해 주세요.",
    edgeeverTitle: "EdgeEver 연결",
    edgeeverIntro: "토큰은 Itnory 서버에 저장되지 않아요. 요청할 때만 사용되고, 아래 체크를 켜면 이 브라우저(localStorage)에만 저장돼요.",
    edgeeverBaseUrl: "EdgeEver 주소",
    edgeeverToken: "토큰",
    edgeeverSave: "이 브라우저에 토큰 저장",
    edgeeverTest: "연결 테스트",
    edgeeverTesting: "확인 중…",
    edgeeverOk: "연결됐어요.",
    edgeeverFail: "연결에 실패했어요. 주소와 토큰을 확인해 주세요.",
    edgeeverSaved: "저장된 토큰",
    edgeeverRotate: "토큰 교체",
    edgeeverRotateMsg: "기존 토큰을 지웠어요. 새 토큰을 입력하고 연결 테스트를 눌러 주세요.",
    edgeeverDelete: "삭제",
    edgeeverDeleteConfirm: "이 브라우저에 저장된 EdgeEver 토큰을 삭제할까요?",
    edgeeverDeleted: "저장된 연결 정보를 삭제했어요.",
    edgeeverNoJs: "연결 테스트에는 자바스크립트가 필요해요.",
    inviteTitle: "초대 코드가 있으신가요?",
    inviteIntro: "대기 명단에 등록한 이메일과 받은 초대 코드를 입력해 주세요. 확인되면 베타 크레딧 $100이 바로 지급되고 아래에 액세스 토큰이 발급돼요.",
    inviteEmailLabel: "대기 명단 이메일",
    inviteCodeLabel: "초대 코드",
    inviteSubmit: "초대 코드 사용하기",
    inviteChecking: "초대 코드를 확인하는 중…",
    inviteSuccess: "가입이 완료됐어요. 베타 크레딧 $100이 지급됐어요. 액세스 토큰을 안전하게 보관해 주세요.",
    inviteTokenLabel: "Itnory 액세스 토큰 (Bearer)",
    inviteInvalid: "초대 코드를 확인해 주세요.",
    inviteExpired: "초대 코드가 만료됐어요. 관리자에게 새 코드를 요청해 주세요.",
    inviteUsed: "이미 사용된 초대 코드예요.",
    inviteEmailMismatch: "대기 명단에 등록한 이메일과 일치하지 않아요.",
    inviteFailure: "요청을 처리하지 못했어요. 잠시 후 다시 시도해 주세요.",
    inviteSuccessExisting: "이미 가입된 계정이에요. 액세스 토큰을 다시 발급해 드려요. 안전하게 보관해 주세요.",
    inviteNoJs: "자바스크립트가 꺼져 있으면 결과가 원시 JSON으로 표시돼요."
  },
  en: {
    title: "Itnory — Private memory for AI agents",
    beta: "Free beta",
    modeLabel: "Current mode",
    modeCurrentBadge: "Current mode",
    modeSealedName: "Sealed",
    modeConnectedName: "Connected",
    modeAllName: "Sealed + Connected",
    modeSealedDesc: "Ciphertext-only — accepts Sealed profile operations only.",
    modeConnectedDesc: "Handles Share, Assist, and connector plaintext operations only.",
    modeAllDesc: "All profiles (Sealed and Connected) are enabled on this instance.",
    modeSwitchToConnected: "Switch to Connected mode",
    modeSwitchToSealed: "Switch to Sealed mode",
    modeBackToPortal: "Back to main portal",
    portalTitle: "Itnory — Choose a Mode (Sealed / Connected)",
    portalBadge: "Main portal",
    portalModeDesc: "Mode selection and waitlist portal only. Data APIs are served on each mode’s dedicated subdomain.",
    portalHeadline: "Choose how your<br>agent memory is protected",
    portalIntro: "Itnory operates Sealed and Connected as two physically separated deployments on dedicated subdomains. Review each mode’s description and guarantee scope below to open the mode you need, or join the beta waitlist first.",
    portalChooseLabel: "Choose a provider mode",
    portalGuaranteeLabel: "Guarantee scope",
    portalSealedBadge: "Ciphertext only",
    portalSealedSummary: "Your device encrypts each memory before it reaches Itnory. Only encrypted memory content is stored, so even our operators can’t read it. Accepts Sealed profile operations and ciphertext-only external sync.",
    portalSealedGuarantee: "The Itnory Provider (servers, database, and operators) never sees plaintext or decryption keys. If you choose an external store such as Notion, EdgeEver, or Obsidian, that guarantee doesn’t cover the external store’s operator.",
    portalSealedCta: "Open Sealed mode",
    portalConnectedBadge: "Share · Assist · Connectors",
    portalConnectedSummary: "Share selected memories with chosen recipients (Share), and let Itnory search or process readable content only when you explicitly grant Assist access. External connector plaintext sync also requires an explicit connector_plaintext grant.",
    portalConnectedGuarantee: "Share records remain ciphertext-only. Assist plaintext storage, server-side search, and external connector plaintext sync occur only within explicit user grants with exposure logging. Physically separated from Sealed with its own database and JWT audience.",
    portalConnectedCta: "Open Connected mode",
    portalApiNotice: "This main portal is for mode selection and waitlist registration only. Data APIs (such as /records, /search, and /grants) are served exclusively on each mode’s subdomain. Switching modes requires an explicit export/import migration, not an in-place toggle.",
    portalWaitlistTitle: "Join the beta waitlist",
    headline: "Memory for your agents.<br>Private by design.",
    intro: "Let your AI agents remember your preferences and projects. With Sealed, your device encrypts each memory before it reaches Itnory. Only you hold the keys.",
    email: "Email address",
    join: "Join the waitlist",
    note: "Both plans are free during beta. No payment required.",
    plans: "Beta plans",
    sealed: "Operator-blind storage. Itnory stores only encrypted memory content. Even our operators can’t read it.",
    connected: "Share selected memories with recipients you choose. Itnory can process readable content only when you explicitly grant Assist access.",
    scope: "The Sealed guarantee means the Itnory Provider can’t read your content. If you choose an external store such as Notion, EdgeEver, or Obsidian, that guarantee doesn’t cover the external store’s operator. Putting plaintext into an external store is your explicit choice.",
    joining: "Joining…",
    invalid: "Please check your email address.",
    success: "You’re on the waitlist. We’ll email you when your invite is ready.",
    failure: "We couldn’t save your email. Please try again.",
    language: "Language",
    connectBadge: "External store",
    connectTitle: "Connect Notion",
    connectIntro: "Sync Itnory memories to your Notion database. Your Notion token is never stored or logged on the server — it is used only for each request. Optionally keep it only in this browser’s localStorage.",
    plaintextWarningTitle: "Plaintext grant warning:",
    plaintextWarning: "Sealed and Share ciphertexts sync without extra permission. Pushing Assist plaintext records to Notion requires an explicit connector_plaintext grant. Once stored as plaintext in Notion, the content is subject to Notion’s operator and workspace permissions and is outside the Sealed guarantee.",
    apiTokenLabel: "Itnory access token (Bearer)",
    apiTokenPlaceholder: "Your Itnory Bearer token",
    notionTokenLabel: "Notion integration token",
    notionTokenPlaceholder: "secret_... or ntn_...",
    databaseIdLabel: "Notion database ID",
    databaseIdPlaceholder: "32-char database ID or UUID",
    rememberToken: "Save token in browser localStorage",
    savedTokenLabel: "Saved token:",
    savedTokenNone: "None (sent per request only)",
    testToken: "Test token",
    syncNow: "Sync now",
    rotateToken: "Rotate token",
    deleteToken: "Delete saved token",
    connectTesting: "Testing Notion token…",
    connectTestValid: "Notion token is valid.",
    connectTestValidDb: "Notion token and database ({db}) access verified.",
    connectTestInvalid: "Notion token is invalid.",
    connectTestDbDenied: "Token is valid, but the database is not accessible. Check integration sharing.",
    connectSyncing: "Syncing records to Notion…",
    connectSynced: "Sync complete: {pushed} pushed, {skipped} skipped.",
    connectSavedLocal: "Saved token in this browser’s localStorage. Nothing was stored on the server.",
    connectRotated: "Replaced saved Notion token with the new token.",
    connectRotatePrompt: "Enter a new Notion token above, then click Rotate again.",
    connectDeleted: "Deleted saved Notion token from this browser.",
    connectUnauthorized: "Please check your Itnory access token.",
    connectInvalid: "Please check your Notion token and database ID.",
    connectTokenRequired: "Please enter a Notion token.",
    connectError: "Something went wrong. Please try again.",
    edgeeverTitle: "EdgeEver connection",
    edgeeverIntro: "Your token is never stored on Itnory’s server. It is used only within each request, and saved in this browser (localStorage) only if you check the box below.",
    edgeeverBaseUrl: "EdgeEver URL",
    edgeeverToken: "Token",
    edgeeverSave: "Save token in this browser",
    edgeeverTest: "Test connection",
    edgeeverTesting: "Testing…",
    edgeeverOk: "Connection verified.",
    edgeeverFail: "Connection failed. Check the URL and token.",
    edgeeverSaved: "Saved token",
    edgeeverRotate: "Rotate token",
    edgeeverRotateMsg: "Old token cleared. Enter the new token and test the connection.",
    edgeeverDelete: "Remove",
    edgeeverDeleteConfirm: "Remove the EdgeEver token saved in this browser?",
    edgeeverDeleted: "Saved connection removed.",
    edgeeverNoJs: "The connection test requires JavaScript.",
    inviteTitle: "Have an invite code?",
    inviteIntro: "Enter the email you joined the waitlist with and the invite code you received. Once verified, $100 in beta credit is added immediately and your access token appears below.",
    inviteEmailLabel: "Waitlist email",
    inviteCodeLabel: "Invite code",
    inviteSubmit: "Redeem invite code",
    inviteChecking: "Checking your invite code…",
    inviteSuccess: "You’re in. $100 in beta credit has been added. Save your access token somewhere safe.",
    inviteTokenLabel: "Itnory access token (Bearer)",
    inviteInvalid: "Please check your invite code.",
    inviteExpired: "This invite code has expired. Ask the admin for a new one.",
    inviteUsed: "This invite code has already been used.",
    inviteEmailMismatch: "This email doesn’t match the one on the waitlist.",
    inviteFailure: "Something went wrong. Please try again.",
    inviteSuccessExisting: "This account already exists. Here is your access token again — save it somewhere safe.",
    inviteNoJs: "Without JavaScript, the result is shown as raw JSON."
  }
};

function preferredLanguage(header) {
  let best = "en";
  let quality = 0;
  for (const entry of (header ?? "").split(",")) {
    const match = /^(ko|en)(?:-[a-z0-9]+)*(?:\s*;\s*q=(0(?:\.\d{0,3})?|1(?:\.0{0,3})?))?$/.exec(entry.trim().toLowerCase());
    if (!match) continue;
    const weight = Number(match[2] ?? 1);
    if (weight > quality) {
      best = match[1];
      quality = weight;
    }
  }
  return best;
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function hostOf(url) {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

function renderModeBar(mode, copy, sealedUrl, connectedUrl, portalUrl) {
  const safeSealedUrl = escapeHtml(sealedUrl);
  const safeConnectedUrl = escapeHtml(connectedUrl);
  const safePortalUrl = escapeHtml(portalUrl);
  const safeSealedHost = escapeHtml(hostOf(sealedUrl));
  const safeConnectedHost = escapeHtml(hostOf(connectedUrl));
  const safePortalHost = escapeHtml(hostOf(portalUrl));
  if (mode === "sealed") {
    return `<section id="provider-mode" class="mode-bar" data-mode="sealed" aria-label="${copy.modeLabel}">
  <div class="mode-info"><strong>${copy.modeLabel}: ${copy.modeSealedName}</strong><span>${copy.modeSealedDesc}</span></div>
  <div class="mode-links">
    <a id="portal-home-link" class="mode-link" href="${safePortalUrl}">&larr; ${copy.modeBackToPortal} (${safePortalHost})</a>
    <a id="other-mode-link" class="mode-link" href="${safeConnectedUrl}">${copy.modeSwitchToConnected} (${safeConnectedHost}) &rarr;</a>
  </div>
</section>`;
  }
  if (mode === "connected") {
    return `<section id="provider-mode" class="mode-bar" data-mode="connected" aria-label="${copy.modeLabel}">
  <div class="mode-info"><strong>${copy.modeLabel}: ${copy.modeConnectedName}</strong><span>${copy.modeConnectedDesc}</span></div>
  <div class="mode-links">
    <a id="portal-home-link" class="mode-link" href="${safePortalUrl}">&larr; ${copy.modeBackToPortal} (${safePortalHost})</a>
    <a id="other-mode-link" class="mode-link" href="${safeSealedUrl}">${copy.modeSwitchToSealed} (${safeSealedHost}) &rarr;</a>
  </div>
</section>`;
  }
  return `<section id="provider-mode" class="mode-bar" data-mode="all" aria-label="${copy.modeLabel}">
  <div class="mode-info"><strong>${copy.modeLabel}: ${copy.modeAllName}</strong><span>${copy.modeAllDesc}</span></div>
  <div class="mode-links">
    <a class="mode-link" href="${safeSealedUrl}">Sealed (${safeSealedHost})</a>
    <a class="mode-link" href="${safeConnectedUrl}">Connected (${safeConnectedHost})</a>
  </div>
</section>`;
}

function renderPortalLanding(lang, copy, { sealedUrl, connectedUrl }) {
  const safeSealedUrl = escapeHtml(sealedUrl);
  const safeConnectedUrl = escapeHtml(connectedUrl);
  const safeSealedHost = escapeHtml(hostOf(sealedUrl));
  const safeConnectedHost = escapeHtml(hostOf(connectedUrl));
  const waitlistText = JSON.stringify({
    joining: copy.joining,
    invalid: copy.invalid,
    success: copy.success,
    failure: copy.failure,
  }).replace(/</g, "\\u003c");
  const html = `<!doctype html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${copy.portalTitle}</title>
<style>
* { box-sizing:border-box }
body { margin:0 auto; width:min(92%,1000px); background:#f7f8f2; color:#123e36; font:17px/1.55 system-ui,sans-serif }
header, .card-head { display:flex; align-items:center; justify-content:space-between; gap:10px; flex-wrap:wrap }
header { padding:22px 0; border-bottom:1px solid #ccd8cd }
header strong { font-size:28px; letter-spacing:-1.5px }
header span { margin-right:auto }
span { background:#d5f6bc; padding:5px 14px; border-radius:30px; font-size:14px; font-weight:600 }
nav a { color:inherit; padding:8px; text-decoration:none }
nav a[aria-current="true"] { font-weight:bold; text-decoration:underline; text-underline-offset:5px }
.mode-bar { display:flex; align-items:center; justify-content:space-between; gap:12px; flex-wrap:wrap; margin:18px 0 0; padding:14px 18px; background:white; border:1px solid #ccd8cd; border-radius:14px; font-size:15px }
.mode-info { display:flex; align-items:center; gap:10px; flex-wrap:wrap }
.mode-info span { background:none; padding:0; border-radius:0; font-weight:400; color:#425f57 }
.hero { text-align:center; padding:clamp(36px,6vw,72px) 0 28px }
h1 { font:normal clamp(38px,6.5vw,72px)/1.05 Georgia,serif; letter-spacing:-.04em; margin:0 }
h2 { margin:0; letter-spacing:-1px }
p { color:#425f57; margin:12px 0 0 }
.hero p { max-width:650px; margin:20px auto 0 }
.mode-choices { display:flex; gap:20px; flex-wrap:wrap; margin:12px 0 32px }
.mode-card { flex:1 1 340px; display:flex; flex-direction:column; background:white; padding:28px; border:1px solid #dbe2d9; border-radius:18px }
.mode-card-badge { background:#eef3ea; color:#123e36 }
.guarantee-box { margin:18px 0 22px; padding:14px 16px; background:#f7f8f2; border:1px solid #dbe2d9; border-radius:12px; font-size:15px; color:#2b4b43 }
.guarantee-box strong { display:block; color:#123e36; margin-bottom:4px }
.mode-cta { display:inline-block; margin-top:auto; padding:13px 18px; border-radius:10px; background:#123e36; color:white; text-decoration:none; font-weight:600; text-align:center }
.mode-cta:hover { background:#216554 }
.waitlist-box { margin:0 0 28px; padding:28px; background:white; border:1px solid #dbe2d9; border-radius:18px }
.waitlist-box form { display:flex; gap:12px; flex-wrap:wrap; max-width:540px; margin:16px 0 0 }
input, button { font:inherit; padding:14px 18px; border-radius:10px }
input { flex:2 1 220px; min-width:0; border:1px solid #96ada2; background:white; color:#123e36 }
button { flex:1 0 auto; background:#123e36; color:white; border:none; cursor:pointer }
button:hover { background:#216554 }
button:disabled { opacity:.55; cursor:not-allowed }
output { display:block; margin-top:12px; font-size:15px; color:#425f57 }
.portal-note { margin:0 0 48px; font-size:15px }
html:lang(ko) { word-break:keep-all }
h1:lang(ko) { font-family:system-ui,sans-serif; line-height:1.2; font-size:clamp(30px,5.5vw,62px) }
</style>
</head>
<body>
<header><strong>Itnory</strong><span>${copy.beta}</span><nav aria-label="${copy.language}">
  <a href="?lang=ko" lang="ko" aria-label="한국어" aria-current="${lang === 'ko'}">KO</a>
  <a href="?lang=en" lang="en" aria-label="English" aria-current="${lang === 'en'}">EN</a>
</nav></header>
<main data-mode="portal">
<section id="provider-mode" class="mode-bar" data-mode="portal" aria-label="${copy.modeLabel}">
  <div class="mode-info"><strong>${copy.portalBadge}</strong><span>${copy.portalModeDesc}</span></div>
</section>
<section class="hero">
<h1>${copy.portalHeadline}</h1>
<p>${copy.portalIntro}</p>
</section>
<section id="mode-selector" class="mode-choices" aria-label="${copy.portalChooseLabel}">
<article id="mode-card-sealed" class="mode-card">
  <div class="card-head"><h2>${copy.modeSealedName}</h2><span class="mode-card-badge">${copy.portalSealedBadge}</span></div>
  <p>${copy.portalSealedSummary}</p>
  <div class="guarantee-box"><strong>${copy.portalGuaranteeLabel}</strong>${copy.portalSealedGuarantee}</div>
  <a id="portal-sealed-link" class="mode-cta" href="${safeSealedUrl}">${copy.portalSealedCta} (${safeSealedHost}) &rarr;</a>
</article>
<article id="mode-card-connected" class="mode-card">
  <div class="card-head"><h2>${copy.modeConnectedName}</h2><span class="mode-card-badge">${copy.portalConnectedBadge}</span></div>
  <p>${copy.portalConnectedSummary}</p>
  <div class="guarantee-box"><strong>${copy.portalGuaranteeLabel}</strong>${copy.portalConnectedGuarantee}</div>
  <a id="portal-connected-link" class="mode-cta" href="${safeConnectedUrl}">${copy.portalConnectedCta} (${safeConnectedHost}) &rarr;</a>
</article>
</section>
<section class="waitlist-box" aria-labelledby="waitlist-title">
  <h2 id="waitlist-title">${copy.portalWaitlistTitle}</h2>
  <p>${copy.note}</p>
  <form id="waitlist-form" action="/api/waitlist" method="post">
    <input type="email" name="email" aria-label="${copy.email}" autocomplete="email" placeholder="you@example.com" required maxlength="254">
    <button>${copy.join}</button>
  </form>
  <output id="waitlist-output" aria-live="polite"></output>
</section>
<p class="portal-note">${copy.portalApiNotice}</p>
<p class="portal-note">${copy.scope}</p>
</main>
<script>
(() => {
const text = ${waitlistText};
const waitlistForm = document.getElementById("waitlist-form");
const waitlistMessage = document.getElementById("waitlist-output");
waitlistForm.addEventListener("submit", async event => {
  event.preventDefault();
  const button = waitlistForm.querySelector("button");
  button.disabled = true;
  waitlistMessage.textContent = text.joining;
  try {
    const response = await fetch(waitlistForm.action, { method: "POST", body: new FormData(waitlistForm) });
    if (response.status === 400) {
      waitlistMessage.textContent = text.invalid;
    } else if (response.ok) {
      waitlistMessage.textContent = text.success;
      waitlistForm.reset();
    } else throw new Error();
  } catch {
    waitlistMessage.textContent = text.failure;
  } finally {
    button.disabled = false;
  }
});
})();
</script>
</body>
</html>`;
  return new Response(html, { headers: {
    "Content-Type": "text/html; charset=utf-8",
    "Content-Language": lang,
    "Vary": "Accept-Language",
  } });
}

export function landing(query, header, env = {}) {
  const lang = query === "ko" || query === "en" ? query : preferredLanguage(header);
  const copy = translations[lang];
  const mode = resolveProviderMode(env);
  const sealedUrl = providerModeUrl("sealed", env);
  const connectedUrl = providerModeUrl("connected", env);
  const portalUrl = providerModeUrl("portal", env);
  if (mode === "portal") {
    return renderPortalLanding(lang, copy, { sealedUrl, connectedUrl });
  }
  const modeBarHtml = renderModeBar(mode, copy, sealedUrl, connectedUrl, portalUrl);
  const sealedCardBadge = mode === "sealed"
    ? `<span class="mode-pill">${copy.modeCurrentBadge}</span>`
    : "";
  const connectedCardBadge = mode === "connected"
    ? `<span class="mode-pill">${copy.modeCurrentBadge}</span>`
    : "";
  const sealedCardLink = mode === "connected"
    ? `<p class="mode-card-link"><a href="${escapeHtml(sealedUrl)}">${copy.modeSwitchToSealed} (${escapeHtml(hostOf(sealedUrl))}) &rarr;</a></p>`
    : "";
  const connectedCardLink = mode === "sealed"
    ? `<p class="mode-card-link"><a href="${escapeHtml(connectedUrl)}">${copy.modeSwitchToConnected} (${escapeHtml(hostOf(connectedUrl))}) &rarr;</a></p>`
    : "";
  const html = `<!doctype html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${copy.title}</title>
<style>
* { box-sizing:border-box }
body { margin:0 auto; width:min(92%,1000px); background:#f7f8f2; color:#123e36; font:17px/1.55 system-ui,sans-serif }
header, article div, .connect-head { display:flex; align-items:center; justify-content:space-between }
header { padding:22px 0; border-bottom:1px solid #ccd8cd }
header strong { font-size:28px; letter-spacing:-1.5px }
span { background:#d5f6bc; padding:5px 14px; border-radius:30px; font-size:14px; font-weight:600 }
.hero { text-align:center; padding:clamp(42px,7vw,80px) 0 32px }
h1 { font:normal clamp(42px,7vw,80px)/1.02 Georgia,serif; letter-spacing:-.05em; margin:0 }
p { color:#425f57; margin:12px 0 0 }
.hero p { max-width:590px; margin:24px auto }
form, aside { display:flex; gap:12px; flex-wrap:wrap }
.hero form { max-width:490px; margin:auto }
input,button { font:inherit; padding:14px 18px; border-radius:10px }
input { flex:2 1 220px; min-width:0; border:1px solid #96ada2; background:white; color:#123e36 }
button { flex:1 0 auto; background:#123e36; color:white; border:none; cursor:pointer }
button:hover { background:#216554 }
button:disabled { opacity:.55; cursor:not-allowed }
button.secondary { background:white; color:#123e36; border:1px solid #96ada2 }
button.secondary:hover { background:#eef3ea }
button.danger { background:white; color:#8f1d1d; border:1px solid #d9a3a3 }
button.danger:hover { background:#fdf1f1 }
output { display:block; margin-top:12px; font-size:15px }
aside { gap:20px }
main > p { margin:20px 0 36px }
article, .connect { flex:1 1 320px; background:white; padding:28px; border:1px solid #dbe2d9; border-radius:18px }
.connect { margin:0 0 56px; text-align:left }
.warning { margin:18px 0 22px; padding:14px 16px; background:#fff7e6; border:1px solid #e6c687; border-radius:12px; color:#5c3d00; font-size:15px }
.warning strong { font-weight:700 }
.connect-form { flex-direction:column; gap:14px; max-width:none; margin:0 }
.connect-form label { display:flex; flex-direction:column; gap:6px; font-size:15px; font-weight:600; color:#123e36 }
.connect-form input { flex:none; width:100% }
.connect-form label.checkbox-label { flex-direction:row; align-items:center; gap:10px; font-weight:500; cursor:pointer }
.connect-form label.checkbox-label input { width:auto; padding:0; margin:0; accent-color:#123e36 }
.saved-token { display:flex; align-items:center; justify-content:space-between; gap:12px; flex-wrap:wrap; padding:12px 14px; background:#f7f8f2; border:1px solid #dbe2d9; border-radius:12px; font-size:15px }
.saved-token-info { display:flex; align-items:center; gap:8px; flex-wrap:wrap }
.saved-token code { font-family:ui-monospace,SFMono-Regular,Menlo,monospace; background:white; padding:2px 8px; border:1px solid #dbe2d9; border-radius:6px; color:#123e36 }
.saved-token-actions { display:flex; gap:8px; flex-wrap:wrap }
.saved-token-actions button { padding:8px 12px; font-size:14px }
.actions { display:flex; gap:10px; flex-wrap:wrap; margin-top:4px }
.actions button { flex:0 1 auto }
h2 { margin:0; letter-spacing:-1px }
header { flex-wrap:wrap; gap:10px }
header span { margin-right:auto }
nav a { color:inherit; padding:8px; text-decoration:none }
nav a[aria-current="true"] { font-weight:bold; text-decoration:underline; text-underline-offset:5px }
html:lang(ko) { word-break:keep-all }
h1:lang(ko) { font-family:system-ui,sans-serif; line-height:1.2; font-size:clamp(30px,6vw,68px) }
#edgeever-form { max-width:590px }
#edgeever-form label { display:flex; align-items:center; gap:8px; font-size:15px; color:#425f57 }
#edgeever-form input[type="checkbox"] { flex:0 0 auto; width:auto }
#edgeever-saved { display:flex; gap:12px; align-items:center; justify-content:center; flex-wrap:wrap; margin-top:14px }
#edgeever-saved[hidden] { display:none }
#edgeever-masked { font-family:ui-monospace,monospace }
.invite { margin:0 0 36px; padding:28px; background:white; border:1px solid #dbe2d9; border-radius:18px }
.invite form { max-width:640px; margin:16px 0 0 }
#invite-token-box { margin-top:14px; font-size:15px }
#invite-token-box[hidden] { display:none }
#invite-token { display:block; font-family:ui-monospace,SFMono-Regular,Menlo,monospace; word-break:break-all; margin-top:6px; background:#f7f8f2; padding:10px 12px; border:1px solid #dbe2d9; border-radius:8px }
.mode-bar { display:flex; align-items:center; justify-content:space-between; gap:12px; flex-wrap:wrap; margin:18px 0 0; padding:14px 18px; background:white; border:1px solid #ccd8cd; border-radius:14px; font-size:15px }
.mode-info { display:flex; align-items:center; gap:10px; flex-wrap:wrap }
.mode-info span { background:none; padding:0; border-radius:0; font-weight:400; color:#425f57 }
.mode-links { display:flex; gap:12px; flex-wrap:wrap }
.mode-link, .mode-card-link a { color:#123e36; font-weight:600; text-decoration:underline; text-underline-offset:4px }
.mode-pill { background:#123e36; color:white; margin-left:8px }
.plan-badges { display:flex; align-items:center; gap:6px }
article.active-mode { border-color:#123e36; box-shadow:0 0 0 1px #123e36 }
</style>
</head>
<body>
<header><strong>Itnory</strong><span>${copy.beta}</span><nav aria-label="${copy.language}">
  <a href="?lang=ko" lang="ko" aria-label="한국어" aria-current="${lang === 'ko'}">KO</a>
  <a href="?lang=en" lang="en" aria-label="English" aria-current="${lang === 'en'}">EN</a>
</nav></header>
<main>
${modeBarHtml}
<section class="hero">
<h1>${copy.headline}</h1>
<p>${copy.intro}</p>
<form id="waitlist-form" action="/api/waitlist" method="post">
  <input type="email" name="email" aria-label="${copy.email}" autocomplete="email" placeholder="you@example.com" required maxlength="254">
  <button>${copy.join}</button>
</form>
<output id="waitlist-output" aria-live="polite">${copy.note}</output>
</section>
<section class="invite" aria-labelledby="invite-title">
<h2 id="invite-title">${copy.inviteTitle}</h2>
<p>${copy.inviteIntro}</p>
<form id="invite-form" action="/api/invites/redeem" method="post">
  <input type="email" name="email" aria-label="${copy.inviteEmailLabel}" autocomplete="email" placeholder="you@example.com" required maxlength="254">
  <input type="text" name="code" aria-label="${copy.inviteCodeLabel}" autocomplete="off" spellcheck="false" placeholder="XXXX-XXXX-XXXX-XXXX" required maxlength="64">
  <button>${copy.inviteSubmit}</button>
</form>
<noscript><p>${copy.inviteNoJs}</p></noscript>
<output id="invite-output" aria-live="polite"></output>
<div id="invite-token-box" hidden>
  <strong>${copy.inviteTokenLabel}</strong>
  <code id="invite-token"></code>
</div>
</section>
<aside aria-label="${copy.plans}">
<article${mode === "sealed" ? ' class="active-mode"' : ""}>
<div><h2>Sealed</h2><div class="plan-badges">${sealedCardBadge}<span>${copy.beta}</span></div></div>
<p>${copy.sealed}</p>${sealedCardLink}
</article>
<article${mode === "connected" ? ' class="active-mode"' : ""}>
<div><h2>Connected</h2><div class="plan-badges">${connectedCardBadge}<span>${copy.beta}</span></div></div>
<p>${copy.connected}</p>${connectedCardLink}
</article>
</aside>
<section aria-label="${copy.edgeeverTitle}">
<h2>${copy.edgeeverTitle}</h2>
<p>${copy.edgeeverIntro}</p>
<noscript><style>#edgeever-form, #edgeever-saved, #edgeever-message { display:none }</style>
<p>${copy.edgeeverNoJs}</p></noscript>
<form id="edgeever-form" action="/api/connect/edgeever/test" method="post">
  <input type="url" name="base_url" aria-label="${copy.edgeeverBaseUrl}" placeholder="https://edgeever.example.com" required maxlength="2048">
  <input type="password" name="token" aria-label="${copy.edgeeverToken}" autocomplete="off" maxlength="512">
  <label><input type="checkbox" name="save_local"> ${copy.edgeeverSave}</label>
  <button type="submit">${copy.edgeeverTest}</button>
</form>
<div id="edgeever-saved" hidden>
  <span>${copy.edgeeverSaved}: <code id="edgeever-masked"></code></span>
  <button type="button" id="edgeever-rotate">${copy.edgeeverRotate}</button>
  <button type="button" id="edgeever-delete">${copy.edgeeverDelete}</button>
</div>
<output id="edgeever-message" aria-live="polite"></output>
</section>
<p>${copy.scope}</p>
<section class="connect" aria-labelledby="connect-title">
<div class="connect-head"><h2 id="connect-title">${copy.connectTitle}</h2><span>${copy.connectBadge}</span></div>
<p>${copy.connectIntro}</p>
<div class="warning" role="note"><strong>${copy.plaintextWarningTitle}</strong> ${copy.plaintextWarning}</div>
<form id="notion-form" class="connect-form" action="/api/sync/notion" method="post">
  <label>${copy.apiTokenLabel}
    <input type="password" name="api_token" autocomplete="off" placeholder="${copy.apiTokenPlaceholder}" required>
  </label>
  <label>${copy.notionTokenLabel}
    <input type="password" name="token" autocomplete="off" placeholder="${copy.notionTokenPlaceholder}" maxlength="512">
  </label>
  <label>${copy.databaseIdLabel}
    <input type="text" name="database_id" autocomplete="off" placeholder="${copy.databaseIdPlaceholder}" maxlength="128">
  </label>
  <label class="checkbox-label">
    <input type="checkbox" id="notion-remember" name="remember_local">
    ${copy.rememberToken}
  </label>
  <div id="notion-saved-box" class="saved-token">
    <div class="saved-token-info">
      <strong>${copy.savedTokenLabel}</strong>
      <code id="notion-masked-token">${copy.savedTokenNone}</code>
    </div>
    <div class="saved-token-actions">
      <button type="button" id="notion-rotate" class="secondary">${copy.rotateToken}</button>
      <button type="button" id="notion-delete" class="danger">${copy.deleteToken}</button>
    </div>
  </div>
  <div class="actions">
    <button type="button" id="notion-test" class="secondary">${copy.testToken}</button>
    <button type="submit" id="notion-sync">${copy.syncNow}</button>
  </div>
</form>
<output id="notion-output" aria-live="polite"></output>
</section>
</main>
<script>
const waitlistForm = document.getElementById("waitlist-form");
const waitlistMessage = document.getElementById("waitlist-output");
waitlistForm.addEventListener("submit", async event => {
  event.preventDefault();
  const button = waitlistForm.querySelector("button");
  button.disabled = true;
  waitlistMessage.textContent = ${JSON.stringify(copy.joining)};
  try {
    const response = await fetch(waitlistForm.action, { method: "POST", body: new FormData(waitlistForm) });
    if (response.status === 400) {
      waitlistMessage.textContent = ${JSON.stringify(copy.invalid)};
    } else if (response.ok) {
      waitlistMessage.textContent = ${JSON.stringify(copy.success)};
      waitlistForm.reset();
    } else throw new Error();
  } catch {
    waitlistMessage.textContent = ${JSON.stringify(copy.failure)};
  } finally {
    button.disabled = false;
  }
});

const STORAGE_KEY = "itnory.notion.connection";
const notionForm = document.getElementById("notion-form");
const notionOutput = document.getElementById("notion-output");
const rememberCheckbox = document.getElementById("notion-remember");
const maskedTokenEl = document.getElementById("notion-masked-token");
const testBtn = document.getElementById("notion-test");
const syncBtn = document.getElementById("notion-sync");
const rotateBtn = document.getElementById("notion-rotate");
const deleteBtn = document.getElementById("notion-delete");
const connectCopy = ${JSON.stringify({
  savedNone: copy.savedTokenNone,
  testing: copy.connectTesting,
  testValid: copy.connectTestValid,
  testValidDb: copy.connectTestValidDb,
  testInvalid: copy.connectTestInvalid,
  testDbDenied: copy.connectTestDbDenied,
  syncing: copy.connectSyncing,
  synced: copy.connectSynced,
  savedLocal: copy.connectSavedLocal,
  rotated: copy.connectRotated,
  rotatePrompt: copy.connectRotatePrompt,
  deleted: copy.connectDeleted,
  unauthorized: copy.connectUnauthorized,
  invalid: copy.connectInvalid,
  tokenRequired: copy.connectTokenRequired,
  error: copy.connectError,
})};

function maskToken(token) {
  if (!token) return "";
  if (token.length <= 10) return "••••••••";
  return token.slice(0, 4) + "••••••••" + token.slice(-4);
}

function isValidToken(value) {
  return typeof value === "string" && value.length > 0 && value.length <= 512 && !/[\\s\\x00-\\x1f]/.test(value);
}

function readSaved() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed.token === "string" && parsed.token.trim()) {
      return {
        token: parsed.token.trim(),
        database_id: typeof parsed.database_id === "string" ? parsed.database_id.trim() : "",
      };
    }
  } catch {}
  return null;
}

function writeSaved(token, databaseId) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      token,
      database_id: databaseId || "",
    }));
  } catch {}
}

function clearSaved() {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {}
}

function updateSavedUI() {
  const saved = readSaved();
  if (saved) {
    maskedTokenEl.textContent = maskToken(saved.token);
    rememberCheckbox.checked = true;
    deleteBtn.disabled = false;
  } else {
    maskedTokenEl.textContent = connectCopy.savedNone;
    deleteBtn.disabled = true;
  }
}

function authHeaders() {
  const bearer = notionForm.elements.api_token.value.trim();
  return bearer ? { Authorization: "Bearer " + bearer } : {};
}

function setConnectDisabled(disabled) {
  for (const btn of notionForm.querySelectorAll("button")) btn.disabled = disabled;
  if (!disabled) updateSavedUI();
}

function resolveCredentials() {
  const saved = readSaved();
  const typedToken = notionForm.elements.token.value.trim();
  const typedDbId = notionForm.elements.database_id.value.trim();
  const token = typedToken || saved?.token || "";
  const databaseId = typedDbId || saved?.database_id || "";
  return { saved, typedToken, token, databaseId };
}

function persistIfRemembered(token, databaseId, typedToken) {
  if (!rememberCheckbox.checked || !isValidToken(token)) return;
  const saved = readSaved();
  if (typedToken || !saved || saved.database_id !== databaseId) {
    writeSaved(token, databaseId);
    if (typedToken) notionForm.elements.token.value = "";
    updateSavedUI();
  }
}

const initialSaved = readSaved();
if (initialSaved?.database_id && !notionForm.elements.database_id.value) {
  notionForm.elements.database_id.value = initialSaved.database_id;
}
updateSavedUI();

rememberCheckbox.addEventListener("change", () => {
  if (rememberCheckbox.checked) {
    const typedToken = notionForm.elements.token.value.trim();
    if (typedToken) {
      if (!isValidToken(typedToken)) {
        rememberCheckbox.checked = false;
        notionOutput.textContent = connectCopy.invalid;
        return;
      }
      writeSaved(typedToken, notionForm.elements.database_id.value.trim());
      notionForm.elements.token.value = "";
      updateSavedUI();
      notionOutput.textContent = connectCopy.savedLocal;
    }
  } else if (readSaved()) {
    clearSaved();
    updateSavedUI();
    notionOutput.textContent = connectCopy.deleted;
  }
});

rotateBtn.addEventListener("click", () => {
  const newToken = notionForm.elements.token.value.trim();
  if (!newToken) {
    notionForm.elements.token.focus();
    notionOutput.textContent = connectCopy.rotatePrompt;
    return;
  }
  if (!isValidToken(newToken)) {
    notionOutput.textContent = connectCopy.invalid;
    return;
  }
  const saved = readSaved();
  const databaseId = notionForm.elements.database_id.value.trim() || saved?.database_id || "";
  writeSaved(newToken, databaseId);
  rememberCheckbox.checked = true;
  notionForm.elements.token.value = "";
  updateSavedUI();
  notionOutput.textContent = connectCopy.rotated;
});

deleteBtn.addEventListener("click", () => {
  clearSaved();
  rememberCheckbox.checked = false;
  notionForm.elements.token.value = "";
  updateSavedUI();
  notionOutput.textContent = connectCopy.deleted;
});

testBtn.addEventListener("click", async () => {
  const { typedToken, token, databaseId } = resolveCredentials();
  if (!token) {
    notionOutput.textContent = connectCopy.tokenRequired;
    return;
  }
  if (!isValidToken(token)) {
    notionOutput.textContent = connectCopy.invalid;
    return;
  }
  persistIfRemembered(token, databaseId, typedToken);
  setConnectDisabled(true);
  notionOutput.textContent = connectCopy.testing;
  try {
    const payload = databaseId ? { token, database_id: databaseId } : { token };
    const response = await fetch("/api/connect/notion/test", {
      method: "POST",
      headers: { ...authHeaders(), "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (response.status === 401) notionOutput.textContent = connectCopy.unauthorized;
    else if (response.status === 400) notionOutput.textContent = connectCopy.invalid;
    else if (response.ok) {
      const data = await response.json();
      if (data.valid) {
        notionOutput.textContent = data.database_id
          ? connectCopy.testValidDb.replace("{db}", data.database_title || data.database_id)
          : connectCopy.testValid;
      } else if (data.status === 401) {
        notionOutput.textContent = connectCopy.testInvalid;
      } else if (data.status === 403 || data.status === 404) {
        notionOutput.textContent = connectCopy.testDbDenied;
      } else {
        notionOutput.textContent = connectCopy.error;
      }
    } else throw new Error();
  } catch {
    notionOutput.textContent = connectCopy.error;
  } finally {
    setConnectDisabled(false);
  }
});

notionForm.addEventListener("submit", async event => {
  event.preventDefault();
  const { typedToken, token, databaseId } = resolveCredentials();
  if (!token || !databaseId || !isValidToken(token)) {
    notionOutput.textContent = connectCopy.invalid;
    return;
  }
  persistIfRemembered(token, databaseId, typedToken);
  setConnectDisabled(true);
  notionOutput.textContent = connectCopy.syncing;
  try {
    const response = await fetch(notionForm.action, {
      method: "POST",
      headers: { ...authHeaders(), "Content-Type": "application/json" },
      body: JSON.stringify({ token, database_id: databaseId }),
    });
    if (response.status === 401) notionOutput.textContent = connectCopy.unauthorized;
    else if (response.status === 400) notionOutput.textContent = connectCopy.invalid;
    else if (response.ok) {
      const data = await response.json();
      notionOutput.textContent = connectCopy.synced
        .replace("{pushed}", String(data.pushed ?? 0))
        .replace("{skipped}", String(data.skipped?.length ?? 0));
    } else throw new Error();
  } catch {
    notionOutput.textContent = connectCopy.error;
  } finally {
    setConnectDisabled(false);
  }
});
</script>
<script>
(() => {
const KEY = "itnory.edgeever";
const text = ${JSON.stringify({
  testing: copy.edgeeverTesting,
  ok: copy.edgeeverOk,
  fail: copy.edgeeverFail,
  rotate: copy.edgeeverRotateMsg,
  confirm: copy.edgeeverDeleteConfirm,
  deleted: copy.edgeeverDeleted,
})};
const form = document.getElementById("edgeever-form");
const saved = document.getElementById("edgeever-saved");
const masked = document.getElementById("edgeever-masked");
const message = document.getElementById("edgeever-message");
const baseInput = form.elements.base_url;
const tokenInput = form.elements.token;
const saveBox = form.elements.save_local;

function read() {
  try {
    const parsed = JSON.parse(localStorage.getItem(KEY));
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}
function mask(token) {
  return token.length > 4
    ? "••••••••" + token.slice(-4)
    : "•".repeat(Math.max(token.length, 1));
}
function showSaved() {
  const cred = read();
  if (cred && typeof cred.token === "string" && cred.token) {
    masked.textContent = mask(cred.token);
    saved.hidden = false;
    if (typeof cred.base_url === "string") baseInput.value = cred.base_url;
    saveBox.checked = true;
  } else {
    saved.hidden = true;
  }
}
showSaved();

form.addEventListener("submit", async event => {
  event.preventDefault();
  const stored = read();
  const base_url = baseInput.value.trim();
  const token = tokenInput.value || stored?.token || "";
  if (!base_url || !token) {
    message.textContent = text.fail;
    return;
  }
  message.textContent = text.testing;
  try {
    const response = await fetch(form.action, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ base_url, token }),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok || !result.ok) {
      message.textContent = text.fail;
      return;
    }
    message.textContent = text.ok;
    if (saveBox.checked) {
      localStorage.setItem(KEY, JSON.stringify({ base_url, token }));
    } else if (stored && stored.token === token) {
      // Only drop a stored credential when the user just used that very
      // token and asked not to keep it; a one-off different token must not
      // delete the saved one.
      localStorage.removeItem(KEY);
    }
    tokenInput.value = "";
    showSaved();
  } catch {
    message.textContent = text.fail;
  }
});

document.getElementById("edgeever-rotate").addEventListener("click", () => {
  const cred = read();
  localStorage.removeItem(KEY);
  tokenInput.value = "";
  if (cred && typeof cred.base_url === "string") baseInput.value = cred.base_url;
  saved.hidden = true;
  message.textContent = text.rotate;
  tokenInput.focus();
});

document.getElementById("edgeever-delete").addEventListener("click", () => {
  if (!confirm(text.confirm)) return;
  localStorage.removeItem(KEY);
  form.reset();
  saved.hidden = true;
  message.textContent = text.deleted;
});
})();
</script>
<script id="invite-script">
(() => {
// "<" is escaped so no copy string can break out of the script block.
const text = ${JSON.stringify({
  checking: copy.inviteChecking,
  success: copy.inviteSuccess,
  successExisting: copy.inviteSuccessExisting,
  invalid: copy.inviteInvalid,
  expired: copy.inviteExpired,
  used: copy.inviteUsed,
  emailMismatch: copy.inviteEmailMismatch,
  failure: copy.inviteFailure,
}).replace(/</g, "\\u003c")};
// Server error strings are stable API contract; map them to copy.
const ERROR_TEXT = {
  "invalid invite code": text.invalid,
  "Valid email required": text.invalid,
  "email does not match invite": text.emailMismatch,
};
const form = document.getElementById("invite-form");
const output = document.getElementById("invite-output");
const tokenBox = document.getElementById("invite-token-box");
const tokenEl = document.getElementById("invite-token");
form.addEventListener("submit", async event => {
  event.preventDefault();
  const button = form.querySelector("button");
  button.disabled = true;
  tokenBox.hidden = true;
  output.textContent = text.checking;
  try {
    const response = await fetch(form.action, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        email: form.elements.email.value,
        code: form.elements.code.value,
      }),
    });
    const data = await response.json().catch(() => ({}));
    if (response.ok && data.ok) {
      output.textContent = data.credit_granted === false
        ? text.successExisting
        : text.success;
      tokenEl.textContent = data.access_token ?? "";
      tokenBox.hidden = false;
      form.reset();
    } else if (response.status === 410) {
      output.textContent = text.expired;
    } else if (response.status === 409) {
      output.textContent = text.used;
    } else if (response.status === 400) {
      output.textContent = ERROR_TEXT[data.error] ?? text.invalid;
    } else {
      throw new Error();
    }
  } catch {
    output.textContent = text.failure;
  } finally {
    button.disabled = false;
  }
});
})();
</script>
</body>
</html>`;
  return new Response(html, { headers: {
    "Content-Type": "text/html; charset=utf-8",
    "Content-Language": lang,
    "Vary": "Accept-Language",
  } });
}
