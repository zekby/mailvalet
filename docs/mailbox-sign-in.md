# Connecting a mailbox by signing in at its provider

A copy can connect Microsoft 365, Outlook.com and Gmail mailboxes by a sign-in at the provider instead of an app password. Mailvalet then reaches the mailbox over IMAP and SMTP with a short-lived access token (XOAUTH2). Each provider is off until both of its client values are set as Worker secrets (`wrangler secret put`) or in `.env` for Docker. The panel then shows "Continue with Microsoft" or "Continue with Google" for addresses that provider hosts.

The callback address of each app is `<PUBLIC_URL>/connect/<provider>/callback`, with `<provider>` `microsoft` or `google`. Mailvalet never reads it from a request.

## Microsoft

1. In the Microsoft Entra admin center, open App registrations, then New registration.
2. Supported account types: "Accounts in any organizational directory and personal Microsoft accounts" for anyone, or "this organizational directory only" for one organization.
3. Redirect URI: platform Web, `<PUBLIC_URL>/connect/microsoft/callback`.
4. API permissions: add Office 365 Exchange Online delegated `IMAP.AccessAsUser.All` and `SMTP.Send`, and Microsoft Graph `offline_access`.
5. Certificates and secrets: make a client secret. Note its end date and make a new one before then.
6. Set `MICROSOFT_MAIL_CLIENT_ID` (the Application (client) ID) and `MICROSOFT_MAIL_CLIENT_SECRET` (the secret's value).
7. Single organization only: set `MICROSOFT_MAIL_TENANT` to the Directory (tenant) ID. Unset, the app uses `common`.

A work account needs IMAP and SMTP AUTH on for the mailbox: an organization that turned them off cannot be connected this way. Work accounts outside your organization may need their admin's consent unless the app's publisher is verified.

### Sender rules on Microsoft mailboxes

A sender rule (`from`) shows a mail only when the mailbox's own server says it checked the sender: a DMARC pass in an Authentication-Results header under an authserv-id that server strips from incoming mail (RFC 8601 section 5). Anyone can write that header into a mail they send. Exchange Online writes its results under no authserv-id, or under names of its receiving hosts (`*.protection.outlook.com`, `*.prod.outlook.com`) that differ by organization, and promises to strip none of them. Mailvalet trusts none of them, so an agent with a sender rule sees no mail of a Microsoft 365 or Outlook.com mailbox.

- Give such an agent a folder rule instead. An Outlook inbox rule can move mail of those senders to its own folder.
- `TRUSTED_AUTHSERV_IDS` (`outlook.office365.com=<id>`) is only for a copy that serves one organization whose admin confirms Exchange removes incoming headers under that exact id. On a copy for many organizations, one id for every Microsoft mailbox lets a sender of another organization forge a pass.

## Google

The scope `https://mail.google.com/` is restricted. An app open to everyone needs Google's verification and a yearly security assessment; the hosted service leaves Google off. A copy for yourself or your own organization does not.

1. In the Google Cloud console, make a project and turn on the Gmail API.
2. OAuth consent screen: user type "Internal" for a Workspace organization, or "External" for personal Gmail. An External app in "Testing" ends its refresh tokens after 7 days: publish it to keep mailboxes connected. Unverified, it shows a warning screen and takes a limited number of users.
3. Data access: add the scope `https://mail.google.com/`.
4. Clients: make an OAuth client of type Web application, with the redirect URI `<PUBLIC_URL>/connect/google/callback`.
5. Set `GOOGLE_MAIL_CLIENT_ID` and `GOOGLE_MAIL_CLIENT_SECRET`. Keep them apart from `GOOGLE_CLIENT_ID`, the client for signing in to Mailvalet.

## What is kept

One sealed bundle per mailbox: the refresh token, the access token and its end (`src/mailboxes/oauth/tokens.ts`). A refresh replaces it, only over the bundle it started from. Reconnect on a mailbox keeps its id and grants, also when it used an app password or another server before. Removing a Gmail mailbox, or the account, takes its grant back at Google unless another mailbox holds the same account. A connect that fails keeps nothing and takes nothing back.
