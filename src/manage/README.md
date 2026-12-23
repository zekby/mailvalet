# Managers (`src/manage/`)

A manager is an AI app that works on the person's panel over MCP: an orchestrator that sets up agents and their access. It is the control side. The agents of `src/mcp/` and `src/tools/` are the mail side. The two share no key, no endpoint and no tool.

## Why they are apart

Mail is written by strangers and read by a model, so an agent that read mail may have been talked into something. If that agent could also change access, a mail could give itself more. So:

- A manager's key (`mvm_…`, `keys.ts`) opens only `POST /mcp/manage` (`route.ts`). An agent's key or OAuth token is refused there, and a manager's key is refused on `/mcp`.
- No tool here reads, drafts or sends mail. The mail server is asked for folder names and sending addresses only (`mailboxes.ts`).
- A manager is no agent: it is not in `AGENT_ROWS`, so no grant is ever written for it (`knownAgent` in `src/grants/store.ts`).
- What a manager reads that someone else wrote (an app's name, a folder's name) is one clean line (`named` in `kit.ts`). A waiting send is told as ids and times, never its subject, recipients or text.

## What a manager that changes reaches

The owner explicitly enables agent key issuance when creating a manager in a recent browser session. It defaults to off, including for existing managers. With it, `create_agent` and `update_agent` can return agent keys. Together with `set_access` this can expose mail and sign-in codes. Rotate issued keys separately when removing a manager.

## What only the person does, in the browser

No tool here does these, whatever the key:

| Kept in the browser | Why |
|---|---|
| A yes to a waiting send | `ask` means a person read the draft. A manager only declines. |
| Level `full` | It sends without asking. With the line above, no mail leaves on a manager's word. `set_access` takes `none`, `codes`, `read`, `draft`, `ask`, and `update_agent` makes no new key for an agent that holds `full`. |
| Resuming after a pause | The pause is the person's stop. A manager can pause; while paused it only looks and takes away. |
| Making, changing or removing a manager | A key that could make keys would outlive its own removal. `src/panel/routes/managers.ts` needs the browser session, signed in within the last minutes (`recent` in `src/auth/session.ts`). |
| Connecting or removing a mailbox | A mailbox password or provider sign-in never passes through a model. |
| Changing a mailbox's limits on outreach | They hold every agent of the mailbox to what its address can bear (`src/grants/outreach.ts`). `list_connected_mailboxes` tells them. |
| Making, pausing, moving or removing an agent inbox, or who may write to it | It decides which strangers' mail lands in the person's mailbox, and where (`src/gate/`). |
| Adding, checking or removing an inbox domain | It decides which addresses can receive and send on the person's name (`src/domains/`). |
| Setting a domain's provider or carrier, sending its test mail, or asking its setup links | It takes a relay secret, a Resend key or an SMTP password, and moves where the domain's mail comes and goes (`src/domains/setup.ts`, `src/domains/sending.ts`). |
| Sign-in methods, deleting the account | They decide who the person is. |

## Tools

`registry.ts` is the list. `look` tools are all a manager made to only look gets.

| Tool | Kind | Does |
|---|---|---|
| `list_agents` | look | Agents, how each signs in, and whether every agent is paused. |
| `list_connected_mailboxes` | look | Mailboxes; with `mailbox`, its folders and addresses for rules. |
| `list_access` | look | Level, rules and end time of each agent in each mailbox. |
| `list_sends` | look | Sends agents asked for, by state. Never the mail. |
| `list_activity` | look | The record, as counts. |
| `create_agent` | more | A key agent and its key, once, with issuance permission. No access yet. |
| `update_agent` | more | A key agent's name, or a new key with issuance permission. |
| `set_access` | more, or less for `none` | Replaces one agent's access to one mailbox. |
| `remove_agent` | less | The agent, its access, waiting sends and sign-in. |
| `decline_send` | less | A no to a waiting send. |
| `pause_agents` | less | Pauses every agent. |

## A call

`managed()` in `call.ts`: counts the call toward the person's day (`src/guards/quota.ts`), refuses a change by a manager that only looks, refuses a `more` call while the person paused, runs the tool, and writes the activity record under the manager's id. A change keeps the agent it was about and the access it left (`Detail` in `src/mcp/activity.ts`): ids only.

## Rules for a change

1. A new tool sets `kind` by what it does at its widest, and joins `MANAGE_TOOLS`.
2. Nothing in the table of the browser becomes a tool.
3. An answer holds no mail text, subject or address of a sender or recipient.
4. A name someone else chose goes through `named`.
5. Answer keys follow `src/tools/README.md`.
