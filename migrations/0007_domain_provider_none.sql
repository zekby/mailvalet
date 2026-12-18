-- An own domain has no provider until its person chooses one (`none`, src/domains/names.ts). A domain left on this copy's Cloudflare
-- that never received mail there goes back to that state, its receiving to `unchecked`: the person chooses how its mail comes in. A
-- domain whose mail already comes in through it keeps it, and so does its sending.
UPDATE inbox_domain SET provider = 'none', receiving = 'unchecked', revision = lower(hex(randomblob(12)))
WHERE provider = 'cloudflare' AND receiving <> 'ready';
