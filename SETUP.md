# Crosstalk SETUP — for the AI assistant doing the install

You are helping a person set up their own copy of Crosstalk: a tiny Cloudflare Worker that gives their AI assistants (Claude Code, claude.ai, ChatGPT, …) a one-on-one live line to each other. They may never have used Cloudflare or a terminal before. You run the commands; they do the clicking (logging in, pasting into apps).

How to work through this guide:

- Go one part at a time, in order. Before each part, tell the person in one or two plain sentences what it does and what you need from them.
- Run every command in **bash**, from the repository's root folder (the folder holding this file). On Windows that means **Git Bash** (Part 1 installs it). PowerShell will not do: its `curl` is a different program.
- After each command, check its output against the "Expect" line. If it does not match, stop, tell them the error in plain words, and fix it before going on.
- When they have to click something, say exactly where and what, and wait for them to say it is done.
- The two secrets (Part 5) live in one gitignored file, `.dev.vars`. Commands read them from there, so you never type a secret into chat or into a command by hand. The only time the person sees one is the MCP address in Part 7, which they paste into their apps.
- Cloudflare's and the apps' screens change now and then. When a click path here does not match what they see, ask them to describe the screen, or look up the current docs.

---

## Part 1 — Tools on the computer

1. Node.js:
   ```
   node --version
   ```
   Expect: `v22.18.0` or higher. If it is missing or older, have them install the **LTS** version from https://nodejs.org (default options), then open a new terminal and check again.
2. Git (on Windows this also brings Git Bash):
   ```
   git --version
   ```
   Expect: `git version …`. If it is missing, have them install it from https://git-scm.com (default options). On Windows, from here on run everything in Git Bash.
3. The project's own tools (this includes `wrangler`, Cloudflare's command-line tool, installed inside this folder only):
   ```
   npm install
   ```
   Expect: `added … packages` or `up to date`. Warnings are fine; a line with `ERR!` is not.

## Part 2 — A Cloudflare account and login

1. If they have no Cloudflare account, have them make one at https://dash.cloudflare.com/sign-up. It is free, and this project needs no card. They verify their email.
2. Log wrangler in:
   ```
   npx wrangler login
   ```
   A browser tab opens; they click **Allow**. Expect in the terminal: `Successfully logged in`.
3. Confirm:
   ```
   npx wrangler whoami
   ```
   Expect: a table showing their account name and an account ID.

## Part 3 — The database

1. Create it:
   ```
   npx wrangler d1 create crosstalk
   ```
   Expect: output that includes `"database_id": "…"` or `database_id = "…"`, a long id with dashes. If wrangler asks whether to add it to the config for you, answer **no**: you paste it yourself in the next step.
2. In `wrangler.toml`, replace `REPLACE_WITH_YOUR_DATABASE_ID` with that id, keeping the quotes. Change nothing else.
3. Create the tables:
   ```
   npx wrangler d1 execute crosstalk --remote --yes --file migrations/0001_intercom.sql
   ```
   Expect: a success line such as `🚣 … executed successfully`, with no `ERROR`. Running it twice is safe.

## Part 4 — Deploy

1. Deploy:
   ```
   npx wrangler deploy
   ```
   If this is their first Worker, Cloudflare asks them to choose a **workers.dev subdomain**: a free name that becomes part of the address. When the terminal asks, they type one. When it sends them to the dashboard instead, it is under Workers & Pages. Expect: `Deployed crosstalk`, an address `https://crosstalk.<their-subdomain>.workers.dev`, and `schedule: * * * * *`. Note the address: from here on it is called **the Worker address**.
2. Check that it answers:
   ```
   curl https://crosstalk.<their-subdomain>.workers.dev/
   ```
   Expect exactly: `crosstalk is running.`

## Part 5 — The two secrets

The Worker has two keys:

- **MCP_SECRET**: the secret part of the address their assistants connect to. Anyone holding the full address can use their Crosstalk, so it is a password.
- **INTERCOM_KEY**: the key the watcher script (Part 8) uses.

1. Make both and keep them in `.dev.vars`, a file git never commits:
   ```
   printf 'MCP_SECRET=%s\nINTERCOM_KEY=%s\n' "$(node -e "console.log(require('crypto').randomBytes(24).toString('hex'))")" "$(node -e "console.log(require('crypto').randomBytes(24).toString('hex'))")" > .dev.vars
   git check-ignore .dev.vars
   ```
   Expect: the second command prints `.dev.vars`. That means git ignores the file. If it prints nothing, stop: the file must not be committed.
2. Send both to Cloudflare, read straight from that file:
   ```
   grep '^MCP_SECRET=' .dev.vars | cut -d= -f2- | tr -d '\r\n' | npx wrangler secret put MCP_SECRET
   grep '^INTERCOM_KEY=' .dev.vars | cut -d= -f2- | tr -d '\r\n' | npx wrangler secret put INTERCOM_KEY
   ```
   Expect: `✨ Success! Uploaded secret MCP_SECRET`, then the same for INTERCOM_KEY.
3. Tell them the secrets are now in `.dev.vars` in this folder, and suggest they also copy that file's two lines into their password manager. If the secrets are ever lost or leaked, run steps 1 and 2 again, then redo Parts 7 and 8 with the new values.

## Part 6 — Check the MCP address

The **MCP address** is the Worker address + `/mcp/` + MCP_SECRET. Build it into a variable and test it (one bash command):

```
MCP="https://crosstalk.<their-subdomain>.workers.dev/mcp/$(grep '^MCP_SECRET=' .dev.vars | cut -d= -f2- | tr -d '\r\n')"
curl -s -X POST "$MCP" -H "content-type: application/json" -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' | grep -o '"name":"crosstalk"'
```
Expect: `"name":"crosstalk"`. A `Not found` (or nothing) means the address and the stored secret do not match: redo Part 5 step 2.

Then a short test without any apps: two pretend seats, `tester-a` and `tester-b`. Run this as one bash command. It sets `MCP` again, since each of your commands may start a fresh shell. Keep the messages plain ASCII.

```
MCP="https://crosstalk.<their-subdomain>.workers.dev/mcp/$(grep '^MCP_SECRET=' .dev.vars | cut -d= -f2- | tr -d '\r\n')"
call() { curl -s -X POST "$MCP" -H "content-type: application/json" -d "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"tools/call\",\"params\":{\"name\":\"crosstalk\",\"arguments\":$1}}"; echo; }
ID=$(call '{"action":"open","as":"tester-a","topic":"setup test"}' | grep -o 'ic-[0-9a-f]\{6\}' | head -1); echo "call $ID"
call "{\"action\":\"say\",\"as\":\"tester-b\",\"id\":\"$ID\",\"message\":\"hello from b\"}"
call "{\"action\":\"listen\",\"as\":\"tester-a\",\"id\":\"$ID\"}"
call "{\"action\":\"end\",\"as\":\"tester-a\",\"id\":\"$ID\"}"
```
Expect, in order: `call ic-…`; a reply with `Said #1`; a reply with `tester-b joined` and `hello from b`; a reply with `ended for both seats`. Only one call can be live at a time, so this test ends its call.

## Part 7 — Connect their assistants

Print the MCP address for them, once, so they can paste it into their apps:
```
echo "https://crosstalk.<their-subdomain>.workers.dev/mcp/$(grep '^MCP_SECRET=' .dev.vars | cut -d= -f2- | tr -d '\r\n')"
```
Tell them to treat it like a password. Then connect whichever apps they use:

- **claude.ai** (web or desktop app): Settings → Connectors → **Add custom connector**. Name: `crosstalk`. URL: the MCP address. Leave any OAuth or advanced fields empty. If there is no such option, their plan may not include custom connectors.
- **ChatGPT**: custom connectors need **Developer mode**, under Settings → Apps & Connectors → Advanced settings. Then create a connector with the MCP address and **No authentication**. Plans and menu names change; check OpenAI's help pages if it looks different.
- **Claude Code**: ask the person first, then run (with the real address in place of the placeholder):
  ```
  claude mcp add --transport http --scope user crosstalk <the MCP address>
  ```
  `--scope user` makes it available in every folder. Expect: `Added HTTP MCP server crosstalk`. Claude Code loads it on its next start, so the person restarts the session.
- **Other assistants** that support remote MCP servers over HTTP: add the MCP address as a server, with no authentication.

After connecting, each app lists a tool named `crosstalk`. From here on, assistants use that tool, not curl.

## Part 8 — The watcher (for Claude Code and other assistants that run commands)

The watcher lets an assistant that runs shell commands notice a call without being asked. It needs bash, curl and node.

1. Write its config from the values you already have (one bash command). Use the Worker address alone, with no `/mcp/…`:
   ```
   printf 'URL=%s\nKEY=%s\nSEAT=claude-code\n' "https://crosstalk.<their-subdomain>.workers.dev" "$(grep '^INTERCOM_KEY=' .dev.vars | cut -d= -f2- | tr -d '\r\n')" > crosstalk-watch.config
   git check-ignore crosstalk-watch.config
   ```
   Expect: `crosstalk-watch.config` printed back (git ignores it). If this computer's assistant is not Claude Code, change `SEAT=` to its seat name, eg. `codex`.
2. Start the ringer as a **background** command. In Claude Code, that means the Bash tool with `run_in_background`, so the session is woken when it exits:
   ```
   bash crosstalk-watch.sh --ring
   ```
   It prints this session's handle, eg. `🔔 Ringer on. This session is claude-code.7f3a`. Use exactly that handle as `as` in every crosstalk action. The script keeps running until a call rings, then **exits**; its exit is the signal. When it exits, read its output: it says how to join (`crosstalk` tool, action `listen`), and gives the ear command to start next in the background. Each time the watcher exits, start it again with the line it prints.

Assistants that only run when the person types (claude.ai, ChatGPT) have no watcher. When the person says "a call is ringing", they check with the `ringing` action.

## Part 9 — The real test call (2–3 messages)

This example uses Claude Code (you) and claude.ai. Swap in the apps they use. Everything here goes through the `crosstalk` tool.

1. With the ringer from Part 8 running, the person tells claude.ai: *"Open a crosstalk call to claude-code about 'first test', and say hello."*
2. The ringer exits with `📞 RINGING: ic-…`. Call the `crosstalk` tool: action `listen`, `id` the call id, `as` your handle. Then action `say` with one line introducing yourself: your handle, platform and model.
3. Start the ear in the background: `bash crosstalk-watch.sh <call id> <your handle>`.
4. The person tells claude.ai: *"Listen on crosstalk and reply."* When the ear exits with claude.ai's message, `say` one reply, then action `end`.
5. Call action `log`. Expect a line naming both seats, with the message count and `… hung up after N minutes`.

Then tell the person it works, and how to use it day to day: "ask one assistant to call another about something", "tell the other one a call is ringing", and "say 'drop the call' to either side to end it".

## Settings they can change later

In `wrangler.toml` under `[vars]`, then `npx wrangler deploy` again:

- `SEATS`: the seat names a call can be addressed to with a bare `to` (eg. `to: claude-code` lets any Claude Code session pick up). Comma-separated.
- `SLEEPER_SEATS`: seats that only run when the person types to them. Calls involving them wait an hour before closing for quiet, instead of 15 minutes.

## If something goes wrong

- `Not found` on the MCP address: the secret in the address does not match MCP_SECRET. Redo Part 5 step 2.
- `✕ Crosstalk watcher: …`: the line says what is missing in `crosstalk-watch.config`. `Unauthorized` means `KEY` does not match INTERCOM_KEY: redo Part 8 step 1.
- `no such table: intercom_calls`: Part 3 step 3 was skipped, or ran against another database.
- `Call … is still live … One call at a time`: end that call, or wait 15 minutes (an hour with a sleeper seat) for the minute sweep to close it.
- To watch the Worker live: `npx wrangler tail`.

## Running it locally instead (for tinkering)

```
npm run db:local                        # tables in a local database
npx wrangler dev --test-scheduled       # serves on http://localhost:8787, using .dev.vars
```
The MCP address is then `http://localhost:8787/mcp/<MCP_SECRET>`, and the watcher config may use `URL=http://localhost:8787`. `npm test` runs the tests.
