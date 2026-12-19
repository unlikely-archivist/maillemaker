// WebSocket link to the open app tab. Tool calls are sent as {id, method, params}; the tab answers {id, result|error}.
import { execFile } from "node:child_process";
import type { IncomingMessage, Server } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocket, WebSocketServer } from "ws";

const wss = new WebSocketServer({ noServer: true });
let tab: WebSocket | null = null; // the most recently connected tab
let nextId = 1;
const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
let appUrl = "";

export function attachBridge(server: Server, url: string, allowedOrigins: string[]): void {
  appUrl = url;
  server.on("upgrade", (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    if (new URL(req.url ?? "/", "http://x").pathname !== "/bridge") return; // Vite's HMR socket handles its own
    if (!allowedOrigins.includes(req.headers.origin ?? "")) {
      socket.end("HTTP/1.1 403 Forbidden\r\n\r\n");
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      tab = ws;
      ws.on("message", (data) => {
        let msg: { id: number; result?: unknown; error?: string };
        try {
          msg = JSON.parse(String(data));
          if (typeof msg?.id !== "number") throw new Error("no id");
        } catch {
          ws.close(1007, "expected a JSON reply");
          return;
        }
        const p = pending.get(msg.id);
        if (!p) return;
        pending.delete(msg.id);
        if (msg.error !== undefined) p.reject(new Error(msg.error));
        else p.resolve(msg.result);
      });
      ws.on("error", () => ws.terminate()); // without a listener a broken connection would stop the server
      ws.on("close", () => {
        if (tab === ws) tab = null;
      });
    });
  });
}

const openTab = (): WebSocket | null => (tab?.readyState === WebSocket.OPEN ? tab : null);

/** Wait for a tab; if none is open, open the app in the default browser so the user sees the work. */
async function ensureTab(): Promise<WebSocket> {
  const now = openTab();
  if (now) return now;
  execFile("open", [appUrl]);
  for (let i = 0; i < 60; i++) {
    await new Promise((r) => setTimeout(r, 500));
    const ws = openTab();
    if (ws) return ws;
  }
  throw new Error(`no maillemaker tab connected; open ${appUrl} in a browser`);
}

export async function call<T = Record<string, unknown>>(method: string, params: Record<string, unknown> = {}, timeoutMs = 120_000): Promise<T> {
  const ws = await ensureTab();
  const id = nextId++;
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`${method} timed out`));
    }, timeoutMs);
    pending.set(id, {
      resolve: (v) => (clearTimeout(timer), resolve(v as T)),
      reject: (e) => (clearTimeout(timer), reject(e)),
    });
    ws.send(JSON.stringify({ id, method, params }));
  });
}
