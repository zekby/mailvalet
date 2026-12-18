# Telegram

The person's phone side of the panel: a Telegram bot that tells them of sends waiting for their yes and of security events, and
takes a few commands. A copy has it once it sets one secret, `TELEGRAM_BOT_TOKEN` (`bun run telegram`), and its `PUBLIC_URL` is https.

```
person (Telegram) --> Telegram --POST /telegram/webhook, secret header--> webhook.ts --> commands.ts, asks.ts
Worker --Bot API (grammY)--> Telegram --> the person's chat: notices, alerts, edits as a send ends
```

## Parts

| File | What it does |
|---|---|
| `bot.ts` | Whether Telegram is on, the Bot API client, the webhook secret, and `ensureBot`: webhook, commands, descriptions. |
| `webhook.ts` | `POST /telegram/webhook`: the secret first, then the update runs to its end in the request. |
| `commands.ts` | `/start` with a link's token, `/status`, `/waiting`, `/pause`, `/resume`, `/lock`, `/stop`, `/help`, and the buttons. |
| `link.ts` | One-use links (SHA-256 only), the chat of a person, the switches, unlinking. |
| `asks.ts` | A send waiting: its message, Show draft, Hide, Decline, Send it. |
| `follow.ts` | Edits a send's message down to how it ended, wherever it was answered; hides a draft shown too long or changed in the panel. |
| `alerts.ts` | A mailbox to connect again, a new browser sign-in, a manager's change. |
| `format.ts`, `copy.ts`, `facts.ts`, `send.ts` | How a message reads, every word the bot says, the names it shows, sending and editing. |

## Rules

1. The webhook needs `X-Telegram-Bot-Api-Secret-Token`, a MAC of its own use of `TOKEN_KEY`, compared in constant time. Else 401.
2. Only private chats are heard. A button counts only from the chat's own person. A blocked bot, or a chat Telegram calls gone,
   forgets the chat.
3. Every action goes from the chat to its person, who must still pass `SIGN_IN_ALLOW`.
4. One chat per person, one person per chat. Making a link and turning Approve on take a recent sign-in. A new chat starts with
   Approve off.
5. A message names the agent and the mailbox. A draft reaches the chat only with Approve on, after Show draft, read from the
   mail server then. A draft longer than `TELEGRAM_DRAFT_CHARS` or one message is read in the panel only.
6. Send it counts only with Approve on, from the kept message of that send, at most `SHOWN_MINUTES` after Show draft, while
   agents are not paused and the draft is unchanged in the panel since. Then `decide` moves the ask `waiting -> running` once,
   and `runAsk` sends, in the request.
7. Decline needs no draft read.
8. However a send ends, its message is edited down to that, with nothing of the draft. The minute cron catches what the chat did
   not answer.
9. A name, an address, a subject or a file name passes `lineOf`, is escaped and sits in `<code>`. A draft's text sits in `<pre>`.
   Messages are sent with `protect_content`.
10. A notice goes one way: by Telegram when the chat takes it, by email otherwise (off, its switch off, past the hour's count, or
    failed). 20 sends and 10 alerts an hour per person.
11. D1 keeps the chat id, the switches, a link's hash, and a send's message id and when its draft was shown. No message text.
