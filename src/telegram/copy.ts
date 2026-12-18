// Every word the Telegram bot says that is not a name: its profile, its commands and its answers. Names and draft text are set in
// by format.ts, escaped.

/** BotFather's limits: the short text 120 characters, the long one 512. */
export const BOT_PROFILE = {
	short: "Mailvalet for your phone: hear about sends that wait for your yes, pause every agent, and get security alerts.",
	description:
		"This bot is the phone side of a Mailvalet panel. Connect it from Settings in your panel. It tells you when an agent waits for your yes to send a mail, when a mailbox needs connecting again, and when a new browser signs in or a manager changes something. /pause stops every agent at once. It shows a draft only when you ask, and only if you turned that on in Settings.",
};

export const COMMANDS = [
	{ command: "status", description: "Paused or not, sends waiting, mailboxes to connect again" },
	{ command: "waiting", description: "The sends that wait for your yes" },
	{ command: "pause", description: "Stop every agent now" },
	{ command: "resume", description: "Let agents work again" },
	{ command: "lock", description: "Pause agents and sign out every browser" },
	{ command: "stop", description: "Disconnect this chat" },
	{ command: "help", description: "What this bot does" },
];

export const SAY = {
	help: [
		"<b>Mailvalet</b>",
		"I tell you when an agent waits for your yes to send a mail, and when something about your account needs a look.",
		"",
		"/status: paused or not, and what waits",
		"/waiting: the sends that wait for your yes",
		"/pause: stop every agent now",
		"/resume: let agents work again",
		"/lock: pause agents and sign out every browser",
		"/stop: disconnect this chat",
	].join("\n"),
	notLinked: "This chat is not connected to a Mailvalet account. Open Settings in your Mailvalet panel and choose Connect Telegram.",
	linked: "Connected. This chat now hears about your Mailvalet account. /help says what I do.",
	linkUsed: "That link does not work any more. Make a new one under Settings in your Mailvalet panel.",
	stopped: "Disconnected. This chat hears nothing more. You can connect again from Settings in your panel.",
	paused: "Every agent is paused. Nothing is read or sent until you resume.",
	resumeSure: "Let every agent work again?",
	resumed: "Agents can work again.",
	lockSure: "Pause every agent and sign out every browser? You sign in again in the panel after.",
	locked: "Locked: every agent is paused and every browser is signed out.",
	cancelled: "Nothing changed.",
	noneWaiting: "No send waits for your yes.",
	moreWaiting: (more: number, url: string) => `${more} more wait. See them all: ${url}`,
	moreAsks: "More sends wait for your yes. /waiting shows them.",
	gone: "This send no longer waits for an answer.",
	approveOff: "Approving in Telegram is off. Turn it on in Settings, or answer in the panel.",
	showFirst: "Show the draft first, then say yes.",
	shownOld: "The draft was shown too long ago. Show it again first.",
	notNewest: "This message is out of date. Use the newest message for this send, or /waiting.",
	changed: "The draft was changed in the panel just now. Show it again.",
	pausedYes: "Agents are paused, so nothing is sent. /resume first, then say yes again.",
	unreadable: "The mail server did not give the draft. Try again, or answer in the panel.",
	hideFailed: "Telegram did not update the message. Try again.",
	tooLong: "Too long to read here: read it in the panel to say yes.",
	sending: "Sending…",
	unknown: "I do not know that one. /help says what I do.",
} as const;

export const BUTTON = {
	show: "Show draft",
	send: "Send it",
	decline: "Decline",
	hide: "Hide",
	review: "Review in panel",
	pause: "Pause agents",
	resume: "Resume",
	resumeSure: "Yes, resume",
	lock: "Lock",
	lockSure: "Yes, lock",
	cancel: "Cancel",
	waiting: "Sends waiting",
	mailboxes: "Open mailboxes",
	settings: "Open settings",
} as const;

/** How a send ended, as its message says after. */
export const ENDED = {
	sent: "Sent",
	declined: "Declined",
	byManager: "Declined by a manager",
	expired: "Expired",
	withdrawn: "Withdrawn by the agent",
	dropped: "No longer waits",
	failed: "Failed",
} as const;
