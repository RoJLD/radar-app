// The random tokens of the sessions and the links, and the hash they are stored as. WebCrypto: Node and Workers.

export const toB64url = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/** A random token, base64url (256 bits by default). */
export const randomToken = (bytes = 32): string => toB64url(crypto.getRandomValues(new Uint8Array(bytes)));

/** The SHA-256 of a text, in hex. */
export async function sha256(text: string): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
