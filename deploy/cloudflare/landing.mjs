const translations = {
  ko: {
    title: "Itnory — AI 에이전트를 위한 나만의 메모리",
    beta: "베타 기간 무료",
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
    edgeeverNoJs: "연결 테스트에는 자바스크립트가 필요해요."
  },
  en: {
    title: "Itnory — Private memory for AI agents",
    beta: "Free beta",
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
    edgeeverNoJs: "The connection test requires JavaScript."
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

export function landing(query, header) {
  const lang = query === "ko" || query === "en" ? query : preferredLanguage(header);
  const copy = translations[lang];
  const html = `<!doctype html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${copy.title}</title>
<style>
* { box-sizing:border-box }
body { margin:0 auto; width:min(92%,1000px); background:#f7f8f2; color:#123e36; font:17px/1.55 system-ui,sans-serif }
header, article div { display:flex; align-items:center; justify-content:space-between }
header { padding:22px 0; border-bottom:1px solid #ccd8cd }
strong { font-size:28px; letter-spacing:-1.5px }
span { background:#d5f6bc; padding:5px 14px; border-radius:30px; font-size:14px; font-weight:600 }
section { text-align:center; padding:clamp(42px,7vw,80px) 0 32px }
h1 { font:normal clamp(42px,7vw,80px)/1.02 Georgia,serif; letter-spacing:-.05em; margin:0 }
p { color:#425f57; margin:12px 0 0 }
section p { max-width:590px; margin:24px auto }
form, aside { display:flex; gap:12px; flex-wrap:wrap }
form { max-width:490px; margin:auto }
input,button { font:inherit; padding:14px 18px; border-radius:10px }
input { flex:2 1 220px; min-width:0; border:1px solid #96ada2 }
button { flex:1 0 auto; background:#123e36; color:white; border:none; cursor:pointer }
button:hover { background:#216554 }
output { display:block; margin-top:12px; font-size:15px }
aside { gap:20px }
main > p { margin:20px 0 48px }
article { flex:1 1 320px; background:white; padding:28px; border:1px solid #dbe2d9; border-radius:18px }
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
</style>
</head>
<body>
<header><strong>Itnory</strong><span>${copy.beta}</span><nav aria-label="${copy.language}">
  <a href="?lang=ko" lang="ko" aria-label="한국어" aria-current="${lang === 'ko'}">KO</a>
  <a href="?lang=en" lang="en" aria-label="English" aria-current="${lang === 'en'}">EN</a>
</nav></header>
<main>
<section>
<h1>${copy.headline}</h1>
<p>${copy.intro}</p>
<form action="/api/waitlist" method="post">
  <input type="email" name="email" aria-label="${copy.email}" autocomplete="email" placeholder="you@example.com" required maxlength="254">
  <button>${copy.join}</button>
</form>
<output aria-live="polite">${copy.note}</output>
</section>
<aside aria-label="${copy.plans}">
<article>
<div><h2>Sealed</h2><span>${copy.beta}</span></div>
<p>${copy.sealed}</p>
</article>
<article>
<div><h2>Connected</h2><span>${copy.beta}</span></div>
<p>${copy.connected}</p>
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
</main>
<script>
const form = document.querySelector("form");
const message = document.querySelector("output");
form.addEventListener("submit", async event => {
  event.preventDefault();
  const button = form.querySelector("button");
  button.disabled = true;
  message.textContent = ${JSON.stringify(copy.joining)};
  try {
    const response = await fetch(form.action, { method: "POST", body: new FormData(form) });
    if (response.status === 400) {
      message.textContent = ${JSON.stringify(copy.invalid)};
    } else if (response.ok) {
      message.textContent = ${JSON.stringify(copy.success)};
      form.reset();
    } else throw new Error();
  } catch {
    message.textContent = ${JSON.stringify(copy.failure)};
  } finally {
    button.disabled = false;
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
</body>
</html>`;
  return new Response(html, { headers: {
    "Content-Type": "text/html; charset=utf-8",
    "Content-Language": lang,
    "Vary": "Accept-Language",
  } });
}
