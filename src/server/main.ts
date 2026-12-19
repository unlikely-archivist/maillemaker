// One local server: the app (Vite), the MCP endpoint at /mcp, and the /bridge socket to the open tab.
import { createServer } from "node:http";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { createServer as createVite } from "vite";
import { attachBridge } from "./bridge.ts";
import { BodyTooLarge, readJson } from "./read-json.ts";
import { createMcpServer } from "./tools.ts";

const PORT = Number(process.env.MAILLEMAKER_PORT ?? 5178);
const HOSTS = [`localhost:${PORT}`, `127.0.0.1:${PORT}`];
const ORIGINS = HOSTS.map((h) => `http://${h}`);

const MAX_BODY = 4_000_000; // images are sent as file paths, so real requests are far smaller

const http = createServer();
const vite = await createVite({ server: { middlewareMode: true, hmr: { server: http } }, appType: "spa" });

http.on("request", async (req, res) => {
  if (new URL(req.url ?? "/", "http://x").pathname !== "/mcp") {
    vite.middlewares(req, res);
    return;
  }
  try {
    if (req.method !== "POST") {
      res.writeHead(405).end();
      return;
    }
    // check who is asking before reading anything they send
    if (!HOSTS.includes(req.headers.host ?? "") || (req.headers.origin && !ORIGINS.includes(req.headers.origin))) {
      res.writeHead(403).end();
      return;
    }
    const body = await readJson(req, MAX_BODY);
    // stateless: a fresh server + transport per request
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableDnsRebindingProtection: true, allowedHosts: HOSTS });
    const server = createMcpServer();
    res.on("close", () => {
      transport.close();
      server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(req, res, body);
  } catch (err) {
    if (!res.headersSent) res.writeHead(err instanceof BodyTooLarge ? 413 : err instanceof SyntaxError ? 400 : 500, { "content-type": "application/json" });
    res.end(JSON.stringify({ jsonrpc: "2.0", error: { code: -32603, message: err instanceof Error ? err.message : String(err) }, id: null }));
  }
});

attachBridge(http, ORIGINS[0] + "/", ORIGINS);
http.listen(PORT, "127.0.0.1", () => {
  process.stdout.write(`maillemaker: app ${ORIGINS[0]}/  mcp ${ORIGINS[0]}/mcp\n`);
});
