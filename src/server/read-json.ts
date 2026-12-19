import type { IncomingMessage } from "node:http";

/** Read a JSON request body, refusing anything larger than `maxBytes` before it can fill memory. */
export async function readJson(req: AsyncIterable<Buffer> & Pick<IncomingMessage, "headers">, maxBytes: number): Promise<unknown> {
  if (Number(req.headers["content-length"] ?? 0) > maxBytes) throw new BodyTooLarge();
  const chunks: Buffer[] = [];
  let length = 0;
  for await (const chunk of req) {
    length += chunk.length;
    if (length > maxBytes) throw new BodyTooLarge();
    chunks.push(chunk);
  }
  return chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : undefined;
}

export class BodyTooLarge extends Error {
  constructor() {
    super("request is too large");
  }
}
