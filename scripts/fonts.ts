// Copies the Geist font files and landing-page agent marks into public/ (built, not committed).
import { copyFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { EXAMPLES } from "../src/pages/home/examples.ts";

const ROOT = join(import.meta.dirname, "..");
const OUT = join(ROOT, "public/fonts");
const FILES = [
	["@fontsource-variable/geist/files/geist-latin-wght-normal.woff2", "geist.woff2"],
	["@fontsource-variable/geist/files/geist-latin-ext-wght-normal.woff2", "geist-ext.woff2"],
	["@fontsource-variable/geist-mono/files/geist-mono-latin-wght-normal.woff2", "geist-mono.woff2"],
	["@fontsource-variable/geist-mono/files/geist-mono-latin-ext-wght-normal.woff2", "geist-mono-ext.woff2"],
] as const;

mkdirSync(OUT, { recursive: true });
for (const [from, to] of FILES) copyFileSync(join(ROOT, "node_modules", from), join(OUT, to));

const agents = join(ROOT, "public/agents");
mkdirSync(agents, { recursive: true });
for (const { mark } of EXAMPLES) {
	const file = `${mark}.svg`;
	copyFileSync(join(ROOT, "node_modules/@lobehub/icons-static-svg/icons", file), join(agents, file));
}
