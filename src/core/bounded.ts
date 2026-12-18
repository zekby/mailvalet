// Reading what someone else sends, no further than a limit: a body that never ends would otherwise be held whole in memory.

/** The first `max` bytes of a body, and whether there was more. It is read no further than that. */
async function readUpTo(source: Request | Response, max: number): Promise<{ bytes: Uint8Array<ArrayBuffer>; more: boolean }> {
	const reader = source.body?.getReader();
	if (!reader) return { bytes: new Uint8Array(), more: false };
	const chunks: Uint8Array[] = [];
	let size = 0;
	let more = false;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) {
			reader.releaseLock();
			break;
		}
		const room = max - size;
		chunks.push(value.subarray(0, Math.max(room, 0)));
		size += value.byteLength;
		if (size > max) {
			await reader.cancel().catch(() => undefined);
			more = true;
			break;
		}
	}
	const bytes = new Uint8Array(Math.min(size, max));
	let at = 0;
	for (const chunk of chunks) {
		bytes.set(chunk, at);
		at += chunk.byteLength;
	}
	return { bytes, more };
}

/** The body's bytes; null when it is longer than `max` bytes. It is read no further than that. */
export async function bytesWithin(source: Request | Response, max: number): Promise<Uint8Array<ArrayBuffer> | null> {
	if (Number(source.headers.get("content-length")) > max) {
		await source.body?.cancel().catch(() => undefined);
		return null;
	}
	const { bytes, more } = await readUpTo(source, max);
	return more ? null : bytes;
}

/** The body as text; null when it is longer than `max` bytes. It is read no further than that. */
export async function textWithin(source: Request | Response, max: number): Promise<string | null> {
	const bytes = await bytesWithin(source, max);
	return bytes === null ? null : new TextDecoder().decode(bytes);
}

/** The text of the first `max` bytes of a body, whatever its length. The cut may fall inside a character. */
export const textUpTo = async (source: Request | Response, max: number): Promise<string> => new TextDecoder().decode((await readUpTo(source, max)).bytes);

/** The body as JSON; null when it is longer than `max` bytes or is no JSON. */
export async function jsonWithin(source: Request | Response, max: number): Promise<unknown> {
	const text = await textWithin(source, max).catch(() => null);
	if (text === null) return null;
	try {
		return JSON.parse(text) as unknown;
	} catch {
		return null;
	}
}

/** What a stream starts in when it claims no size: it grows as it is read. */
const FIRST_BYTES = 64 * 1024;

/**
 * The bytes of a stream; null when it is longer than `max` bytes. It is read no further than that, into one buffer sized by
 * `expected` (the size it claims) when that fits, so the bytes are held once and never copied from chunks.
 */
export async function streamWithin(source: ReadableStream<Uint8Array> | null, max: number, expected = 0): Promise<Uint8Array<ArrayBuffer> | null> {
	if (!source) return new Uint8Array(0);
	const reader = source.getReader();
	let buffer = new Uint8Array(Math.min(max, expected > 0 ? expected : FIRST_BYTES));
	let size = 0;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) return buffer.subarray(0, size);
		if (size + value.byteLength > max) {
			await reader.cancel().catch(() => undefined);
			return null;
		}
		if (size + value.byteLength > buffer.length) {
			const grown = new Uint8Array(Math.min(max, Math.max(size + value.byteLength, buffer.length * 2)));
			grown.set(buffer.subarray(0, size));
			buffer = grown;
		}
		buffer.set(value, size);
		size += value.byteLength;
	}
}
