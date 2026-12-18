const tray = document.getElementById("stamps");
const stamps = [...tray.querySelectorAll(".stamp")];
const featured = Number(tray.dataset.featured);
const expand = document.querySelector("[data-expand]");
const more = expand.querySelector("span");
const all = more.textContent;
const demo = document.getElementById("example");
const choices = demo.querySelector("[data-choices]");
const outcome = demo.querySelector(".outcome");
const replay = demo.querySelector("[data-replay]");
const waiting = demo.querySelector("[data-ask]");
const fields = Object.fromEntries([...demo.querySelectorAll("[data-field]")].map((field) => [field.dataset.field, field]));
const announcement = document.querySelector("[data-announcement]");
let current = stamps[0];

function showAll(open) {
	expand.setAttribute("aria-expanded", String(open));
	more.textContent = open ? "Show fewer" : all;
	tray.classList.toggle("expanded", open);
	// A choice from the full set keeps its place in the short row.
	const slots = stamps.indexOf(current) < featured ? featured : featured - 1;
	stamps.forEach((stamp, index) => {
		stamp.hidden = !open && index >= slots && stamp !== current;
	});
	if (!open) current.scrollIntoView({ block: "nearest", inline: "nearest" });
}

function showRequest() {
	const ask = current.dataset.level === "ask";
	fields.reply.textContent = current.dataset.reply;
	fields.status.textContent = current.dataset.status;
	choices.hidden = !ask;
	waiting.hidden = !ask;
	outcome.hidden = ask;
	replay.hidden = true;
}

function choose(stamp) {
	current.setAttribute("aria-pressed", "false");
	current = stamp;
	stamp.setAttribute("aria-pressed", "true");
	const mark = stamp.querySelector("img");
	for (const image of demo.querySelectorAll(".conversation img")) image.src = mark.src;
	fields.name.textContent = stamp.textContent.trim();
	for (const key of ["prompt", "subject", "body", "access"]) fields[key].textContent = stamp.dataset[key];
	showRequest();
	announcement.textContent = `${fields.name.textContent}. ${stamp.dataset.access}. ${stamp.dataset.prompt} ${stamp.dataset.reply}`;
	if (tray.classList.contains("expanded")) showAll(false);
}

function decide(approved) {
	fields.reply.textContent = approved
		? "You approved the reply. In a connected mailbox, Mailvalet would send it now."
		: "You declined the request. Nothing was sent.";
	fields.status.textContent = approved ? "Approved" : "Declined";
	choices.hidden = true;
	waiting.hidden = true;
	outcome.hidden = false;
	replay.hidden = false;
	replay.focus({ preventScroll: true });
}

expand.addEventListener("click", () => showAll(!tray.classList.contains("expanded")));
for (const stamp of stamps) stamp.addEventListener("click", () => choose(stamp));
demo.querySelector("[data-approve]").addEventListener("click", () => decide(true));
demo.querySelector("[data-decline]").addEventListener("click", () => decide(false));
replay.addEventListener("click", () => {
	showRequest();
	choices.querySelector("button").focus({ preventScroll: true });
});
showRequest();
