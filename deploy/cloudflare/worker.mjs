// Cloudflare Worker entry: D1-backed provider for self-deployment.
// Deploy with wrangler; see wrangler.toml.example.
import { Provider } from "../../src/store.mjs";
import { d1Driver } from "../../src/drivers/d1.mjs";
import { handleConnectRoutes } from "../../src/connect-routes.mjs";
import { landing } from "./landing.mjs";

async function joinWaitlist(req, db) {
  const type = req.headers.get("content-type") ?? "";
  let value;
  try {
    value = /^(application\/x-www-form-urlencoded|multipart\/form-data)/i.test(type)
      ? (await req.formData()).get("email")
      : (await req.json())?.email;
  } catch {
    return Response.json({ error: "Invalid request" }, { status: 400 });
  }

  const email = typeof value === "string" ? value.trim().toLowerCase() : "";
  const [local, domain, extra] = email.split("@");
  const atom = /^[a-z0-9_+%!'#$&*=^~|{}?`/-]+$/;
  const label = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
  if (email.length > 254 || local.length > 64 || extra !== undefined ||
      !local.split(".").every(part => atom.test(part)) ||
      !domain?.includes(".") || !domain.split(".").every(part => label.test(part))) {
    return Response.json({ error: "Invalid email" }, { status: 400 });
  }

  try {
    await db.prepare(`CREATE TABLE IF NOT EXISTS itnory_waitlist (
      email TEXT PRIMARY KEY, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )`).run();
    await db.prepare("INSERT INTO itnory_waitlist (email) VALUES (?) ON CONFLICT(email) DO NOTHING")
      .bind(email).run();
    return Response.json({ ok: true });
  } catch {
    return Response.json({ error: "Waitlist unavailable" }, { status: 503 });
  }
}

let provider;
export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const { pathname } = url;
    if (req.method === "GET" && pathname === "/")
      return landing(url.searchParams.get("lang"), req.headers.get("Accept-Language"));
    if (req.method === "GET" && pathname === "/health")
      return Response.json({ status: "ok" });
    if (req.method === "POST" && pathname === "/api/waitlist")
      return joinWaitlist(req, env.DB);

    // EdgeEver live connection: credentials arrive per request and are
    // never stored (see src/connect-routes.mjs).
    const connect = await handleConnectRoutes(req, env, {
      owner: /^Bearer (.+)$/.exec(req.headers.get("authorization") ?? "")?.[1] ?? null,
      makeDriver: () => d1Driver(env.DB),
    });
    if (connect) return connect;

    provider ??= await new Provider(d1Driver(env.DB)).init();
    const owner = /^Bearer (.+)$/.exec(req.headers.get("authorization") ?? "")?.[1];
    if (!owner) return Response.json({ error: "unauthorized" }, { status: 401 });
    const [_, resource, id] = pathname.split("/");
    const body = req.method === "POST" ? await req.json().catch(() => ({})) : {};
    try {
      if (req.method === "POST" && resource === "import")
        return Response.json(await provider.importAll(owner, body));
      if (req.method === "POST" && resource === "records")
        return Response.json(await provider.add(owner, body), { status: 201 });
      if (req.method === "GET" && resource === "records" && id)
        return Response.json(await provider.get(owner, id, req.headers.get("x-grantee")));
      if (req.method === "POST" && resource === "search")
        return Response.json(await provider.search(owner, body.query ?? ""));
      if (req.method === "POST" && resource === "grants")
        return Response.json(await provider.createGrant(owner, body), { status: 201 });
      if (req.method === "DELETE" && resource === "grants")
        return Response.json(await provider.revokeGrant(owner, id));
      if (req.method === "DELETE" && resource === "records")
        return Response.json(await provider.forget(owner, id));
      if (req.method === "GET" && resource === "export")
        return Response.json(await provider.exportAll(owner));
      return Response.json({ error: "not found" }, { status: 404 });
    } catch (e) {
      return Response.json({ error: e.message }, { status: 400 });
    }
  },
};
