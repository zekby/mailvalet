-- How an own domain's agent inboxes send (src/gate/carriers/): `carrier` names the way, `carrier_enc` its settings (an SMTP login
-- or a Resend key) sealed with TOKEN_KEY to `carrier:` and the row's id. The receiving provider's own settings stay in `config_enc`
-- (0004). A domain added before this sends as it did: through this copy's Cloudflare sending.
ALTER TABLE inbox_domain ADD COLUMN carrier TEXT NOT NULL DEFAULT 'cloudflare' CHECK (carrier IN ('cloudflare', 'smtp', 'resend'));
ALTER TABLE inbox_domain ADD COLUMN carrier_enc TEXT;

-- The daily check of proven domains takes those checked longest ago first (src/domains/sweep.ts).
CREATE INDEX inbox_domain_checked ON inbox_domain (ownership, checked_at);
