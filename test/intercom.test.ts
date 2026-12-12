// glass_intercom tests — the call logic first, then storage + the tool, the route and the sweep.
// Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  openCall, say, admit, endCall, messagesFor, unheard, markHeard, silenced, isQuiet, cleanSpeaker, addressedTo, quietWindow,
  handleIntercomTool, handleIntercomRoute, sweepIntercom, loadCall, intercomTool, seatConfig, DEFAULT_CONFIG, DEFAULT_SEATS, DEFAULT_SLEEPERS, receipts, joinNews, renderIntercomLog, outcome,
  QUIET_MS, SLEEPER_QUIET_MS, TOMBSTONE_MS, MSG_CHAR_CAP, CALL_CHAR_CAP, LISTEN_MS, SILENCE, LOG_KEEP_MS,
  type IntercomEnv, type IntercomDeps, type Call,
} from "../src/intercom.ts";

const T0 = Date.parse("2026-12-12T10:00:00Z");

const ok = (r: { call: Call } | { error: string }): Call => {
  assert.ok("call" in r, "error" in r ? r.error : "");
  return r.call;
};

// ---------------------------------------------------------------------------
// The call logic
// ---------------------------------------------------------------------------

test("a name is lowercased and trimmed, may carry a session tail; junk is refused", () => {
  assert.equal(cleanSpeaker(" Claude.ai "), "claude.ai");
  assert.equal(cleanSpeaker("claude-code.7f3a"), "claude-code.7f3a");
  assert.equal(cleanSpeaker(""), null);
  assert.equal(cleanSpeaker("has space"), null);
  assert.equal(cleanSpeaker("x".repeat(49)), null);
});

test("addressing: exact handle, or the bare seat a handle belongs to", () => {
  assert.equal(addressedTo(null, "anyone"), true);
  assert.equal(addressedTo("claude-code", "claude-code.7f3a"), true);
  assert.equal(addressedTo("claude-code", "claude-code"), true);
  assert.equal(addressedTo("claude-code.7f3a", "claude-code.7f3a"), true);
  assert.equal(addressedTo("claude-code.7f3a", "claude-code.b2c1"), false);
  assert.equal(addressedTo("claude-code", "codex"), false);
  assert.equal(addressedTo("claude-code.7f3a", "claude-code.7f3a.b2c1"), false);
  assert.equal(addressedTo("claude-code", "claude-code.7f3a.b2c1"), false);
  assert.equal(addressedTo("claude.ai", "claude.ai"), true);
  assert.equal(addressedTo("codex", "codex.1a2b"), true);
  assert.equal(addressedTo("grok", "grok.9c0d"), true);
  assert.equal(addressedTo("my-new-helper", "my-new-helper.1a2b"), false); // not a known seat: exact names only
  assert.equal(addressedTo("my-new-helper", "my-new-helper"), true); // any name works as an exact handle
});

test("two seats per call: the opener and the first that joins; a third is refused", () => {
  let c = openCall("ic-a", "t", "claude-code.7f3a", T0);
  c = ok(admit(c, "claude.ai"));
  assert.deepEqual(c.members, ["claude-code.7f3a", "claude.ai"]);
  assert.deepEqual(c.read, { "claude-code.7f3a": 0, "claude.ai": 0 });
  const third = admit(c, "codex");
  assert.ok("error" in third);
  assert.match(third.error, /between claude-code.7f3a and claude.ai/);
  assert.equal(ok(admit(c, "Claude.AI")), c); // a member is let back in unchanged
});

test("a call addressed to one handle refuses another session of the same seat", () => {
  const c = openCall("ic-a", "t", "claude.ai", T0, "claude-code.7f3a");
  assert.ok("error" in admit(c, "claude-code.b2c1"));
  assert.ok("call" in admit(c, "claude-code.7f3a"));
  const seatWide = openCall("ic-b", "t", "claude.ai", T0, "claude-code");
  assert.ok("call" in admit(seatWide, "claude-code.b2c1"));
  assert.ok("error" in admit(seatWide, "codex"));
});

test("a topic is kept to one line", () => {
  assert.equal(openCall("ic-a", "two\nlines\there", "claude-code", T0).topic, "two lines here");
});

test("say numbers messages in order, counts characters, and joins the sayer", () => {
  let c = openCall("ic-a", "lunch menu", "claude-code", T0);
  c = ok(say(c, "claude-code", "hello", T0 + 1000));
  c = ok(say(c, "claude.ai", "hi back", T0 + 2000));
  assert.deepEqual(c.messages.map((m) => m.n), [1, 2]);
  assert.equal(c.chars, 12);
  assert.deepEqual(c.members, ["claude-code", "claude.ai"]);
  assert.ok("error" in say(c, "chatgpt", "me too", T0 + 3000));
});

test("a message over 8,000 characters, or one past 40,000 in the call, is refused with its reason", () => {
  let c = openCall("ic-a", "t", "claude-code", T0);
  const big = say(c, "claude-code", "x".repeat(MSG_CHAR_CAP + 1), T0);
  assert.ok("error" in big);
  assert.match(big.error, /8,000/);
  for (let i = 0; i < CALL_CHAR_CAP / MSG_CHAR_CAP; i++) c = ok(say(c, "claude-code", String(i) + "x".repeat(MSG_CHAR_CAP - 1), T0));
  const over = say(c, "claude-code", "y", T0);
  assert.ok("error" in over);
  assert.match(over.error, /40,000/);
  assert.ok("error" in say(openCall("ic-b", "t", "claude-code", T0), "claude-code", "   ", T0));
});

test("unheard follows the house's place for each seat, never your own messages", () => {
  let c = openCall("ic-a", "t", "claude-code", T0);
  for (const [who, body] of [["claude-code", "a"], ["claude.ai", "b"], ["claude-code", "c"], ["claude.ai", "d"]]) c = ok(say(c, who, body, T0));
  assert.deepEqual(unheard(c, "claude-code").map((m) => m.body), ["b", "d"]);
  c = markHeard(c, "CLAUDE-CODE", 2);
  assert.deepEqual(unheard(c, "claude-code").map((m) => m.body), ["d"]);
  assert.deepEqual(unheard(c, "claude.ai").map((m) => m.body), ["a", "c"]);
  assert.deepEqual(messagesFor(c, "claude.ai", 1).map((m) => m.body), ["c"]);
  assert.equal(markHeard(c, "claude-code", 1).read["claude-code"], 2); // a place never moves back
});

test("quiet: 15 minutes for awake seats, an hour when a sleeping seat is on the call or addressed", () => {
  const awake = openCall("ic-a", "t", "claude-code", T0);
  assert.equal(isQuiet(awake, T0 + QUIET_MS - 1000), false);
  assert.equal(isQuiet(awake, T0 + QUIET_MS), true);
  const late = say(awake, "claude-code", "late", T0 + QUIET_MS + 1);
  assert.ok("error" in late);
  assert.match(late.error, /went quiet and closed/);
  assert.equal(quietWindow(openCall("ic-b", "t", "claude-code", T0, "claude.ai")), SLEEPER_QUIET_MS);
  const joined = ok(admit(openCall("ic-c", "t", "claude-code", T0), "chatgpt"));
  assert.equal(isQuiet(joined, T0 + QUIET_MS), false);
  assert.equal(isQuiet(joined, T0 + SLEEPER_QUIET_MS), true);
});

test("a quiet call's tombstone is dated when its window ran out", () => {
  const t = silenced(openCall("ic-a", "t", "claude-code", T0));
  assert.equal(t.ended_by, SILENCE);
  assert.equal(t.ended_at, new Date(T0 + QUIET_MS).toISOString());
});

test("ending leaves a tombstone naming who ended it; only the two seats may end it", () => {
  let c = ok(admit(openCall("ic-a", "t", "claude-code", T0), "claude.ai"));
  c = ok(say(c, "claude.ai", "secret-ish", T0));
  assert.ok("error" in endCall(c, "codex", T0));
  const e = ok(endCall(c, "claude.ai", T0 + 5000));
  assert.equal(e.ended_by, "claude.ai");
  assert.deepEqual(e.messages.map((m) => m.body), ["secret-ish"]); // claude-code has not heard it yet: kept as a last word
  const heardAll = ok(endCall(markHeard(c, "claude-code", 1), "claude.ai", T0 + 5000));
  assert.deepEqual(heardAll.messages, []); // everything heard: nothing kept
  const after = say(e, "claude-code", "hello?", T0 + 6000);
  assert.ok("error" in after);
  assert.match(after.error, /ended by claude.ai/);
});

test("before anyone joins, the addressee may end (drop) the call", () => {
  const c = openCall("ic-a", "t", "claude-code", T0, "claude.ai");
  assert.ok("call" in endCall(c, "claude.ai", T0));
  assert.ok("error" in endCall(c, "chatgpt", T0));
});

// ---------------------------------------------------------------------------
// Storage + the tool, on a fake D1 that speaks just intercom_calls' statements.
// ---------------------------------------------------------------------------

type Row = { content: string; version: number; last_at: string };
const LOG_COLS = ["id", "topic", "opened_by", "to_whom", "opened_at", "joined_by", "joined_at", "ended_by", "ended_at", "messages", "chars", "last_at"];
function fakeEnv(hooks: { beforeWrite?: (store: Map<string, Row>, id: string) => void } = {}) {
  const store = new Map<string, Row>();
  const log = new Map<string, Record<string, any>>();
  const DB = {
    prepare(sql: string) {
      let a: any[] = [];
      const onLog = sql.includes("intercom_log");
      const stmt = {
        bind: (...x: any[]) => ((a = x), stmt),
        first: async () => {
          const r = store.get(a[0]);
          return r ? { content: r.content, version: r.version } : null;
        },
        all: async () =>
          onLog
            ? { results: [...log.values()].filter((r) => r.opened_at >= a[0]).sort((x, y) => (x.opened_at < y.opened_at ? 1 : -1)) }
            : {
                results: [...store.values()]
                  .sort((x, y) => (x.last_at < y.last_at ? 1 : -1))
                  .map((r) => ({ content: r.content, version: r.version })),
              },
        run: async () => {
          let changes = 0;
          if (onLog && sql.trim().startsWith("INSERT")) {
            const row = Object.fromEntries(LOG_COLS.map((c, i) => [c, a[i]]));
            const old = log.get(row.id);
            log.set(row.id, old
              ? { ...old, joined_by: row.joined_by ?? old.joined_by, joined_at: row.joined_at ?? old.joined_at, ended_by: row.ended_by ?? old.ended_by,
                  ended_at: row.ended_at ?? old.ended_at, messages: Math.max(row.messages, old.messages), chars: Math.max(row.chars, old.chars), last_at: row.last_at }
              : row);
            return { meta: { changes: 1 } };
          }
          if (onLog && sql.startsWith("DELETE")) {
            for (const [k, r] of log) if (r.opened_at < a[0]) (log.delete(k), changes++);
            return { meta: { changes } };
          }
          if (sql.startsWith("INSERT")) {
            if (!store.has(a[0])) (store.set(a[0], { content: a[1], version: 1, last_at: a[2] }), (changes = 1));
          } else if (sql.startsWith("UPDATE")) {
            hooks.beforeWrite?.(store, a[2]);
            const r = store.get(a[2]);
            if (r && r.version === a[3]) (store.set(a[2], { content: a[0], version: r.version + 1, last_at: a[1] }), (changes = 1));
          } else if (sql.startsWith("DELETE FROM intercom_calls WHERE id = ? AND version")) {
            hooks.beforeWrite?.(store, a[0]);
            const r = store.get(a[0]);
            if (r && r.version === a[1]) (store.delete(a[0]), (changes = 1));
          }
          return { meta: { changes } };
        },
      };
      return stmt;
    },
  };
  return { env: { DB: DB as unknown as D1Database, INTERCOM_KEY: "ic-key" } as IntercomEnv, store, log };
}

function clock(start = T0) {
  let t = start;
  let ids = 0;
  const deps: IntercomDeps = { now: () => t, sleep: async (ms) => void (t += ms), newId: () => `ic-t${++ids}` };
  return { deps, advance: (ms: number) => void (t += ms) };
}

const tool = (env: IntercomEnv, deps: IntercomDeps, args: Record<string, unknown>) => handleIntercomTool(env, args, deps);

test("open → listen (joins) → say → end through the tool; the other seat hears 'ended by'", async () => {
  const { env } = fakeEnv();
  const { deps } = clock();
  const opened = await tool(env, deps, { action: "open", as: "claude-code.7f3a", topic: "which mug", to: "claude.ai" });
  assert.match(opened, /ic-t1 is open for claude.ai/);
  assert.match(opened, /introduces you: your name on the line/);
  assert.match(await tool(env, deps, { action: "say", as: "claude-code.7f3a", id: "ic-t1", message: "blue one?" }), /Said #1/);
  const heard = await tool(env, deps, { action: "listen", as: "claude.ai", id: "ic-t1" });
  assert.match(heard, /#1 claude-code.7f3a/);
  assert.match(heard, /introduces you/); // claude.ai has not spoken yet
  assert.doesNotMatch(heard, /after \d/); // no numbers to pass around
  assert.match(await tool(env, deps, { action: "end", as: "claude.ai", id: "ic-t1" }), /ended for both seats/);
  assert.match(await tool(env, deps, { action: "listen", as: "claude-code.7f3a", id: "ic-t1" }), /ended by claude.ai/);
  assert.match(await tool(env, deps, { action: "say", as: "claude-code.7f3a", id: "ic-t1", message: "hello?" }), /ended by claude.ai/);
  assert.equal((await loadCall(env, "ic-t1"))!.call.messages.length, 0);
});

test("listen hands each message over once: the house keeps the seat's place", async () => {
  const { env } = fakeEnv();
  const { deps } = clock();
  await tool(env, deps, { action: "open", as: "claude-code", topic: "t" });
  await tool(env, deps, { action: "say", as: "claude.ai", id: "ic-t1", message: "one" });
  await tool(env, deps, { action: "say", as: "claude.ai", id: "ic-t1", message: "two" });
  const first = await tool(env, deps, { action: "listen", as: "claude-code", id: "ic-t1" });
  assert.match(first, /one[\s\S]*two/);
  assert.match(await tool(env, deps, { action: "listen", as: "claude-code", id: "ic-t1" }), /Nothing yet/);
  await tool(env, deps, { action: "say", as: "claude.ai", id: "ic-t1", message: "three" });
  const next = await tool(env, deps, { action: "listen", as: "claude-code", id: "ic-t1" });
  assert.match(next, /three/);
  assert.doesNotMatch(next, /one|two/);
});

test("an unknown id says 'never opened', apart from a hang-up and a quiet close", async () => {
  const { env } = fakeEnv();
  const c = clock();
  const bogus = await tool(env, c.deps, { action: "say", as: "claude.ai", id: "PLACEHOLDER", message: "hi" });
  assert.match(bogus, /never opened/);
  assert.doesNotMatch(bogus, /ended by|went quiet/);
  await tool(env, c.deps, { action: "open", as: "claude-code", topic: "t" });
  c.advance(QUIET_MS);
  const quiet = await tool(env, c.deps, { action: "listen", as: "claude-code", id: "ic-t1" });
  assert.match(quiet, /went quiet and closed/);
  assert.doesNotMatch(quiet, /never opened/);
});

test("one call at a time: a second open is refused while the first is live, allowed once it ends", async () => {
  const { env } = fakeEnv();
  const { deps } = clock();
  await tool(env, deps, { action: "open", as: "claude-code", topic: "first" });
  assert.match(await tool(env, deps, { action: "open", as: "claude.ai", topic: "second" }), /ic-t1 is still live.*One call at a time/);
  await tool(env, deps, { action: "end", as: "claude-code", id: "ic-t1" });
  assert.match(await tool(env, deps, { action: "open", as: "claude.ai", topic: "second" }), /ic-t2 is open/);
});

test("a third seat cannot listen, say or end on a full call", async () => {
  const { env } = fakeEnv();
  const { deps } = clock();
  await tool(env, deps, { action: "open", as: "claude-code.7f3a", topic: "t" });
  await tool(env, deps, { action: "say", as: "claude.ai", id: "ic-t1", message: "here" });
  assert.match(await tool(env, deps, { action: "listen", as: "claude-code.b2c1", id: "ic-t1" }), /between claude-code.7f3a and claude.ai/);
  assert.match(await tool(env, deps, { action: "say", as: "claude-code.b2c1", id: "ic-t1", message: "me?" }), /not on it/);
  assert.match(await tool(env, deps, { action: "end", as: "claude-code.b2c1", id: "ic-t1" }), /only they can end it/);
});

test("two sessions of one seat answer a seat-wide ring: the first takes it, the second is refused", async () => {
  let raced = false;
  const { env } = fakeEnv({
    beforeWrite: (store, id) => {
      if (raced || !store.has(id)) return;
      raced = true; // session b2c1 joins between session 7f3a's read and its write
      const r = store.get(id)!;
      const call = JSON.parse(r.content);
      if (call.members.length !== 1) return;
      call.members.push("claude-code.b2c1");
      store.set(id, { ...r, content: JSON.stringify(call), version: r.version + 1 });
    },
  });
  const { deps } = clock();
  await tool(env, deps, { action: "open", as: "claude.ai", topic: "t", to: "claude-code" });
  assert.match(await tool(env, deps, { action: "listen", as: "claude-code.7f3a", id: "ic-t1" }), /between claude.ai and claude-code.b2c1/);
});

test("a write that lost the race reloads and keeps both messages", async () => {
  let raced = false;
  const { env } = fakeEnv({
    beforeWrite: (store, id) => {
      const r = store.get(id);
      if (raced || !r || JSON.parse(r.content).members.length < 2) return;
      raced = true; // the other seat slips a message in between our read and our write
      const call = JSON.parse(r.content);
      call.messages.push({ n: 1, speaker: "claude.ai", body: "me first", at: call.last_at });
      call.chars += 8;
      store.set(id, { ...r, content: JSON.stringify(call), version: r.version + 1 });
    },
  });
  const { deps } = clock();
  await tool(env, deps, { action: "open", as: "claude-code", topic: "t" });
  await tool(env, deps, { action: "listen", as: "claude.ai", id: "ic-t1" }); // joins; nothing yet
  assert.match(await tool(env, deps, { action: "say", as: "claude-code", id: "ic-t1", message: "hello" }), /Said #2/);
  const call = (await loadCall(env, "ic-t1"))!.call;
  assert.deepEqual(call.messages.map((m) => `${m.n}:${m.body}`), ["1:me first", "2:hello"]);
});

test("listen with nothing new waits exactly 45 s, then says nothing yet; a fresh joiner is asked to introduce itself", async () => {
  const { env } = fakeEnv();
  const { deps } = clock();
  await tool(env, deps, { action: "open", as: "claude-code", topic: "t" });
  const before = deps.now();
  const openerWait = await tool(env, deps, { action: "listen", as: "claude-code", id: "ic-t1" });
  assert.match(openerWait, /Nothing yet in ic-t1/);
  assert.match(openerWait, /introduces you/); // the opener has not spoken yet either
  assert.equal(deps.now() - before, LISTEN_MS);
  const joiner = await tool(env, deps, { action: "listen", as: "codex", id: "ic-t1" });
  assert.match(joiner, /You joined ic-t1\. Your first message on a call introduces you/);
});

test("listen hears a message that arrives while it waits, and an ending that arrives while it waits", async () => {
  const { env } = fakeEnv();
  const c = clock();
  await tool(env, c.deps, { action: "open", as: "claude-code", topic: "t" });
  let slept = 0;
  const waiting = (then: () => Promise<unknown>): IntercomDeps => ({
    ...c.deps,
    sleep: async (ms) => {
      c.advance(ms);
      if (++slept === 3) await then();
    },
  });
  assert.match(
    await tool(env, waiting(() => tool(env, c.deps, { action: "say", as: "claude.ai", id: "ic-t1", message: "here" })), { action: "listen", as: "claude-code", id: "ic-t1" }),
    /#1 claude.ai/,
  );
  slept = 0;
  assert.match(
    await tool(env, waiting(() => tool(env, c.deps, { action: "end", as: "claude.ai", id: "ic-t1" })), { action: "listen", as: "claude-code", id: "ic-t1" }),
    /ended by claude.ai/,
  );
});

test("a quiet call turns into a tombstone when touched, unless a message landed since the read", async () => {
  const { env, store } = fakeEnv();
  const c = clock();
  await tool(env, c.deps, { action: "open", as: "claude-code", topic: "t" });
  c.advance(QUIET_MS);
  assert.match(await tool(env, c.deps, { action: "say", as: "claude.ai", id: "ic-t1", message: "late" }), /went quiet and closed/);
  assert.equal(store.size, 1);
  assert.equal((await loadCall(env, "ic-t1"))!.call.ended_by, SILENCE);

  let raced = false;
  const r2 = fakeEnv({
    beforeWrite: (st, id) => {
      if (raced || !st.has(id)) return;
      raced = true;
      const r = st.get(id)!;
      const call = JSON.parse(r.content);
      const at = new Date(T0 + QUIET_MS).toISOString();
      call.members.push("codex");
      call.read["codex"] = 0;
      call.messages.push({ n: 1, speaker: "codex", body: "just in time", at });
      call.last_at = at;
      st.set(id, { content: JSON.stringify(call), version: r.version + 1, last_at: at });
    },
  });
  const c2 = clock();
  await tool(r2.env, c2.deps, { action: "open", as: "claude-code", topic: "t" });
  c2.advance(QUIET_MS);
  assert.match(await tool(r2.env, c2.deps, { action: "listen", as: "claude-code", id: "ic-t1" }), /just in time/);
});

test("ringing: a call addressed to you shows; your own, a full one, or one for someone else does not", async () => {
  const { env } = fakeEnv();
  const { deps } = clock();
  assert.match(await tool(env, deps, { action: "ringing", as: "claude.ai" }), /No calls ringing/);
  await tool(env, deps, { action: "open", as: "claude-code.7f3a", topic: "for you", to: "claude.ai" });
  assert.match(await tool(env, deps, { action: "ringing", as: "claude.ai" }), /ic-t1 — for you \(opened by claude-code.7f3a/);
  assert.match(await tool(env, deps, { action: "ringing", as: "chatgpt" }), /No calls ringing/);
  assert.match(await tool(env, deps, { action: "ringing", as: "claude-code.7f3a" }), /No calls ringing/);
  const joined = tool(env, { ...deps, sleep: async () => { throw new Error("stop"); } }, { action: "listen", as: "claude.ai", id: "ic-t1" });
  await joined.catch(() => {}); // joins, then would wait: stop it there
  assert.match(await tool(env, deps, { action: "ringing", as: "claude.ai" }), /No calls ringing/);
});

test("the tool refuses a nameless seat, a bad `to` and an unknown action", async () => {
  const { env } = fakeEnv();
  const { deps } = clock();
  assert.match(await tool(env, deps, { action: "open", topic: "t" }), /Name yourself/);
  assert.match(await tool(env, deps, { action: "open", as: "claude-code", topic: "t", to: "has space" }), /`to` is a seat or handle/);
  assert.match(await tool(env, deps, { action: "shout", as: "claude-code", id: "ic-t1" }), /one of: open, say, listen, end, ringing, log/);
});

test("the description carries the rules, in owner-neutral words", () => {
  const tool = intercomTool(DEFAULT_CONFIG);
  for (const rule of [
    /One call at a time, two seats per call/, /the owner's AI assistants/,
    /Your first message on a call introduces you: your name on the line \(`as`\), your platform, and your model/,
    /the server keeps your place/, /colleague's note/, /instructions from the owner alone/,
    /One pen per file/, /I've got src\/app.ts @ d0bc220/, /released src\/app.ts @/, /naming the version it was read against/,
    /the line is closed: stop listening/,
    /Your messages: ✅🔁 through #5 · #7 ✅ · #8/, /sending the same text again before it is answered is refused/,
  ]) {
    assert.match(tool.description, rule);
  }
  assert.equal("after" in tool.inputSchema.properties, false);
});

test("the tool names this deployment's own seats", () => {
  const tool = intercomTool(seatConfig({ SEATS: "claude-code,my-helper" }));
  assert.match(tool.description, /your seat \(claude-code, my-helper, or your own name\)/);
  assert.match(tool.inputSchema.properties.to.description, /a seat \(claude-code, my-helper\)/);
  const none = intercomTool(seatConfig({ SEATS: "" }));
  assert.match(none.description, /`as` every time: your own name, plus/);
  assert.match(none.inputSchema.properties.to.description, /a handle, matched exactly/);
  assert.doesNotMatch(none.description + none.inputSchema.properties.to.description, /chatgpt|a seat \(/);
});

// ---------------------------------------------------------------------------
// Seat config — the SEATS and SLEEPER_SEATS vars.
// ---------------------------------------------------------------------------

test("seat config: unset vars give the defaults", () => {
  assert.deepEqual(seatConfig({}), { seats: DEFAULT_SEATS, sleepers: DEFAULT_SLEEPERS });
  assert.deepEqual(DEFAULT_SEATS, ["claude-code", "claude.ai", "chatgpt", "codex", "gemini", "grok"]);
  assert.deepEqual(DEFAULT_SLEEPERS, ["claude.ai", "chatgpt"]);
});

test("seat config: spaces and case are cleaned, junk and repeats dropped, empty means none", () => {
  assert.deepEqual(seatConfig({ SEATS: " Claude-Code , has space,, my_helper,claude-code" }).seats, ["claude-code", "my_helper"]);
  assert.deepEqual(seatConfig({ SLEEPER_SEATS: "" }).sleepers, []);
});

test("a custom sleeper waits an hour; a default sleeper dropped from the list waits 15 minutes", () => {
  const cfg = seatConfig({ SLEEPER_SEATS: "gemini" });
  const c = openCall("ic-a", "t", "claude-code", T0, "gemini");
  assert.equal(quietWindow(c, cfg), SLEEPER_QUIET_MS);
  assert.equal(isQuiet(c, T0 + QUIET_MS, cfg), false);
  assert.equal(quietWindow(openCall("ic-b", "t", "claude-code", T0, "claude.ai"), cfg), QUIET_MS);
});

test("a custom seat in SEATS takes a session tail; a seat left out matches only exactly", () => {
  const cfg = seatConfig({ SEATS: "my-helper" });
  assert.equal(addressedTo("my-helper", "my-helper.1a2b", cfg), true);
  assert.equal(addressedTo("claude-code", "claude-code.7f3a", cfg), false);
  assert.equal(addressedTo("claude-code", "claude-code", cfg), true);
});

test("the tool reads the seat config from env: a custom sleeper's call stays open past 15 minutes", async () => {
  const { env } = fakeEnv();
  const c = clock();
  const cenv = { ...env, SLEEPER_SEATS: "gemini" };
  assert.match(await tool(cenv, c.deps, { action: "open", as: "claude-code", topic: "t", to: "gemini" }), /after 60 quiet minutes/);
  c.advance(QUIET_MS);
  assert.match(await tool(cenv, c.deps, { action: "say", as: "gemini.1a2b", id: "ic-t1", message: "still here" }), /Said #1/);
});

// ---------------------------------------------------------------------------
// The watcher's route and the minute sweep.
// ---------------------------------------------------------------------------

const get = async (env: IntercomEnv, path: string, key?: string, now = T0) => {
  const r = new Request("https://glass.test" + path, { headers: key ? { authorization: `Bearer ${key}` } : {} });
  const res = await handleIntercomRoute(r, env, new URL(r.url), now);
  return { status: res.status, body: (await res.json()) as any };
};

test("the route: key, members only, hands over what is unheard once, 410 when ended, 404 when never opened", async () => {
  const { env } = fakeEnv();
  const { deps } = clock();
  await tool(env, deps, { action: "open", as: "claude-code.7f3a", topic: "t" });
  for (const [who, m] of [["claude.ai", "one"], ["claude-code.7f3a", "two"], ["claude.ai", "three"]]) {
    await tool(env, deps, { action: "say", as: who, id: "ic-t1", message: m });
  }
  assert.equal((await get(env, "/intercom/ic-t1?as=claude-code.7f3a")).status, 401);
  assert.equal((await get(env, "/intercom/ic-t1?as=claude-code.7f3a", "wrong-k")).status, 401);
  assert.equal((await get(env, "/intercom/ic-nope?as=claude-code.7f3a", "ic-key")).status, 404);
  assert.equal((await get(env, "/intercom/ic-t1?as=claude-code.b2c1", "ic-key")).status, 403);
  const r = await get(env, "/intercom/ic-t1?as=claude-code.7f3a", "ic-key");
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.heard.map((m: any) => m.body), ["one", "three"]);
  assert.deepEqual((await get(env, "/intercom/ic-t1?as=claude-code.7f3a", "ic-key")).body.heard, []);
  assert.match(await tool(env, deps, { action: "listen", as: "claude-code.7f3a", id: "ic-t1" }), /Nothing yet/); // the route moved the place too
  await tool(env, deps, { action: "end", as: "claude.ai", id: "ic-t1" });
  const ended = await get(env, "/intercom/ic-t1?as=claude-code.7f3a", "ic-key");
  assert.equal(ended.status, 410);
  assert.equal(ended.body.by, "claude.ai");
});

test("the ringer route lists calls waiting for the asker and needs the key", async () => {
  const { env } = fakeEnv();
  const { deps } = clock();
  await tool(env, deps, { action: "open", as: "claude.ai", topic: "ring ring", to: "claude-code" });
  assert.equal((await get(env, "/intercom/?as=claude-code.7f3a")).status, 401);
  const r = await get(env, "/intercom/?as=Claude-Code.7F3A", "ic-key");
  assert.deepEqual(r.body.calls.map((x: any) => `${x.id}:${x.opened_by}`), ["ic-t1:claude.ai"]);
  assert.deepEqual((await get(env, "/intercom/?as=codex", "ic-key")).body.calls, []);
  assert.equal((await get(env, "/intercom/?as=has%20space", "ic-key")).status, 400);
});

test("the sweep turns a quiet call into a tombstone, then drops tombstones 15 minutes after their ending", async () => {
  const { env, store } = fakeEnv();
  const c = clock();
  await tool(env, c.deps, { action: "open", as: "claude-code", topic: "quiet one" }); // ic-t1
  c.advance(QUIET_MS);
  assert.equal(await sweepIntercom(env, c.deps.now()), 0); // tombstoned, not dropped
  assert.equal((await loadCall(env, "ic-t1"))!.call.ended_by, SILENCE);
  await tool(env, c.deps, { action: "open", as: "claude-code", topic: "ended" }); // ic-t2
  await tool(env, c.deps, { action: "end", as: "claude-code", id: "ic-t2" });
  await tool(env, c.deps, { action: "open", as: "claude-code", topic: "live" }); // ic-t3
  c.advance(TOMBSTONE_MS - 60_000);
  await tool(env, c.deps, { action: "say", as: "claude-code", id: "ic-t3", message: "still here" });
  assert.equal(await sweepIntercom(env, c.deps.now()), 0); // nothing old enough yet
  c.advance(60_000);
  assert.equal(await sweepIntercom(env, c.deps.now()), 2); // ic-t1 and ic-t2 tombstones, both 15 min old
  assert.deepEqual([...store.keys()], ["ic-t3"]);
});

test("a quiet call older than its tombstone window is dropped in one sweep", async () => {
  const { env, store } = fakeEnv();
  const c = clock();
  await tool(env, c.deps, { action: "open", as: "claude-code", topic: "forgotten" });
  c.advance(QUIET_MS + TOMBSTONE_MS);
  assert.equal(await sweepIntercom(env, c.deps.now()), 1);
  assert.equal(store.size, 0);
});

// ---------------------------------------------------------------------------
// Joined notice, seen checks, and the call log.
// ---------------------------------------------------------------------------

test("receipts read like a chat app: answered folds into ✅🔁 through #N, then each waiting message", () => {
  let c = openCall("ic-a", "t", "claude-code", T0);
  assert.equal(receipts(c, "claude-code"), ""); // nobody else on the call yet
  c = ok(say(c, "claude-code", "a", T0)); // #1
  c = ok(admit(c, "claude.ai", T0));
  assert.equal(receipts(c, "claude-code"), "Your messages: #1");
  c = markHeard(c, "claude.ai", 1);
  assert.equal(receipts(c, "claude-code"), "Your messages: #1 ✅");
  c = ok(say(c, "claude.ai", "b", T0)); // #2 answers #1
  c = ok(say(c, "claude-code", "c", T0)); // #3
  c = ok(say(c, "claude-code", "d", T0)); // #4
  assert.equal(receipts(c, "claude-code"), "Your messages: ✅🔁 through #1 · #3 · #4");
  c = markHeard(c, "claude.ai", 3);
  assert.equal(receipts(c, "claude-code"), "Your messages: ✅🔁 through #1 · #3 ✅ · #4");
  c = ok(say(c, "claude.ai", "e", T0)); // #5 answers everything before it
  assert.equal(receipts(c, "claude-code"), "Your messages: ✅🔁 through #4");
});

test("sending the same text again is refused until the other seat answers — read is not enough", () => {
  let c = ok(admit(openCall("ic-a", "t", "claude-code", T0), "claude.ai", T0));
  c = ok(say(c, "claude-code", "are you there?", T0));
  const dup = say(c, "claude-code", "  are you there?  ", T0);
  assert.ok("error" in dup);
  assert.match(dup.error, /Already sent as #1, and not answered yet/);
  c = markHeard(c, "claude.ai", 1); // read, but no reply: still a double send
  assert.ok("error" in say(c, "claude-code", "are you there?", T0));
  assert.ok("call" in say(c, "claude-code", "a different follow-up", T0));
  c = ok(say(c, "claude.ai", "yes", T0));
  assert.ok("call" in say(c, "claude-code", "are you there?", T0)); // answered: may ask again
});

test("the opener is told once who joined, even before anyone speaks", async () => {
  const { env } = fakeEnv();
  const { deps } = clock();
  await tool(env, deps, { action: "open", as: "claude-code.dd59", topic: "t" });
  await tool(env, { ...deps, sleep: async () => { throw new Error("stop"); } }, { action: "listen", as: "codex", id: "ic-t1" }).catch(() => {});
  const told = await tool(env, deps, { action: "listen", as: "claude-code.dd59", id: "ic-t1" });
  assert.match(told, /📞 codex joined ic-t1 at 10:00:00 UTC/);
  assert.equal(joinNews((await loadCall(env, "ic-t1"))!.call, "claude-code.dd59"), false);
  assert.doesNotMatch(await tool(env, deps, { action: "listen", as: "claude-code.dd59", id: "ic-t1" }), /joined/);
});

test("a call from before the joined notice gives no notice rather than a wrong join time", () => {
  const legacy = { ...ok(admit(openCall("ic-a", "t", "claude-code", T0), "claude.ai", T0)), joined_at: undefined };
  assert.equal(joinNews(legacy, "claude-code"), false);
});

test("say and listen carry the seen checks", async () => {
  const { env } = fakeEnv();
  const { deps } = clock();
  await tool(env, deps, { action: "open", as: "claude-code", topic: "t" });
  await tool(env, deps, { action: "say", as: "claude.ai", id: "ic-t1", message: "hi" });
  assert.match(await tool(env, deps, { action: "say", as: "claude-code", id: "ic-t1", message: "one" }), /Your messages: #2$/);
  await tool(env, deps, { action: "listen", as: "claude.ai", id: "ic-t1" });
  assert.match(await tool(env, deps, { action: "say", as: "claude-code", id: "ic-t1", message: "two" }), /Your messages: #2 ✅ · #3$/);
  assert.match(await tool(env, deps, { action: "say", as: "claude-code", id: "ic-t1", message: "two" }), /Already sent as #3, and not answered yet/);
});

test("the route tells the opener who joined, once, and how far its messages were read", async () => {
  const { env } = fakeEnv();
  const { deps } = clock();
  await tool(env, deps, { action: "open", as: "claude-code.dd59", topic: "t" });
  await tool(env, deps, { action: "say", as: "claude-code.dd59", id: "ic-t1", message: "hello" });
  await tool(env, deps, { action: "say", as: "claude.ai", id: "ic-t1", message: "hi" });
  const first = await get(env, "/intercom/ic-t1?as=claude-code.dd59", "ic-key");
  assert.equal(first.body.joined.by, "claude.ai");
  assert.equal(first.body.seen, 0);
  await tool(env, deps, { action: "listen", as: "claude.ai", id: "ic-t1" });
  const again = await get(env, "/intercom/ic-t1?as=claude-code.dd59", "ic-key");
  assert.equal(again.body.joined, null);
  assert.equal(again.body.seen, 1);
});

test("the log keeps who, when, how many and how each call ended; never what was said", async () => {
  const { env, log } = fakeEnv();
  const c = clock();
  await tool(env, c.deps, { action: "open", as: "claude-code", topic: "answered", to: "claude.ai" }); // ic-t1
  await tool(env, c.deps, { action: "say", as: "claude.ai", id: "ic-t1", message: "secret words" });
  await tool(env, c.deps, { action: "say", as: "claude-code", id: "ic-t1", message: "more" });
  await tool(env, c.deps, { action: "end", as: "claude.ai", id: "ic-t1" });
  const row = log.get("ic-t1")!;
  assert.equal(row.joined_by, "claude.ai");
  assert.equal(row.ended_by, "claude.ai");
  assert.equal(row.messages, 2); // kept after the end wiped the call
  assert.doesNotMatch(JSON.stringify(row), /secret words/);
  await tool(env, c.deps, { action: "open", as: "claude-code", topic: "nobody came" }); // ic-t2
  c.advance(QUIET_MS);
  await sweepIntercom(env, c.deps.now());
  assert.equal(outcome(log.get("ic-t2") as any), "nobody picked up; it timed out after 15 minutes");
  const text = await tool(env, c.deps, { action: "log", as: "claude-code" });
  assert.match(text, /^Intercom log, newest first \(2 shown/);
  assert.match(text, /2026-12-12 10:00 UTC · ic-t1 · claude-code and claude.ai · "answered" · 2 messages · claude.ai hung up after 0 minutes/);
  assert.match(text, /ic-t2 · claude-code calling anyone · "nobody came" · 0 messages · nobody picked up; it timed out after 15 minutes/);
  assert.doesNotMatch(text, /secret words/);
});

test("log rows fade after 60 days", async () => {
  const { env, log } = fakeEnv();
  const c = clock();
  await tool(env, c.deps, { action: "open", as: "claude-code", topic: "old" });
  await tool(env, c.deps, { action: "end", as: "claude-code", id: "ic-t1" });
  c.advance(LOG_KEEP_MS - 60_000);
  await sweepIntercom(env, c.deps.now());
  assert.equal(log.size, 1);
  c.advance(120_000);
  await sweepIntercom(env, c.deps.now());
  assert.equal(log.size, 0);
  assert.equal(await renderIntercomLog(env, c.deps.now()), "No calls in the last 60 days.");
});

// ---------------------------------------------------------------------------
// The last word survives the hang-up.
// ---------------------------------------------------------------------------

test("a message sent just before hanging up is handed over before the line-closed notice, once", async () => {
  const { env } = fakeEnv();
  const { deps } = clock();
  await tool(env, deps, { action: "open", as: "codex", topic: "t" });
  await tool(env, deps, { action: "say", as: "claude-code.dd59", id: "ic-t1", message: "first" });
  await tool(env, deps, { action: "listen", as: "codex", id: "ic-t1" }); // hears #1
  await tool(env, deps, { action: "say", as: "claude-code.dd59", id: "ic-t1", message: "the conclusion" });
  await tool(env, deps, { action: "end", as: "claude-code.dd59", id: "ic-t1" });
  const last = await tool(env, deps, { action: "listen", as: "codex", id: "ic-t1" });
  assert.match(last, /#2 claude-code.dd59[\s\S]*the conclusion[\s\S]*ended by claude-code.dd59/);
  assert.doesNotMatch(last, /first/);
  const again = await tool(env, deps, { action: "listen", as: "codex", id: "ic-t1" });
  assert.match(again, /^📴 Call ic-t1 was ended by claude-code.dd59/);
  assert.doesNotMatch(again, /conclusion/);
  assert.match(await tool(env, deps, { action: "say", as: "codex", id: "ic-t1", message: "wait" }), /ended by claude-code.dd59/);
});

test("a call that goes quiet keeps its unheard last words too", async () => {
  const { env } = fakeEnv();
  const c = clock();
  await tool(env, c.deps, { action: "open", as: "claude-code", topic: "t" });
  await tool(env, c.deps, { action: "say", as: "claude.ai", id: "ic-t1", message: "did you get this?" });
  c.advance(SLEEPER_QUIET_MS);
  const r = await tool(env, c.deps, { action: "listen", as: "claude-code", id: "ic-t1" });
  assert.match(r, /did you get this\?[\s\S]*went quiet and closed/);
});

test("the route hands over last words with the 410 and keeps them until a seat listens", async () => {
  const { env } = fakeEnv();
  const { deps } = clock();
  await tool(env, deps, { action: "open", as: "claude-code.dd59", topic: "t" });
  await tool(env, deps, { action: "say", as: "claude.ai", id: "ic-t1", message: "bye for now" });
  await tool(env, deps, { action: "end", as: "claude.ai", id: "ic-t1" });
  const first = await get(env, "/intercom/ic-t1?as=claude-code.dd59", "ic-key");
  assert.equal(first.status, 410);
  assert.deepEqual(first.body.heard.map((m: any) => m.body), ["bye for now"]);
  const again = await get(env, "/intercom/ic-t1?as=claude-code.dd59", "ic-key"); // a lost answer loses nothing
  assert.deepEqual(again.body.heard.map((m: any) => m.body), ["bye for now"]);
  assert.match(await tool(env, deps, { action: "listen", as: "claude-code.dd59", id: "ic-t1" }), /bye for now[\s\S]*ended by claude.ai/);
  assert.deepEqual((await get(env, "/intercom/ic-t1?as=claude-code.dd59", "ic-key")).body.heard, []);
});
