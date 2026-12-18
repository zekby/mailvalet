// bun run build:og renders the link preview from the landing page artwork.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Resvg } from "@resvg/resvg-js";
import satori from "satori";

const ROOT = join(import.meta.dirname, "..");
const WIDTH = 1200;
const HEIGHT = 630;
const ART_SIZE = 416;
const FRAME_WIDTH = 360;
const INK = "#132442";
const BLUE = "#173fbe";

const font = (weight: 400 | 600) => readFileSync(join(ROOT, `node_modules/@fontsource/geist/files/geist-latin-${weight}-normal.woff`));
const icon = readFileSync(join(ROOT, "public/icon.svg")).toString("base64");
const sheet = await new Bun.Image(join(ROOT, "public/postal.webp")).png().buffer();

type Node = { type: string; props: Record<string, unknown> & { children?: Node | Node[] | string } };
const el = (type: string, style: Record<string, unknown>, children?: Node | Node[] | string, extra: Record<string, unknown> = {}): Node => ({ type, props: { style, children, ...extra } });

function illustration(side: "left" | "right"): Node {
	const frame = { position: "absolute", display: "flex", overflow: "hidden", top: (HEIGHT - ART_SIZE) / 2, [side]: -32, width: FRAME_WIDTH, height: ART_SIZE };
	const art = el("img", { position: "absolute", [side]: 0 }, undefined, {
		width: ART_SIZE * 2, height: ART_SIZE, src: `data:image/png;base64,${sheet.toString("base64")}`,
	});
	return el("div", frame, art);
}

const picture = el("div", {
	width: WIDTH, height: HEIGHT, display: "flex", flexDirection: "column", alignItems: "center",
	justifyContent: "center", background: "#fff", fontFamily: "Geist", color: INK,
}, [
	illustration("left"),
	illustration("right"),
	el("div", { display: "flex", alignItems: "center", gap: 12, fontSize: 30, fontWeight: 600, letterSpacing: -1 }, [
		el("img", {}, undefined, { width: 48, height: 48, src: `data:image/svg+xml;base64,${icon}` }),
		el("div", {}, "Mailvalet"),
	]),
	el("div", {
		display: "flex", flexDirection: "column", alignItems: "center", marginTop: 48, marginBottom: 40,
		fontSize: 60, fontWeight: 600, letterSpacing: -3, lineHeight: 1,
	}, [
		el("div", {}, "Email for AI agents."),
		el("div", { color: BLUE }, "You set the rules."),
	]),
	el("div", { fontSize: 24, color: "#59667d" }, "A free, open source MCP server"),
]);

const svg = await satori(picture as unknown as Parameters<typeof satori>[0], {
	width: WIDTH,
	height: HEIGHT,
	fonts: [
		{ name: "Geist", data: font(400), weight: 400, style: "normal" },
		{ name: "Geist", data: font(600), weight: 600, style: "normal" },
	],
});
writeFileSync(join(ROOT, "public/og.png"), new Resvg(svg).render().asPng());
