// The security headers of every answer this copy gives. public/_headers gives the same ones to the files Workers serve unasked.
import { secureHeaders } from "hono/secure-headers";

export const secured = secureHeaders({
	// No `form-action`: the consent form's answer is a redirect to the agent's own address, which that directive would stop.
	contentSecurityPolicy: {
		defaultSrc: ["'self'"],
		styleSrc: ["'self'", "'unsafe-inline'"],
		imgSrc: ["'self'", "data:"],
		frameAncestors: ["'none'"],
		baseUri: ["'none'"],
		objectSrc: ["'none'"],
	},
	referrerPolicy: "no-referrer",
});
