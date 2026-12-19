import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test } from "vitest";
import { WebSocket } from "ws";
import { attachBridge } from "../src/server/bridge.ts";
import { BodyTooLarge, readJson } from "../src/server/read-json.ts";

const request = (chunks: string[], headers = {}) =>
  Object.assign((async function* () { for (const c of chunks) yield Buffer.from(c); })(), { headers });

test("reads JSON and refuses oversized bodies, declared or not", async () => {
  expect(await readJson(request(['{"a":', "1}"]), 100)).toEqual({ a: 1 });
  await expect(readJson(request(["{}"], { "content-length": "101" }), 100)).rejects.toThrow(BodyTooLarge);
  await expect(readJson(request(["x".repeat(60), "x".repeat(60)]), 100)).rejects.toThrow(BodyTooLarge);
});

test("a malformed message closes that connection and leaves the server running", async () => {
  const http = createServer((_, res) => res.end("ok"));
  const origin = "http://localhost";
  attachBridge(http, origin, [origin]);
  await new Promise<void>((r) => http.listen(0, "127.0.0.1", r));
  const port = (http.address() as AddressInfo).port;
  for (const bad of ["{not json", "null", '{"id":"x"}']) {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/bridge`, { origin });
    const code = await new Promise((resolve) => {
      ws.on("open", () => ws.send(bad));
      ws.on("close", resolve);
    });
    expect(code).toBe(1007);
  }
  expect(await (await fetch(`http://127.0.0.1:${port}/`)).text()).toBe("ok");
  http.close();
});
