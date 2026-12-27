import { createServer } from "node:http";
import { Provider } from "./store.mjs";

const provider = new Provider();
// Dev auth stub: bearer token is the owner id. Production replaces this
// with Allen Labs auth JWT verification; the profile logic is unchanged.
const ownerOf = req => {
  const m = /^Bearer (.+)$/.exec(req.headers.authorization ?? "");
  return m ? m[1] : null;
};
const send = (res, code, body) => {
  res.writeHead(code, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
};

export const server = createServer(async (req, res) => {
  const owner = ownerOf(req);
  if (!owner) return send(res, 401, { error: "unauthorized" });
  // Buffer the whole body before parsing: a request arrives as many
  // chunks and parsing per chunk breaks any payload split across them.
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  let body = {};
  if (chunks.length) {
    try {
      body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch {
      return send(res, 400, { error: "invalid JSON body" });
    }
  }
  const [_, resource, id] = req.url.split("/");
  try {
    if (req.method === "POST" && resource === "import")
      return send(res, 200, await provider.importAll(owner, body));
    if (req.method === "POST" && resource === "records")
      return send(res, 201, await provider.add(owner, body));
    if (req.method === "GET" && resource === "records" && id)
      return send(res, 200, await provider.get(owner, id, req.headers["x-grantee"]));
    if (req.method === "POST" && resource === "search")
      return send(res, 200, await provider.search(owner, body.query ?? ""));
    if (req.method === "POST" && resource === "grants")
      return send(res, 201, await provider.createGrant(owner, body));
    if (req.method === "DELETE" && resource === "grants")
      return send(res, 200, await provider.revokeGrant(owner, id));
    if (req.method === "DELETE" && resource === "records")
      return send(res, 200, await provider.forget(owner, id));
    if (req.method === "GET" && resource === "explain")
      return send(res, 200, await provider.explain(owner, id));
    if (req.method === "GET" && resource === "export")
      return send(res, 200, await provider.exportAll(owner));
    return send(res, 404, { error: "not found" });
  } catch (e) { return send(res, 400, { error: e.message }); }
});

if (import.meta.url === `file://${process.argv[1]}`)
  server.listen(process.env.PORT ?? 8787,
    () => console.log("memory-provider listening"));
