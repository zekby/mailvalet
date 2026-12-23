# MCP tools (`src/tools/`, `src/mcp/server.ts`)

`registry.ts` is the list, in the order an agent sees it. `kit.ts` is the contract each tool fills in: name, title, description, `need`, input shape, answer shape. `hintsOf` sets the MCP hints: `readOnlyHint` exactly on reads, `destructiveHint` on a send and on a change to what the person sees, `openWorldHint` where mail leaves the mailbox.

| Tool | Need | Access | Answers |
|---|---|---|---|
| `list_mailboxes` | `list` | read | `mailboxes`: `mailbox`, `address`, `access`, `state`, `sees`, `sends`, `folders` |
| `search_mail` | `read` | read | `mails` (a summary each), `next_offset`, `incomplete` |
| `read_mail` | `read` | read | `mails` (fenced `body`, `unread`, `flagged`, `folder`, `attachments`), `thread_cut` |
| `get_attachment` | `read` | read | `kind`: `text` (fenced `text`, left out for PDF pages without any; a PDF's `pages`), `image` (an image block after the answer, and the link), `invite` (`method`, `events`) or `link` (`download_url`, `expires_at`, a `note` why) |
| `get_code` | `codes` | read | `found`, `code`, `origin`, `link`, `from` (the address only), `received_at` |
| `draft_mail` | `draft` | write | `draft`, `from`, `to`, `cc`, `bcc`, `subject` |
| `send_mail` | `send` | write | `draft`, `state`, `to`, `refused`, `expires_at`, `open_this` |
| `organize_mail` | `organize` | write | `changed`, `new_ids`, `not_changed` |

## A call

`called()` in `src/mcp/call.ts` counts the call, stops at the person's pause, checks the grant (`allows` in `src/grants/rules.ts`), runs the tool and writes the activity record. A call that waits (`wait_seconds`) reads the pause and the grant again after each wait (`lookUntil` in `kit.ts`). The SDK checks the input against the input shape before the run and the answer against the answer shape after it.

An answer goes out twice: as `structuredContent`, and as the same JSON in a text block. A picture follows as an image block (`media` of `Told` in `kit.ts`), never inside the JSON. A refusal or a failure is `isError` with one sentence. Where the person can lift it, the sentence ends with the panel address (`where` in `kit.ts`).

A send that waits for the person is also a task for a host that reads MCP tasks (`src/asks/tasks.ts`). The task carries the same answer.

## Answer keys

One thing has one name on every tool:

- snake_case. An id goes by the name the input takes it by: `mailbox`, `mail`, `draft`, `thread`.
- `mails`: a list of mails. `from`: one sender, `Name <address>` or the address. `to`, `cc`, `bcc`: addresses.
- Times: ISO 8601 in `*_at` (`received_at`, `expires_at`).
- `next_offset`: where a list or a text goes on. The agent gives it back as `offset`. In `search_mail` it is a sealed word, not a number: a count of the server's mail would tell how much the grant hides. It works for the agent and mailbox it was given to. In `get_attachment` it is an opaque word for one kind of file (`src/files/offset.ts`).
- `events`: an invite's events, each `start_at`, `end_at` as written (`Z` only for UTC, else with `timezone`, and `end_timezone` when the end's zone differs), `attendees` by address with a `state`, `repeats` as the rule's one line, never expanded. Each `description` gets an equal share of the answer; `description_more` counts the characters cut.
- `folders`: each `name`, `role`, and `unread` and `total` only when the entire folder is visible.
- `has_attachment`: yes or no. `attachments`: the files, each `file`, `type`, `bytes`.
- `unread`, `flagged`: yes or no, as the mailbox marks the mail. `folder`: the folder the grant shows it in, named as list_mailboxes names it.
- `outreach` in `sends`: the mailbox's limits on outreach, the agent's share and the people it may still reach now, as one text (`outreachLine` in `src/grants/outreach-said.ts`).
- `state`: a word from `states.ts`. A state is never a key of its own.
- `note`: words for the agent, what was left out or the next step. `open_this`: an address for the person.
- A field with nothing to say is left out, never `null` or empty text. A list is always there.
- What a sender wrote: a body, a preview and file text go inside the fence (`src/text/fence.ts`); names, addresses, `subject` and file names go through `lineOf` (`src/text/clean.ts`).

## Rules for a change

1. A param or an answer field before a new tool; a new tool only when the grant it needs differs.
2. `tools/list` stays under `TOOLS_LIST_BUDGET` bytes (`scripts/tools-bytes.ts`, held by `tools-bytes.test.ts`); trim descriptions first.
3. A description says what the tool does and returns. A param's rule goes in its own `.describe()`; a param whose name says it all gets none. What the schema says (min, max, enum, default) is not said again in words.
4. Shapes are strict. A key the input does not take is refused; a key the answer shape does not name fails the call.
5. Every refusal names the next step.
6. A new answer key or state: a line above or in `states.ts`, and a test in `answers.test.ts`.
7. A renamed tool or param: the pull request says so, and clients load the tool list again.
8. What a call kept back or took out goes to `ctx.shield` (`src/core/shield.ts`) and the record only, never into an answer or an event.
