import { ASK_DAYS } from "../../asks/store.ts";
import { Icon } from "../ui/bits.tsx";
import { LEVEL_TEXT } from "../ui/site.ts";
import { EXAMPLES, type Example } from "./examples.ts";

const FEATURED = 9;
const first = EXAMPLES[0];

function Stamp({ example, index }: { example: Example; index: number }) {
	return (
		<button
			type="button"
			class="stamp"
			hidden={index >= FEATURED}
			aria-pressed={index === 0 ? "true" : "false"}
			aria-controls="example"
			data-level={example.level}
			data-access={LEVEL_TEXT[example.level].label}
			data-prompt={example.prompt}
			data-reply={example.reply}
			data-subject={example.subject}
			data-body={example.body}
			data-status={example.status}
		>
			<span class="stamp-face caption-3">
				<img src={`/agents/${example.mark}.svg`} width="36" height="36" alt="" loading="lazy" />
				<span>{example.name}</span>
			</span>
		</button>
	);
}

function Actions() {
	return (
		<div class="example-actions">
			<span class="caption-5 mr-auto">Demo only</span>
			<span class="outcome body-4" role="status">
				<Icon class="icon-[ph--check-circle] size-4.5" />
				<span data-field="status">{first.status}</span>
			</span>
			<div class="flex items-center gap-2" data-choices hidden>
				<button type="button" class="btn btn-outline button-sm" data-decline>Decline</button>
				<button type="button" class="btn btn-primary button-sm" data-approve>
					<Icon class="icon-[ph--check] size-4" />Approve and send
				</button>
			</div>
			<button type="button" class="btn btn-outline button-sm" data-replay hidden>
				<Icon class="icon-[ph--arrows-clockwise] size-4" />Replay
			</button>
		</div>
	);
}

/** What Ask first looks like to the person: the draft waits, read fresh from the mailbox, for their yes. */
function AskNote() {
	return (
		<p class="ask-note body-6" data-ask hidden={first.level !== "ask"}>
			<Icon class="icon-[ph--hourglass-medium] size-4.5" />
			<span>
				Waiting for your yes in the panel. Nothing leaves the mailbox until you approve, and a send nobody answers ends after {ASK_DAYS} days.
			</span>
		</p>
	);
}

function ExamplePanel() {
	const src = `/agents/${first.mark}.svg`;
	return (
		<div id="example" class="example">
			<div class="conversation">
				<div class="flex items-center justify-between gap-2">
					<h3 class="byline">
						<img src={src} alt="" width="24" height="24" />
						<span data-field="name">{first.name}</span>
					</h3>
					<span class="body-6 text-muted-foreground">Example chat</span>
				</div>
				<p class="prompt" data-field="prompt">{first.prompt}</p>
				<div class="flex items-start gap-3">
					<img src={src} alt="" width="24" height="24" />
					<p data-field="reply">{first.reply}</p>
				</div>
				<p class="mt-auto flex items-center gap-2 body-6 text-muted-foreground">
					<Icon class="icon-[ph--plugs-connected] size-5" />Requires remote MCP support
				</p>
			</div>
			<div class="example-result">
				<div class="flex items-center justify-between gap-2">
					<h3 class="byline">
						<img src="/icon.svg" alt="" width="24" height="24" />Mailvalet
					</h3>
					<span class="permission caption-3">
						<Icon class="icon-[ph--lock-key] size-4" /><span data-field="access">{LEVEL_TEXT[first.level].label}</span>
					</span>
				</div>
				<div class="letter">
					<strong class="body-1" data-field="subject">{first.subject}</strong>
					<p class="body-6 mt-2 whitespace-pre-line" data-field="body">{first.body}</p>
				</div>
				<AskNote />
				<Actions />
			</div>
		</div>
	);
}

export function Gallery() {
	return (
		<section class="wrap gallery" aria-labelledby="agents">
			<div class="flex items-center justify-between gap-2">
				<h2 class="heading-5" id="agents"><span class="picker-label">Pick your agent</span><noscript>Example conversation</noscript></h2>
				<button type="button" class="inline-link title-4" aria-expanded="false" aria-controls="stamps" data-expand>
					<span>All {EXAMPLES.length} agents</span><Icon class="icon-[ph--squares-four] size-4.5" />
				</button>
			</div>
			<div id="stamps" role="group" aria-labelledby="agents" class="stamps" data-featured={FEATURED}>
				{EXAMPLES.map((example, index) => <Stamp example={example} index={index} />)}
			</div>
			<ExamplePanel />
			<span class="sr-only" aria-live="polite" data-announcement />
		</section>
	);
}
