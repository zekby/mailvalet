// A picture as the bytes the sender attached, for the agent to look at. The header says its type and size; the pixels are never
// decoded here, and a type, a size or motion a host would struggle to show keeps it a link.

const SIDE_MAX = 8_000;
/** A host decodes the picture to show it: 4 bytes a pixel, so about 100 MB at this cap. */
const PIXELS_MAX = 25_000_000;

/** The detected format, never the type the mail declared. */
const MEDIA_TYPES: Record<string, string> = { png: "image/png", jpg: "image/jpeg", gif: "image/gif", webp: "image/webp" };

export type ImageFailure = "unknown" | "too_large" | "moving";
export type Picture = { data: string; mimeType: string; width: number; height: number };

const ascii = (bytes: Uint8Array, at: number, length: number): string => String.fromCharCode(...bytes.subarray(at, at + length));

/** An APNG says `acTL` before its first image data. */
function pngMoves(bytes: Uint8Array): boolean {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	for (let at = 8; at + 8 <= bytes.length; ) {
		const type = ascii(bytes, at + 4, 4);
		if (type === "acTL") return true;
		if (type === "IDAT") return false;
		at += 12 + view.getUint32(at);
	}
	return false;
}

/** An extended WebP sets the animation bit of its `VP8X` flags. */
const webpMoves = (bytes: Uint8Array): boolean => ascii(bytes, 12, 4) === "VP8X" && ((bytes[20] ?? 0) & 0x02) !== 0;

/** A GIF with more than one image: walked block by block, as far as the bytes go. */
function gifMoves(bytes: Uint8Array): boolean {
	const skipBlocks = (from: number): number => {
		let at = from;
		while (at < bytes.length && bytes[at] !== 0) at += (bytes[at] ?? 0) + 1;
		return at + 1;
	};
	const colors = (flags: number): number => ((flags & 0x80) === 0 ? 0 : 3 * 2 ** ((flags & 0x07) + 1));
	let at = 13 + colors(bytes[10] ?? 0);
	let images = 0;
	while (at < bytes.length) {
		const block = bytes[at];
		if (block === 0x2c) {
			images += 1;
			if (images > 1) return true;
			at = skipBlocks(at + 10 + colors(bytes[at + 9] ?? 0) + 1);
		} else if (block === 0x21) at = skipBlocks(at + 2);
		else return false;
	}
	return false;
}

const MOVES: Record<string, (bytes: Uint8Array) => boolean> = { png: pngMoves, webp: webpMoves, gif: gifMoves };

/** The picture as an MCP image: PNG, JPEG, GIF or WebP that holds still, each side 1 to 8,000 pixels. */
export async function imageOf(bytes: Uint8Array): Promise<Picture | ImageFailure> {
	const { imageSize } = await import("image-size");
	let size: { type?: string; width: number; height: number };
	try {
		size = imageSize(bytes);
	} catch {
		return "unknown";
	}
	const mimeType = MEDIA_TYPES[size.type ?? ""];
	if (!mimeType) return "unknown";
	const { width, height } = size;
	if (!(width >= 1 && height >= 1) || width > SIDE_MAX || height > SIDE_MAX || width * height > PIXELS_MAX) return "too_large";
	if (MOVES[size.type ?? ""]?.(bytes)) return "moving";
	return { data: Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("base64"), mimeType, width, height };
}
