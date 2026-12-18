// /docs self-hosting section: one-click Cloudflare, interactive CLI, Docker, coding agent prompt, and updates.
import { Code, Icon } from "./ui/bits.tsx";
import { DEPLOY_URL, SOURCE_URL } from "./ui/site.ts";

/** `site` is the copy that serves this page: its /llms.txt is a page on the web, not a file of the clone. */
const agentPrompt = (site: string): string =>
	`Clone ${SOURCE_URL} and deploy my own private copy of Mailvalet to my Cloudflare account (or via Docker on my server). Read ${site}/llms.txt and the README.md of the clone, guide me through PUBLIC_URL, CONTACT_EMAIL, SMTP settings, and SIGN_IN_ALLOW, generate TOKEN_KEY and AUTH_SECRET securely, run bun run setup (or configure wrangler.jsonc and secrets), apply D1 migrations, and deploy.`;

export function SelfHostSection({ site }: { site: string }) {
	return (
		<>
			<h2 id="self-host">Host your own</h2>
			<p>
				Mailvalet is built to run on your own Cloudflare account, on the free plan (one Worker, one D1 database), or on your own server with Docker. Nothing in the
				source points back to any hosted service.
			</p>
			<p>
				<a class="btn btn-primary" href={DEPLOY_URL}>Deploy to Cloudflare</a>
			</p>
			<p>
				The button copies the source to your GitHub or GitLab account, creates the database, asks for the settings below, runs the migrations and deploys.
				Cloudflare builds every later push. With more than one Cloudflare account, Cloudflare lists them first: pick the one to deploy into and the setup page
				opens.
			</p>
			<ul>
				<li>
					<code>PUBLIC_URL</code>: the copy's https address with nothing after the host, like{" "}
					<code>{"https://<worker>.<subdomain>.workers.dev"}</code> or a domain of your own. It is never read from a request, and the deploy stops while it is
					empty.
				</li>
				<li>
					<code>CONTACT_EMAIL</code>: shown on the pages. <code>OPERATOR</code>: who runs the copy, on its privacy and terms pages.
				</li>
				<li>
					<code>MAIL_FROM</code>, <code>SMTP_HOST</code> and the secret <code>SMTP_PASSWORD</code>: the sender of sign-in codes, SMTP over TLS on port 465.
					The setup page takes no empty field: for sign-in with Google or GitHub only, type a placeholder in all three and delete the secret{" "}
					<code>SMTP_PASSWORD</code> after the deploy. Without it no mail is sent.
				</li>
				<li>
					The secrets <code>TOKEN_KEY</code> (<code>openssl rand -base64 32</code>) and <code>AUTH_SECRET</code> (<code>openssl rand -base64 48</code>). Without
					them the copy answers nothing but which one is missing.
				</li>
				<li>
					The secret <code>SIGN_IN_ALLOW</code>: addresses and <code>*@domain</code>, comma separated, or <code>*</code> for anyone. While it is empty nobody can
					sign in.
				</li>
				<li>
					Optional, the secret <code>TELEGRAM_BOT_TOKEN</code> from BotFather: sends waiting and alerts in a Telegram chat. <code>bun run telegram</code> checks
					and stores it. The copy sets its own webhook when you connect a chat under Settings; it needs an https <code>PUBLIC_URL</code>.
				</li>
			</ul>
			<p class="callout">
				<code>TOKEN_KEY</code> seals every stored app password. If you lose it or change it, every mailbox has to be connected again. Keep a copy somewhere safe.
			</p>
			<div class="key-gen" data-keygen hidden>
				<div class="flex flex-wrap items-center justify-between gap-2">
					<strong class="text-sm text-foreground">Generate secrets in your browser</strong>
					<button type="button" class="btn btn-outline" data-keygen-run>
						<Icon class="icon-[ph--arrows-clockwise] size-4" />
						Generate fresh keys
					</button>
				</div>
				<p class="text-xs">
					Generated locally with <code>crypto.getRandomValues</code>. Nothing leaves your browser. Save a backup of <code>TOKEN_KEY</code>.
				</p>
				<div class="key-gen-fields">
					<div>
						<span class="label text-xs">TOKEN_KEY (32 bytes, base64)</span>
						<div class="code">
							<pre aria-label="TOKEN_KEY"><code data-keygen-out="32"></code></pre>
							<button type="button" class="copy" aria-label="Copy TOKEN_KEY" data-copy hidden>
								<Icon class="icon-[ph--copy] size-4" />
							</button>
						</div>
					</div>
					<div>
						<span class="label text-xs">AUTH_SECRET (48 bytes, base64)</span>
						<div class="code">
							<pre aria-label="AUTH_SECRET"><code data-keygen-out="48"></code></pre>
							<button type="button" class="copy" aria-label="Copy AUTH_SECRET" data-copy hidden>
								<Icon class="icon-[ph--copy] size-4" />
							</button>
						</div>
					</div>
				</div>
			</div>

			<h3>Deploy from a terminal</h3>
			<p>
				Run the interactive setup script to configure <code>wrangler.jsonc</code>, generate keys, upload secrets, create D1, and deploy. Run again, it keeps the
				<code>TOKEN_KEY</code> and <code>AUTH_SECRET</code> the Worker has; <code>bun run setup --rotate</code> makes new ones.
			</p>
			<Code>{`git clone ${SOURCE_URL}\ncd mailvalet\nbun install\nbun run setup`}</Code>
			<p>
				For a domain of your own, bind it to the Worker as a custom domain in Cloudflare, put it in <code>PUBLIC_URL</code> and set <code>workers_dev</code> to{" "}
				<code>false</code>. Every other setting, such as daily limits, shared inbox domains or error reports, is in <a href="#settings">Settings</a>.
			</p>
			<p>
				Agent inboxes work on every copy: people prove their own domains and bring their own relay, Resend account or SMTP login. For domains on your own
				Cloudflare account, set <code>INBOX_COPY_ROUTING</code> to <code>on</code>, turn Email Routing on and send their mail to the Worker; to let them, and
				shared domains, send, bind <code>send_email</code> as <code>MAIL_OUT</code> in <code>wrangler.jsonc</code>. Docker takes inbox mail through the
				relay, Resend and MTA doors only.
			</p>
			<p>
				Sign-in with Google or GitHub: put the secrets <code>GOOGLE_CLIENT_ID</code> and <code>GOOGLE_CLIENT_SECRET</code>, or the same two for{" "}
				<code>GITHUB_</code>. The button shows once both are set. The OAuth app's callback is <code>{"<PUBLIC_URL>/api/auth/callback/<provider>"}</code>.
			</p>

			<h3>Ask a coding agent to deploy it</h3>
			<p>Paste this into Claude Code, Codex, or Cursor:</p>
			<Code label="Agent setup prompt">{agentPrompt(site)}</Code>

			<h3>Run with Docker (VPS / homelab)</h3>
			<p>
				Mailvalet also ships a standalone Bun + SQLite server with no Cloudflare account needed. SQLite data persists in <code>/data</code>, and{" "}
				<code>/healthz</code> answers <code>200 ok</code> once the copy is set up and <code>503</code> before:
			</p>
			<Code>{`git clone ${SOURCE_URL}\ncd mailvalet\ncp .dev.vars.example .env\n# Set TOKEN_KEY, AUTH_SECRET, SIGN_IN_ALLOW, SMTP_PASSWORD, and uncomment PUBLIC_URL, CONTACT_EMAIL, MAIL_FROM, SMTP_HOST\ndocker compose up -d`}</Code>
			<ul>
				<li>
					Behind a TLS reverse proxy, set <code>CLIENT_IP_HEADER</code> to the one header the proxy writes the visitor's address in, like{" "}
					<code>x-forwarded-for</code> (its last entry counts) or <code>x-real-ip</code>. Sign-in limits count per address. Set it only when nothing but the proxy
					reaches the port.
				</li>
				<li>
					The server reaches mail servers, sign-in providers and webhooks at public addresses only: a name that leads to a private, loopback or link-local
					address is refused, as on Cloudflare.
				</li>
				<li>Every var and secret of <a href="#settings">Settings</a> is a line of <code>.env</code>. Errors go to the container's log.</li>
			</ul>

			<h3>Updating your copy</h3>
			<p>Pull changes from upstream and redeploy (Workers Builds deploys automatically when you push to your repository):</p>
			<Code>{`bun run upgrade\n# or manually:\ngit remote add upstream ${SOURCE_URL}.git   # once\ngit fetch upstream\ngit merge upstream/main`}</Code>

			<h3>On your own machine</h3>
			<Code>{"cp .dev.vars.example .dev.vars   # fill it in, and uncomment PUBLIC_URL=http://localhost:8787 and CONTACT_EMAIL\nbun run migrate:local\nbun run build:web\nbun run dev"}</Code>
			<p>
				Without <code>SMTP_PASSWORD</code>, the sign-in code is printed in the dev server's log. <code>bun test</code> runs everything against an in memory database
				and a fake JMAP server. The IMAP and SMTP tests need a test mail server; the README says how to start one.
			</p>
		</>
	);
}
