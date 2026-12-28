// MCP adapter: stdio JSON-RPC exposing AMS operations as tools.
import { createInterface } from "node:readline";
import { Provider } from "./store.mjs";
import { resolveProviderMode } from "./mode.mjs";

const provider = new Provider(undefined, {
  mode: resolveProviderMode(process.env),
  env: process.env,
});
const owner = process.env.AMS_OWNER ?? "local-user";
const tools = ["add", "search", "get", "list", "forget", "explain"].map(name => ({
  name: `ams_${name}`,
  description: `AMS ${name} operation`,
  inputSchema: { type: "object", additionalProperties: true },
}));

const call = async (name, args) => {
  switch (name) {
    case "ams_add": return await provider.add(owner, args);
    case "ams_search": return await provider.search(owner, args.query ?? "");
    case "ams_get": return await provider.get(owner, args.id);
    case "ams_list": return await provider.list(owner, args);
    case "ams_forget": return await provider.forget(owner, args.id);
    case "ams_explain": return await provider.explain(owner, args.id);
    default: throw new Error(`unknown tool ${name}`);
  }
};

const rl = createInterface({ input: process.stdin });
rl.on("line", async line => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  const reply = result => process.stdout.write(
    JSON.stringify({ jsonrpc: "2.0", id: msg.id, result }) + "\n");
  try {
    if (msg.method === "initialize")
      reply({ protocolVersion: "2025-03-26", capabilities: { tools: {} },
              serverInfo: { name: "ams-memory", version: "0.1.0" } });
    else if (msg.method === "tools/list") reply({ tools });
    else if (msg.method === "tools/call") {
      const out = await call(msg.params.name, msg.params.arguments ?? {});
      reply({ content: [{ type: "text", text: JSON.stringify(out) }] });
    } else if (msg.id !== undefined)
      reply({});
  } catch (e) {
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id,
      error: { code: -32000, message: e.message } }) + "\n");
  }
});
