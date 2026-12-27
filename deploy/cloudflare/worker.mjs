// Cloudflare Worker entry: D1-backed provider for self-deployment.
// Deploy with wrangler; see wrangler.toml.example.
import { Provider } from "../../src/store.mjs";
import { d1Driver } from "../../src/drivers/d1.mjs";

let provider;
export default {
  async fetch(req, env) {
    provider ??= await new Provider(d1Driver(env.DB)).init();
    const owner = /^Bearer (.+)$/.exec(req.headers.get("authorization") ?? "")?.[1];
    if (!owner) return Response.json({ error: "unauthorized" }, { status: 401 });
    const [_, resource, id] = new URL(req.url).pathname.split("/");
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
