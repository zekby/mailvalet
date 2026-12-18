// Secrets at rest: AES-256-GCM with a fresh 12-byte IV; the mailbox id is the associated data, so a
// ciphertext copied onto another mailbox row does not decrypt.
import { base64, base64Url } from "@better-auth/utils/base64";
import { createHash } from "@better-auth/utils/hash";

const IV_BYTES = 12;
const KEY_BYTES = 32;

export async function tokenKey(base64Key: string | undefined): Promise<CryptoKey> {
	const raw = base64Key ? base64.decode(base64Key) : new Uint8Array(0);
	if (raw.length !== KEY_BYTES) throw new Error("TOKEN_KEY must be 32 bytes, base64");
	return crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
}

export async function seal(key: CryptoKey, plain: string, context: string): Promise<string> {
	const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
	const additionalData = new TextEncoder().encode(context);
	const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData }, key, new TextEncoder().encode(plain)));
	const out = new Uint8Array(IV_BYTES + cipher.length);
	out.set(iv);
	out.set(cipher, IV_BYTES);
	return base64.encode(out);
}

export async function open(key: CryptoKey, sealed: string, context: string): Promise<string> {
	const bytes = base64.decode(sealed);
	const additionalData = new TextEncoder().encode(context);
	const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: bytes.slice(0, IV_BYTES), additionalData }, key, bytes.slice(IV_BYTES));
	return new TextDecoder().decode(plain);
}

/** A random id for urls and cookies: 32 bytes as base64url unless asked shorter. */
export function randomId(bytes = 32): string {
	return base64Url.encode(crypto.getRandomValues(new Uint8Array(bytes)), { padding: false });
}

export const sha256 = (text: string): Promise<string> => createHash("SHA-256", "hex").digest(text);

/** An HMAC-SHA-256 key of its own for one use of TOKEN_KEY (HKDF, `context` as its info): a MAC of one use proves nothing in another. */
export async function macKey(base64Key: string | undefined, context: string): Promise<CryptoKey> {
	const raw = base64Key ? base64.decode(base64Key) : new Uint8Array(0);
	if (raw.length !== KEY_BYTES) throw new Error("TOKEN_KEY must be 32 bytes, base64");
	const base = await crypto.subtle.importKey("raw", raw, "HKDF", false, ["deriveKey"]);
	const info = new TextEncoder().encode(`mailvalet ${context}`);
	return crypto.subtle.deriveKey({ name: "HKDF", hash: "SHA-256", salt: new Uint8Array(0), info }, base, { name: "HMAC", hash: "SHA-256", length: 256 }, false, ["sign", "verify"]);
}

const bufferOf = (data: Uint8Array): Uint8Array<ArrayBuffer> => (data.buffer instanceof ArrayBuffer ? (data as Uint8Array<ArrayBuffer>) : new Uint8Array(data));
const bytesOf = (data: string | Uint8Array): Uint8Array<ArrayBuffer> => (typeof data === "string" ? new TextEncoder().encode(data) : bufferOf(data));

/** The MAC of `data`, base64url. */
export async function macOf(key: CryptoKey, data: string | Uint8Array): Promise<string> {
	return base64Url.encode(new Uint8Array(await crypto.subtle.sign("HMAC", key, bytesOf(data))), { padding: false });
}

/** Whether `mac` is the MAC of `data`, compared in constant time. */
export async function macHolds(key: CryptoKey, data: string | Uint8Array, mac: string): Promise<boolean> {
	try {
		return await crypto.subtle.verify("HMAC", key, base64Url.decode(mac), bytesOf(data));
	} catch {
		return false;
	}
}

/** SHA-256 of bytes, base64url. */
export async function digestOf(data: Uint8Array): Promise<string> {
	return base64Url.encode(new Uint8Array(await crypto.subtle.digest("SHA-256", bufferOf(data))), { padding: false });
}
