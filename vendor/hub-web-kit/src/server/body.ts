// A request's body has a largest size (ADR-2026-12-25-kit-small-guards): a route reads a body whole before it checks
// it, so without a limit one request fills the server's memory. No Node import: the Workers entry takes this file too.

/** The largest body taken by default, in bytes: the kit's largest route (AI, 25 MB of photos) with room. */
export const BODY_MAX = 32 * 1024 * 1024;

/** What a larger body is answered, with 413. */
export const TOO_LARGE = "body too large";

/** A configured limit, checked: a whole number of bytes, at least 1. */
export function bodyMaxFrom(max: number = BODY_MAX): number {
  if (!Number.isInteger(max) || max < 1) throw new Error(`bodyMax: not a number of bytes: ${max}`);
  return max;
}

/**
 * The request, its body within `max` bytes, or null past it. A declared length is believed: the HTTP server reads no
 * more than it. A body with no length (chunked) is read here, at most `max` bytes of it, then handed on whole.
 */
export async function withinBody(request: Request, max: number): Promise<Request | null> {
  const declared = request.headers.get("content-length");
  if (declared !== null && !request.headers.has("transfer-encoding")) return Number(declared) <= max ? request : null;
  if (request.method === "GET" || request.method === "HEAD" || !request.body) return request;
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  const body = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    body.set(chunk, at);
    at += chunk.byteLength;
  }
  return new Request(request, { body });
}
