# Mailvalet email relay

A small Cloudflare Worker for one of your own domains. Your domain gets its mail through Email Routing on your own Cloudflare
account, at no cost. This Worker posts each mail to your Mailvalet agent inboxes. It keeps nothing.

Each post is signed with your domain's relay secret (HMAC-SHA256 over the time, the envelope and the mail's SHA-256). Mailvalet
checks the signature, the time and the sender's DKIM and DMARC before it writes the mail. What Mailvalet answers is what the
sending server is told: taken, turned away, or try again later.

## Set it up

1. In the Mailvalet panel, open Mailboxes, Domains, then **Setup & DNS** of your domain, and choose **Your Cloudflare** as the
   way its mail comes in. Copy the door address and the relay secret. The secret is shown once. If you lose it, make a new one
   there.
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
