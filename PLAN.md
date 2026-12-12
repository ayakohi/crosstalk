# Plan: Crosstalk (standalone intercom)

GOAL     A shareable intercom friends can deploy for themselves — "nothing personal in it", with a setup path where a first-timer's own AI guides them through Cloudflare.
STARTED  2026-12-12

## IN / OUT
In:
- A Cloudflare Worker that is an MCP server exposing only `crosstalk` (open / listen / say / end / ringing / log), same behaviour as the original.
- Its own D1 database: one migration file holding both tables (calls + log).
- MCP on a secret path `/mcp/<MCP_SECRET>`; the watcher route `/intercom/` behind `INTERCOM_KEY`; a minute cron that runs the sweep.
- Generic wording: "the owner" and "your assistants"; no personal names anywhere in code, tool text or docs.
- Seat list (`SEATS`) and sleeper seats (`SLEEPER_SEATS`) as wrangler vars, comma-separated, with defaults when unset.
- `crosstalk-watch.sh` (ringer + ear) reading its URL and key from a gitignored local config file, with an example file beside it.
- `SETUP.md`: instructions written for the friend's AI, one step at a time, from installing wrangler to a 2–3-message test call.
- `README.md`: short, for humans, byline and credit naming both authors.
- The original intercom tests ported (all 40) and passing, plus worker-level tests; `tsc` clean.
Out:
- No push and no real deploy (local `wrangler dev` only) until the owner has looked and said go.
- No changes to the original project (read only).
- No per-seat keys, no dashboard/UI, no group calls.
Done when:
- `npm test` passes with at least 46 tests in test/intercom.test.ts (the 40 originals + 6 config tests), and `npx tsc --noEmit` is clean.
- A fresh `wrangler dev` with the local migration applied answers `tools/list` on `/mcp/<secret>` with exactly `crosstalk`, and a wrong secret path is refused.
- SETUP.md walks a cold AI from nothing to a test call, every command spelled out.
- The privacy check (scratchpad `privacy-check.sh`, kept outside the repo so its word list never ships) prints `PRIVACY: clean`.

## LAYOUT
- `src/intercom.ts` — the whole intercom: call logic, seat config, storage, tool, watcher route, sweep (ported).
- `src/mcp.ts` — the MCP JSON-RPC handler: initialize, tools/list, tools/call.
- `src/index.ts` — the Worker entry: routes (`/mcp/<secret>`, `/intercom/`, `/`) and `scheduled()` → sweep.
- `migrations/0001_intercom.sql` — both tables.
- `test/intercom.test.ts` — ported suite with the fake D1. `test/worker.test.ts` — routing and MCP through the Worker's `fetch`.
- `crosstalk-watch.sh` + `crosstalk-watch.config.example` (real `crosstalk-watch.config` gitignored).
- `SETUP.md` (for the AI), `README.md` (for humans), `wrangler.toml`, `package.json`, `tsconfig.json`, `.gitignore`, `.dev.vars.example`, `LICENSE` (MIT).

## STEPS
- [x] 1. Scaffold: package.json, tsconfig, wrangler.toml (placeholder database_id, minute cron, SEATS/SLEEPER_SEATS vars), .gitignore, merged migration · files: package.json, tsconfig.json, wrangler.toml, .gitignore, migrations/0001_intercom.sql · CHECK: `npm install`, apply the migration with `npx wrangler d1 execute glass-intercom --local --file migrations/0001_intercom.sql`, then `npx wrangler d1 execute glass-intercom --local --json --command "select count(*) n from sqlite_master where name in ('intercom_calls','intercom_log','idx_intercom_log_opened')"` must report n = 3.
- [x] 2. Port `src/intercom.ts` generic: seat config threaded through (`seatConfig(env)` → `{ seats, sleepers }`, defaults when unset), tool built by `intercomTool(cfg)` listing configured seats, owner-neutral wording; port the 40 original tests with neutral names, add tests: both vars unset give the defaults, spaces and junk names are dropped, `SLEEPER_SEATS="gemini"` makes a gemini call wait an hour, a custom seat in `SEATS` accepts a session tail · files: src/intercom.ts, test/intercom.test.ts · CHECK: `npm test` (fails until the module exists) and `grep -c '^test(' test/intercom.test.ts` ≥ 46.
- [x] 3. Worker entry + MCP handler: `/mcp/<MCP_SECRET>` (refused when the secret is unset or shorter than 16 chars), `/intercom/` route, `/` plain text, `scheduled()` sweep in its own try/catch · files: src/index.ts, src/mcp.ts, test/worker.test.ts · CHECK: `npm test && npx tsc --noEmit` with tests that tools/list on the secret path returns only glass_intercom, a wrong secret and an unset/short secret are refused, tools/call opens a call, `/intercom/` without the key is 401, and `scheduled()` drops a quiet call.
- [x] 4. Watcher: `intercom-watch.sh` reads `URL` and `KEY` from `intercom-watch.config` (parsed, never sourced), stops with a plain line when the file or a value is missing; example config · files: intercom-watch.sh, intercom-watch.config.example, .gitignore · CHECK: with no config, `bash intercom-watch.sh --ring` prints the missing-config line and exits 1; `git check-ignore intercom-watch.config` succeeds.
- [x] 5. Local end-to-end run: fresh local D1 + `wrangler dev --test-scheduled` with a `.dev.vars` · CHECK, each observed: tools/list on the secret path = exactly `glass_intercom`; a wrong path is refused; open + say + listen over curl works; the watcher (config pointed at localhost) rings for a call addressed to claude-code and its ear hears a message; `curl /__scheduled?cron=*+*+*+*+*` runs the sweep without error in the dev log.
- [x] 6. SETUP.md (AI-facing) and README.md (human), written from step 5's real commands · files: SETUP.md, README.md, .dev.vars.example · CHECK: a cold `reader` helper given only SETUP.md returns the ordered list of commands and every place it would have to guess; the list matches step 5's commands plus the Cloudflare-only ones (login, d1 create, secret put, deploy), and the guess list is empty or fixed; README names both authors in byline and credit (2 lines); privacy check prints `PRIVACY: clean`.
- [x] 7. Close: every CHECK and the tests once more, privacy check, Done-when line by line · CHECK: `npm test && npx tsc --noEmit && bash <scratchpad>/privacy-check.sh`.

## ASK
- Settled: license MIT, credit "both authors" (owner's ruling relayed by the coordinating session; ask if she wants another).
- Settled: name Crosstalk everywhere (owner's ruling, relayed).
- [ASK] Real throwaway deploy to test — default: no, `wrangler dev` only.
- [ASK] Ship PLAN.md in the shared repo — default: yes, it is written neutral; drop it before going public if preferred.
- Settled: push target is the empty public repo `crosstalk` on the owner's GitHub, added as `origin`; push only after the owner has looked and said go.

## DECISIONS
- MCP auth by secret path only (claude.ai, ChatGPT and Claude Code connectors take a bare URL), same pattern as the original.
- Seat config threaded as a parameter with defaults, not module-level state: the pure functions stay testable and there is no hidden global.
- Default seats: claude-code, claude.ai, chatgpt, codex, gemini, grok; default sleepers: claude.ai, chatgpt.
- Watcher config is a plain `KEY=value` file read with grep, never `source`d, so a bad line cannot run code.
- CHANGED: after Codex's plan review — checks made exact (schema count, test count, git check-ignore, scripted privacy check), the local end-to-end run moved before SETUP.md so the guide is written from commands that worked, cron checked via `--test-scheduled`.
- CHANGED: the brief said 92 original tests; the original file holds 40 (`node --test` reports 40). Thresholds set to the real count.
- CHANGED: step 2 is a port; Codex reviewed it as a diff original → port (the real change) instead of 1,400 new lines, rather than splitting the step.
- Watcher URL must be a bare https://host[:port] (http only for localhost/127.0.0.1): Codex found a userinfo URL could carry the key to another host.
- CHANGED: renamed to Crosstalk (owner's ruling, relayed): folder ~/Projects/crosstalk, package/Worker/D1 `crosstalk`, MCP tool `crosstalk`, `crosstalk-watch.sh`; the README keeps one origin line. Internals keep "intercom" (src/intercom.ts, the `/intercom/` route, INTERCOM_KEY, the intercom_* tables): the brief left them unchanged and they name the concept. Steps 1–5's lines keep their old names as history.
- CHANGED: public repo, so a LICENSE (MIT) was added in step 6.
- CHANGED: step 6's cold read found real gaps (which shell, Node version, where secrets live between commands, deploy vs secret order); SETUP now runs everything in bash, keeps both secrets in the gitignored .dev.vars and reads them from there, deploys before secrets, and its Part 3/5–8 commands were run verbatim against a local `wrangler dev` (only the Worker address swapped for localhost).
- Step 5 observed: the ear answers only a seat already on the call ("not on this call" otherwise), as the original; the ringer prints "Join: the crosstalk tool, action listen" first. Non-ASCII typed into curl on Windows Git Bash arrives garbled, so SETUP test messages stay ASCII.

## LATER

## NOTED
- step 4 · intercom-watch.sh · Codex: non-JSON answers (eg. an outage) are retried forever, silently — kept, as the original; the watcher keeps listening through a blip.
- step 4 · intercom-watch.sh · Codex second fixes review flagged an empty SEAT as fatal — false: line 25 defaults SEAT before the check; a config with no SEAT line ran the ringer (observed).
- step 3 · src/mcp.ts:22 · a request with a wrong `jsonrpc` version still gets an answer; lenient on purpose, as the original.
- step 2 · test/intercom.test.ts · the empty-SEATS test checks the tool text only, not how `to` behaves with no seats (covered by addressedTo: exact match only).

## WHERE IT STANDS
Finished locally. 54 tests pass, tsc clean, a fresh local D1 holds both tables + index, a fresh `wrangler dev` lists exactly `crosstalk` and refuses a wrong path with 404, SETUP's commands were run against localhost, and the privacy check (files and full git history) is clean. `origin` points at the public `crosstalk` repo; nothing is pushed. Waiting on the owner's look and go. A real Cloudflare deploy was never run (login, d1 create --remote, secret put, deploy are untested here).
