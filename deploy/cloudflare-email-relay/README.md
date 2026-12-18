# Mailvalet email relay

A small Cloudflare Worker for one of your own domains. Your domain gets its mail through Email Routing on your own Cloudflare
account, at no cost. This Worker posts each mail to your Mailvalet agent inboxes. It keeps nothing.

Each post is signed with your domain's relay secret (HMAC-SHA256 over the time, the envelope and the mail's SHA-256). Mailvalet
checks the signature, the time and the sender's DKIM and DMARC before it writes the mail. What Mailvalet answers is what the
sending server is told: taken, turned away, or try again later.

## Set it up in one go

For a domain itself (not a subdomain) whose DNS is on Cloudflare:

1. In the Mailvalet panel, open Domains, then your domain. Under **Bring its mail in**, choose **Your Cloudflare**.
2. Choose **Make a one-time token**. Cloudflare opens with the permissions filled in: Zone Read, DNS Edit, Zone Settings
   Edit, Email Routing Rules Edit and Workers Scripts Edit. Pick your domain under Zone Resources, create the token, and
   paste it in the panel.
3. Choose **Set up with Cloudflare**. Mailvalet checks everything first, then deploys this Worker as
   `mailvalet-relay-<your-domain>` with its own secret and no workers.dev address, turns on Email Routing, sends the
   catch-all to the Worker, and adds the TXT record. It stops when another mail server's MX is set, and asks before it
   replaces a catch-all already in use.
4. Delete the token with the link the panel shows. Mailvalet sent it only to `https://api.cloudflare.com` and kept it nowhere.

Running it again with a new token changes only what Mailvalet set. The steps below do the same by hand.

## Set it up by hand

1. In the Mailvalet panel, open Domains, then your domain. Under **Bring its mail in**, choose **Your Cloudflare**, open
   **Set it up by hand instead** and make the door and its secret. Copy the door address and the relay secret. The secret is
   shown once. If you lose it, make a new one there.
2. Deploy this Worker on the Cloudflare account that has your domain:

   [![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/zekby/mailvalet/tree/main/deploy/cloudflare-email-relay)

   Type the door address as `MAILVALET_INBOUND` and the secret as `RELAY_SECRET`. Or put the door address in `wrangler.jsonc`
   as `MAILVALET_INBOUND`, then from this folder:

   ```sh
   bunx wrangler deploy
   bunx wrangler secret put RELAY_SECRET
   ```

3. In the Cloudflare dashboard, open your domain, then **Email** and **Email Routing**. Turn it on, so Cloudflare adds its MX
   records. Under **Routing rules**, set the catch-all address to **Send to a Worker** and pick `mailvalet-email-relay`.
4. Back in the Mailvalet panel, choose **Verify DNS**. When receiving shows ready, make an inbox on it.

## Change the secret

Make a new secret in the Mailvalet panel, then run `bunx wrangler secret put RELAY_SECRET` again. Mail signed with the old
secret is told to try again later until the new one is in place.
