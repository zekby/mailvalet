// /security section on what Mailvalet does not protect against.
import { LEVEL_TEXT } from "./ui/site.ts";

export function NotCoveredSection() {
	return (
		<>
			<h2 id="not">What it does not protect against</h2>
			<p>
				<strong>A model that gets talked into something.</strong> The fence and the cleaning help, but no one can promise a model will never follow a well
				written mail. Text hidden by color, like white on white, is not caught, nor are words in a picture. Whatever the agent's level and rules allow, a fooled agent can do. Do not give the
				{LEVEL_TEXT.full.label} level on a mailbox that hears from strangers.
			</p>
			<p>
				<strong>The people who run the service.</strong> To call your mail server, Mailvalet must open your app password. Whoever holds the service's secrets and
				database could do the same and read your mail. Use an app password you can revoke at your mail server, or run your own copy.
			</p>
			<p>
				<strong>Your app password at the mail server.</strong> The limits live in Mailvalet, not at your server. The password itself can open the whole mailbox.
				Keep it only here, and revoke it when you stop.
			</p>
			<p>
				<strong>The AI company behind your agent.</strong> Mail an agent reads is sent to the model that runs it, under that company's terms. Mailvalet cannot
				see or limit what happens there.
			</p>
			<p>
				<strong>Unusual sign-in mail.</strong> Hiding codes and password resets works by reading words in the subject and first lines. An unusual one can pass as
				ordinary mail.
			</p>
			<p>
				<strong>A leaked key or link.</strong> A key agent's key works until you remove that agent. A file link works for anyone holding it until it ends.
			</p>
			<p>
				<strong>Your own inbox and accounts.</strong> Signing in is a code sent to your email address, or your Google or GitHub account. Anyone who can read that inbox, or get into that account, can sign in as you.
			</p>
			<p>
				<strong>Sender checks.</strong> Sender rules trust a known receiver that strips untrusted results claiming its name. Without one, as with Microsoft 365,
				Mailvalet checks DKIM and DMARC itself, for mail up to 1 MiB and a few mails a call; the rest stays hidden. It checks with the keys published now, so an
				old mail whose key was replaced no longer passes, and a signed mail sent again unchanged still does.
			</p>
		</>
	);
}
