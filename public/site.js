document.documentElement.classList.add("js");

const STEP_MS = 60;
const STEPS_MAX_MS = 400;
const COPIED_MS = 1600;
const COPY_ERROR_MS = 5000;
const WORD_MS = 55;

function menu() {
	const button = document.querySelector("[data-menu]");
	const panel = document.getElementById("menu");
	if (!button || !panel) return;
	const links = [...panel.querySelectorAll("a")];
	const background = document.querySelectorAll("main, footer, .skip");
	const step = Math.min(STEP_MS, STEPS_MAX_MS / Math.max(1, links.length));
	links.forEach((link, index) => link.style.setProperty("animation-delay", `${index * step}ms`));
	const set = (open) => {
		button.setAttribute("aria-expanded", String(open));
		panel.hidden = !open;
		panel.classList.toggle("open", open);
		document.body.style.overflow = open ? "hidden" : "";
		for (const element of background) element.inert = open;
	};
	button.addEventListener("click", () => set(button.getAttribute("aria-expanded") !== "true"));
	panel.addEventListener("click", (event) => {
		if (event.target.closest("a")) set(false);
	});
	document.addEventListener("keydown", (event) => {
		if (event.key !== "Escape" || panel.hidden) return;
		set(false);
		button.focus();
	});
	matchMedia("(min-width: 40rem)").addEventListener("change", () => set(false));
}

function reveals() {
	const seen = new IntersectionObserver(
		(entries) => {
			for (const entry of entries) {
				if (!entry.isIntersecting) continue;
				entry.target.classList.add("seen");
				seen.unobserve(entry.target);
			}
		},
		{ rootMargin: "0px 0px -10% 0px" },
	);
	for (const element of document.querySelectorAll(".reveal")) seen.observe(element);
}

function tagline() {
	if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
	const lit = new IntersectionObserver(
		(entries) => {
			let delay = 0;
			for (const entry of entries) {
				if (!entry.isIntersecting) continue;
				entry.target.style.transitionDelay = `${delay}ms`;
				delay += WORD_MS;
				entry.target.classList.add("lit");
				lit.unobserve(entry.target);
			}
		},
		{ rootMargin: `0px 0px -${Math.round(innerHeight * 0.3)}px 0px` },
	);
	for (const block of document.querySelectorAll(".tagline [data-words]")) {
		const words = block.textContent.trim().split(/\s+/);
		block.textContent = "";
		words.forEach((word, index) => {
			const span = document.createElement("span");
			span.className = "word";
			span.textContent = word;
			block.append(span, index < words.length - 1 ? " " : "");
			lit.observe(span);
		});
	}
}

function copies() {
	for (const button of document.querySelectorAll("[data-copy]")) {
		const code = button.closest(".code").querySelector("pre");
		const note = document.createElement("span");
		note.className = "copy-note caption-5";
		note.setAttribute("role", "status");
		button.after(note);
		let timeout;
		button.hidden = false;
		button.addEventListener("click", async () => {
			try {
				await navigator.clipboard.writeText(code.textContent.trim());
				button.setAttribute("data-done", "");
				note.textContent = "Copied";
			} catch {
				button.removeAttribute("data-done");
				window.getSelection()?.selectAllChildren(code);
				note.textContent = "Copy failed. Copy the selected text manually.";
			}
			clearTimeout(timeout);
			timeout = setTimeout(() => {
				button.removeAttribute("data-done");
				note.textContent = "";
			}, button.hasAttribute("data-done") ? COPIED_MS : COPY_ERROR_MS);
		});
	}
}

function keygen() {
	const root = document.querySelector("[data-keygen]");
	if (!root || !window.crypto?.getRandomValues) return;
	const make = (bytes) => {
		const buf = new Uint8Array(bytes);
		crypto.getRandomValues(buf);
		let bin = "";
		for (const b of buf) bin += String.fromCharCode(b);
		return btoa(bin);
	};
	const fill = () => {
		for (const node of root.querySelectorAll("[data-keygen-out]")) {
			const size = Number(node.getAttribute("data-keygen-out")) || 32;
			node.textContent = make(size);
		}
	};
	fill();
	root.querySelector("[data-keygen-run]")?.addEventListener("click", fill);
	root.hidden = false;
}

function toc() {
	const nav = document.querySelector("nav[data-toc]");
	if (nav) {
		const links = [...nav.querySelectorAll('a[href^="#"]')];
		const targets = new Map();
		for (const link of links) {
			const id = link.getAttribute("href")?.slice(1);
			const heading = id ? document.getElementById(id) : null;
			if (heading) targets.set(heading, link);
		}
		const set = (active) => {
			for (const link of links) {
				if (link === active) link.setAttribute("aria-current", "location");
				else link.removeAttribute("aria-current");
			}
		};
		const initial = location.hash ? links.find((link) => link.getAttribute("href") === location.hash) : links[0];
		if (initial) set(initial);
		for (const link of links) {
			link.addEventListener("click", () => set(link));
		}
		if ("IntersectionObserver" in window && targets.size > 0) {
			const seen = new IntersectionObserver(
				(entries) => {
					for (const entry of entries) {
						if (!entry.isIntersecting) continue;
						const link = targets.get(entry.target);
						if (link) set(link);
					}
				},
				{ rootMargin: "-15% 0px -70% 0px" },
			);
			for (const heading of targets.keys()) seen.observe(heading);
		}
	}
	const mobile = document.querySelector(".toc-mobile");
	if (mobile) {
		mobile.addEventListener("click", (event) => {
			if (event.target.closest("a")) mobile.open = false;
		});
	}
}

document.addEventListener("DOMContentLoaded", () => {
	menu();
	keygen();
	copies();
	toc();
	if ("IntersectionObserver" in window) {
		reveals();
		tagline();
	} else {
		for (const section of document.querySelectorAll(".reveal")) section.classList.add("seen");
	}
});
