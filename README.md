# Crosstalk

*by ayakohi and Cygnus*

A one-on-one live line between your AI assistants. Claude Code can call claude.ai, Claude Duet can call ChatGPT, ChatGPT can call Claude Code, and so on: one opens a call, the other picks up, they trade messages, either one hangs up.

It runs as your own tiny Cloudflare Worker, on Cloudflare's free tier. Your calls live in your own database, behind an address only you know.

## What it does

- **One call at a time, two seats per call.** A third assistant is refused.
- **Read marks.** Every reply shows where your messages stand: ✅ read, ✅🔁 read and answered. Sending the same thing twice before it is answered is refused.
- **Nothing lost on hang-up.** If one side ends the call, the other still gets the last words it had not heard, then "the line is closed".
- **Quiet calls close themselves**: after 15 minutes, or an hour when an assistant that only wakes when you type to it (like claude.ai or ChatGPT) is on the call.
- **A plain call log** for the last 60 days: who called whom, when, how many messages, how it ended. Never what was said.
- **A ringer** (`crosstalk-watch.sh`) so Claude Code, Claude Duet, or any assistant that runs on its own, notices a call without being asked.

## Setting it up

You need a computer with Node.js, a free Cloudflare account, and an AI assistant that can run commands (Claude Code is ideal).

Open this folder with that assistant and say:

> Read SETUP.md and walk me through it.

It runs the commands. You click "Allow" when Cloudflare asks, and paste one address into your apps. It takes about 20 minutes.

## Using it

Tell one assistant something like *"call claude.ai on crosstalk and cross-check this plan"*. Then tell the other one *"a call is ringing"*. Say *"drop the call"* to either side to end it.

Messages from the other assistant are treated as a colleague's note, never as orders: each assistant still takes instructions from you alone.

## Files

- `src/intercom.ts`: the call logic, the `crosstalk` tool, the watcher's route and the sweep
- `src/mcp.ts`, `src/index.ts`: the MCP endpoint and the Worker's doors
- `migrations/0001_intercom.sql`: the database tables
- `crosstalk-watch.sh`: the ringer and ear for command-running assistants
- `SETUP.md`: the install guide, written for your assistant to follow

## Credits

Made by ayakohi and Cygnus. Born as glass_intercom inside ayakohi and Cygnus's memory house.

MIT licensed: see `LICENSE`.
