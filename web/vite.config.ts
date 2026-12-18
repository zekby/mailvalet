import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import { defineConfig, type Plugin } from "vite"

/** Where `bun run dev` of the Worker listens: the dev server sends it what the panel does not answer itself. */
const WORKER = process.env.WORKER_URL ?? "http://localhost:8787"

/** The Worker answers every /panel path with the app's one page (src/pages/panel.ts); the dev server does the same. */
const panelPaths = (): Plugin => ({
  name: "panel-paths",
  configureServer(server) {
    if (server.config.mode === "mock") {
      const assets = new Map<string, string>([
        ["/postal.webp", "image/webp"],
        ["/postmark.svg", "image/svg+xml"],
        ["/icon.svg", "image/svg+xml"],
        ...["geist", "geist-ext", "geist-mono", "geist-mono-ext"].map((name) => [`/fonts/${name}.woff2`, "font/woff2"] as const),
      ])
      server.middlewares.use((request, response, next) => {
        const path = request.url?.split("?")[0] ?? ""
        const type = assets.get(path)
        if (!type) return next()
        response.setHeader("Content-Type", type)
        response.end(readFileSync(resolve(import.meta.dirname, "../public", path.slice(1))))
      })
    }
    server.middlewares.use((request, _response, next) => {
      if (request.url === "/panel" || request.url?.startsWith("/panel/")) request.url = "/_panel/"
      next()
    })
  },
})

export default defineConfig({
  base: "/_panel/",
  plugins: [react(), tailwindcss(), panelPaths()],
  resolve: { alias: { "@": resolve(import.meta.dirname, "src") } },
  server: {
    port: 5173,
    proxy: Object.fromEntries(["/api", "/fonts", "/icon.svg", "/postal.webp", "/postmark.svg", "/sign-in", "/sign-out", "/consent"].map((path) => [path, { target: WORKER, changeOrigin: false }])),
  },
  build: { outDir: resolve(import.meta.dirname, "../public/_panel"), emptyOutDir: true },
})
