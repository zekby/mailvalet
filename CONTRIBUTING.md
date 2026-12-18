# Contributing

Pull requests are welcome. CI (`.github/workflows/ci.yml`) must pass: tests, the typecheck and the panel build.

## Before a pull request

1. `bun run check` (runs `test`, `build:ui`, `build:pages`, `build:web`, `typecheck`).
2. A change to what an agent may do (`src/grants/rules.ts`, `src/mcp/call.ts`, `src/tools/`) comes with a test in `src/mcp/flow.test.ts` that shows the refusal as well as the yes.
3. CI runs `bash scripts/test-mail.sh` with Docker and OpenSSL 3 (starts GreenMail on loopback with a temporary TLS certificate). For a separate test server, set `MAIL_TEST_HOST` and `MAIL_TEST_CA` (PEM CA path).

## Run it locally

Requires Bun.

1. `bun install`
2. Copy `.dev.vars.example` to `.dev.vars`: fill it in (`SIGN_IN_ALLOW=*`) and add `PUBLIC_URL=http://localhost:8787` and `CONTACT_EMAIL=you@example.com`.
3. `bun run migrate:local`
4. `bun run build:web`, then `bun run dev` (`http://localhost:8787`). For panel HMR, also run `bun run dev:web` (or `bun run --cwd web dev:mock` for mock data).

Without `SMTP_PASSWORD`, sign-in codes print to the dev server log.

## Code

- bun only (`bun.lock`, `web/bun.lock`). Formatting follows `.editorconfig` (tabs in `src/`, `scripts/`, `ui/`; 2 spaces in `web/`).
- Clear names, explicit types, named constants, small functions. Comments say only what the code cannot: why, an invariant, an outside constraint.
- English in code, docs and commits. No em dashes.
- A new D1 migration takes the next free number and only adds.
- Secrets never go in the repository: Worker secrets (`wrangler secret put`) or `.dev.vars` locally.
- No mail text, subject or address is written to D1 or a log.
- A new mail protocol is one more `MailServer` (`src/mail/server.ts`), beside `src/jmap/` and `src/imap/`. The tools do not change.
