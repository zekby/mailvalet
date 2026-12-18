import type { Level } from "../../grants/rules.ts";

export type Example = {
	name: string;
	mark: string;
	level: Level;
	prompt: string;
	reply: string;
	subject: string;
	body: string;
	status: string;
};

export const EXAMPLES: readonly Example[] = [
	{
		name: "Claude", mark: "claude-color", level: "ask",
		prompt: "Tell the print shop the proof looks great. Let’s go with 400 copies.",
		reply: "I’ve drafted a reply in the original thread. It’s waiting for your approval.",
		subject: "Re: Final print proof", body: "The proof looks great. Please go ahead with 400 copies. Thanks!", status: "Needs approval",
	},
	{
		name: "ChatGPT", mark: "openai", level: "read",
		prompt: "Which invoices are due before Friday?",
		reply: "I found two invoices in your Receipts folder. The first is due Tuesday.",
		subject: "Receipts", body: "Studio rental · $860 due Tuesday\nPrint deposit · $175 due Thursday", status: "Read only",
	},
	{
		name: "Cursor", mark: "cursor", level: "codes",
		prompt: "Get the latest login code for the staging site.",
		reply: "I found one code from the staging server. I can’t read the rest of the message.",
		subject: "Login code", body: "827 419\nlogin@staging.example", status: "Codes only",
	},
	{
		name: "Codex", mark: "codex-color", level: "draft",
		prompt: "Draft a reply to the bug report with our workaround.",
		reply: "I saved a reply in Drafts. You can edit it in your mail app.",
		subject: "Re: Export issue", body: "Please try exporting one folder at a time while we fix the timeout on larger exports.", status: "Draft saved",
	},
	{
		name: "Gemini", mark: "gemini-color", level: "read",
		prompt: "When should I get to the station?",
		reply: "The train leaves at 8:42. Your ticket says to arrive 15 minutes early.",
		subject: "Travel folder", body: "08:27 · Arrive at the station\n08:42 · Departure, coach B", status: "Read only",
	},
	{
		name: "Copilot", mark: "githubcopilot", level: "draft",
		prompt: "Sort this week’s build alerts into the Releases folder.",
		reply: "I found eleven build alerts and moved them into Releases.",
		subject: "Releases", body: "11 messages moved from your inbox.", status: "Filed",
	},
	{
		name: "Claude Code", mark: "claudecode-color", level: "codes",
		prompt: "Find the confirmation link for my test account.",
		reply: "I found one verification link from the test server.",
		subject: "Account confirmation", body: "Confirmation link found. The rest of the message stays private.", status: "Codes only",
	},
	{
		name: "Perplexity", mark: "perplexity-color", level: "read",
		prompt: "Pull the renewal dates from our supplier emails.",
		reply: "I found two deadlines in the Contracts folder.",
		subject: "Upcoming renewals", body: "June 18 · Equipment rental\nJuly 1 · Studio lease", status: "Read only",
	},
	{
		name: "n8n", mark: "n8n-color", level: "full",
		prompt: "Confirm the lunch count with the events team.",
		reply: "I replied to the original request. Your rules allow replies to the events team.",
		subject: "Re: Catering request", body: "Thanks for the details. We’ve booked lunch for 18 people this Thursday.", status: "Reply sent",
	},
	{
		name: "Windsurf", mark: "windsurf", level: "read",
		prompt: "Which release first used the new file format?",
		reply: "The earliest mention is in the May release notes attached to the announcement.",
		subject: "Release notes", body: "Version 3.8 · May 14\nNew export format enabled by default", status: "Attachment read",
	},
	{
		name: "Mistral", mark: "mistral-color", level: "draft",
		prompt: "Write a short update on the delayed shipment.",
		reply: "I saved an update based on the tracking email for you to review.",
		subject: "Re: Replacement parts", body: "The parts left the depot this morning. We expect them on Thursday and will confirm when they arrive.", status: "Draft saved",
	},
	{
		name: "Grok", mark: "grok", level: "read",
		prompt: "What changed about tomorrow’s venue?",
		reply: "The talk moved upstairs. The arrival time is unchanged.",
		subject: "Event update", body: "Doors open at 17:45\nStudio 3, second floor", status: "Read only",
	},
	{
		name: "DeepSeek", mark: "deepseek-color", level: "codes",
		prompt: "Find the code for my test account.",
		reply: "The latest message from the test server includes a code.",
		subject: "Test account", body: "619 372\nverify@test.example", status: "Codes only",
	},
	{
		name: "Kimi", mark: "kimi-color", level: "read",
		prompt: "Do the workshop tickets include lunch?",
		reply: "Yes. The booking receipt lists lunch for both days.",
		subject: "Registration receipt", body: "Weekend workshop\nIncludes lunch and materials", status: "Read only",
	},
	{
		name: "Qwen", mark: "qwen-color", level: "draft",
		prompt: "Flag the unread messages about customs clearance.",
		reply: "I flagged three messages in the Shipping folder for review.",
		subject: "Shipping", body: "3 messages flagged\nNo messages moved", status: "Updated",
	},
	{
		name: "Meta AI", mark: "metaai-color", level: "read",
		prompt: "When does registration for the ceramics class close?",
		reply: "The studio needs your form by Wednesday evening.",
		subject: "Studio bulletin", body: "Wednesday at 18:00\nBring your own apron", status: "Read only",
	},
	{
		name: "Manus", mark: "manus", level: "ask",
		prompt: "Reply to the hotel and ask for a quiet room.",
		reply: "The request is ready for you to review.",
		subject: "Re: Your reservation", body: "Could I have a quiet room away from the elevator, please? Thank you.", status: "Needs approval",
	},
	{
		name: "Goose", mark: "goose", level: "read",
		prompt: "What’s blocking the migration?",
		reply: "The database team is waiting for the final backup report.",
		subject: "Migration thread", body: "Backup restored · Complete\nVerification report · Pending", status: "Read only",
	},
	{
		name: "Cline", mark: "cline", level: "draft",
		prompt: "Draft a reply asking for the crash logs.",
		reply: "I saved a request in the support thread.",
		subject: "Re: Startup crash", body: "Could you attach the crash log and let us know which version you’re running?", status: "Draft saved",
	},
	{
		name: "Roo Code", mark: "roocode", level: "read",
		prompt: "Find the latest review comments on the API changes.",
		reply: "The reviewer asked for two things in the most recent thread.",
		subject: "API review", body: "Add a pagination example\nDocument the timeout", status: "Read only",
	},
	{
		name: "Kilo Code", mark: "kilocode", level: "codes",
		prompt: "Fetch a login code for the build server.",
		reply: "Here’s the latest code from the build server.",
		subject: "Build server", body: "438 265\nlogin@build.example", status: "Codes only",
	},
	{
		name: "Amp", mark: "amp-color", level: "draft",
		prompt: "Move resolved alerts out of the inbox.",
		reply: "I filed the resolved alerts. The two open incidents are still in your inbox.",
		subject: "Resolved alerts", body: "9 messages moved\n2 open incidents left in place", status: "Filed",
	},
	{
		name: "OpenCode", mark: "opencode", level: "read",
		prompt: "Which tests failed in the last build report?",
		reply: "The report shows one failure in the billing suite.",
		subject: "Build report", body: "Invoice export · Timed out\n117 other checks passed", status: "Read only",
	},
	{
		name: "Devin", mark: "devin-color", level: "ask",
		prompt: "Reply that the patch is ready to test.",
		reply: "The reply is waiting in Mailvalet for your review.",
		subject: "Re: Preview build", body: "We’ve fixed the import issue. Could you try the latest preview and let us know how it goes?", status: "Needs approval",
	},
	{
		name: "Kiro", mark: "kiro-color", level: "draft",
		prompt: "Turn the launch feedback into a reply for the team.",
		reply: "I drafted a summary from the messages in Launch.",
		subject: "Re: Launch feedback", body: "The main requests were a shorter signup form and clearer instructions for adding a second workspace.", status: "Draft saved",
	},
	{
		name: "Trae", mark: "trae-color", level: "read",
		prompt: "Check the design thread for the final icon size.",
		reply: "The team agreed on two sizes in the latest email.",
		subject: "Design handoff", body: "Toolbar · 20 px\nSidebar · 24 px", status: "Read only",
	},
	{
		name: "Lovable", mark: "lovable-color", level: "ask",
		prompt: "Ask the studio if they can deliver the photos by Friday.",
		reply: "I wrote a reply in the project thread. You can send or decline it here.",
		subject: "Re: Product photos", body: "Would it be possible to deliver the edited photos by Friday afternoon?", status: "Needs approval",
	},
	{
		name: "Replit", mark: "replit-color", level: "codes",
		prompt: "Get a fresh code for the preview environment.",
		reply: "I found the latest code for the preview environment.",
		subject: "Preview login", body: "357 813\nlogin@preview.example", status: "Codes only",
	},
	{
		name: "LM Studio", mark: "lmstudio", level: "read",
		prompt: "Summarize the research digest in my Reading folder.",
		reply: "This issue covers two new studies about transit.",
		subject: "Research digest", body: "Night buses on rural routes\nWeekend demand for rail", status: "Read only",
	},
	{
		name: "Zapier", mark: "zapier-color", level: "full",
		prompt: "Confirm receipt of the approved invoice.",
		reply: "I replied to the billing team within your rule for approved recipients.",
		subject: "Re: November invoice", body: "We received the invoice and logged it for payment. Thank you.", status: "Reply sent",
	},
];
