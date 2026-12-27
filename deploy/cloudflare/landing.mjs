export const landing = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Itnory — Private memory for AI agents</title>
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
aside { margin-bottom:48px; gap:20px }
article { flex:1 1 320px; background:white; padding:28px; border:1px solid #dbe2d9; border-radius:18px }
h2 { margin:0; letter-spacing:-1px }
</style>
</head>
<body>
<header><strong>Itnory</strong><span>Free beta</span></header>
<main>
<section>
<h1>Memory for your agents.<br>Private by design.</h1>
<p>Let your AI agents remember your preferences and projects. With Sealed, your device encrypts each memory before it reaches Itnory. Only you hold the keys.</p>
<form action="/api/waitlist" method="post">
  <input type="email" name="email" aria-label="Email address" autocomplete="email" placeholder="you@example.com" required maxlength="254">
  <button>Join the waitlist</button>
</form>
<output aria-live="polite">Both plans are free during beta. No payment required.</output>
</section>
<aside aria-label="Beta plans">
<article>
<div><h2>Sealed</h2><span>Free beta</span></div>
<p>Operator-blind storage. Itnory stores only encrypted memory content. Even our operators can’t read it.</p>
</article>
<article>
<div><h2>Connected</h2><span>Free beta</span></div>
<p>Share selected memories with recipients you choose. Itnory can process readable content only when you explicitly grant Assist access.</p>
</article>
</aside>
</main>
<script>
const form = document.querySelector("form");
const message = document.querySelector("output");
form.addEventListener("submit", async event => {
  event.preventDefault();
  const button = form.querySelector("button");
  button.disabled = true;
  message.textContent = "Joining…";
  try {
    const response = await fetch(form.action, { method: "POST", body: new FormData(form) });
    if (response.status === 400) {
      message.textContent = "Please check your email address.";
    } else if (response.ok) {
      message.textContent = "You’re on the waitlist. We’ll email you when your invite is ready.";
      form.reset();
    } else throw new Error();
  } catch {
    message.textContent = "We couldn’t save your email. Please try again.";
  } finally {
    button.disabled = false;
  }
});
</script>
</body>
</html>`;
