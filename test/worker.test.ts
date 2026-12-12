// The Worker's doors and its cron, through the real fetch() and scheduled() entry points.
// Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import worker, { type Env } from "../src/index.ts";
import { openCall, QUIET_MS, TOMBSTONE_MS } from "../src/intercom.ts";
import { fakeEnv } from "./fake-d1.ts";

const SECRET = "test-secret-0123456789";
const BASE = "https://intercom.test";

function env(extra: Partial<Env> = {}) {
  const f = fakeEnv();
  return { ...f, env: { ...f.env, MCP_SECRET: SECRET, ...extra } as Env };
}

const rpc = (e: Env, method: string, params: Record<string, unknown> = {}, path = `/mcp/${SECRET}`) =>
  worker.fetch(new Request(BASE + path, { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) }), e);

test("tools/list on the secret path offers exactly glass_intercom", async () => {
  const { env: e } = env();
  const res = await rpc(e, "tools/list");
  assert.equal(res.status, 200);
  const body = (await res.json()) as any;
  assert.deepEqual(body.result.tools.map((t: any) => t.name), ["glass_intercom"]);
});

test("initialize names the server", async () => {
  const { env: e } = env();
  const body = (await (await rpc(e, "initialize")).json()) as any;
  assert.equal(body.result.serverInfo.name, "glass-intercom");
  assert.deepEqual(body.result.capabilities, { tools: {} });
});

test("a wrong secret, or a secret unset or too short, keeps the MCP door shut", async () => {
  assert.equal((await rpc(env().env, "tools/list", {}, "/mcp/not-the-secret-at-all")).status, 404);
  assert.equal((await rpc(env().env, "tools/list", {}, "/mcp/")).status, 404);
  assert.equal((await rpc(env({ MCP_SECRET: undefined }).env, "tools/list", {}, "/mcp/")).status, 404);
  assert.equal((await rpc(env({ MCP_SECRET: "short" }).env, "tools/list", {}, "/mcp/short")).status, 404);
});

test("a GET on the MCP path is refused; a notification gets 202; junk is a parse error", async () => {
  const { env: e } = env();
  assert.equal((await worker.fetch(new Request(`${BASE}/mcp/${SECRET}`), e)).status, 405);
  const note = await worker.fetch(new Request(`${BASE}/mcp/${SECRET}`, { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) }), e);
  assert.equal(note.status, 202);
  const junk = await worker.fetch(new Request(`${BASE}/mcp/${SECRET}`, { method: "POST", body: "{nope" }), e);
  assert.equal(junk.status, 400);
  assert.equal(((await junk.json()) as any).error.code, -32700);
});

test("tools/call opens a call; an unknown tool is refused", async () => {
  const { env: e, store } = env();
  const body = (await (await rpc(e, "tools/call", { name: "glass_intercom", arguments: { action: "open", as: "claude-code", topic: "hello" } })).json()) as any;
  assert.match(body.result.content[0].text, /📞 Call ic-[0-9a-f]{6} is open for any seat: hello/);
  assert.equal(store.size, 1);
  const bad = (await (await rpc(e, "tools/call", { name: "something_else", arguments: {} })).json()) as any;
  assert.match(bad.error.message, /Unknown tool/);
});

test("tools/list reflects the SEATS var", async () => {
  const { env: e } = env({ SEATS: "claude-code,my-helper" });
  const body = (await (await rpc(e, "tools/list")).json()) as any;
  assert.match(body.result.tools[0].description, /your seat \(claude-code, my-helper, or your own name\)/);
});

test("the watcher's door needs INTERCOM_KEY; the root answers plainly; other paths are 404", async () => {
  const { env: e } = env();
  assert.equal((await worker.fetch(new Request(`${BASE}/intercom/?as=claude-code`), e)).status, 401);
  const ok = await worker.fetch(new Request(`${BASE}/intercom/?as=claude-code`, { headers: { authorization: "Bearer ic-key" } }), e);
  assert.equal(ok.status, 200);
  assert.deepEqual(await ok.json(), { calls: [] });
  assert.equal(await (await worker.fetch(new Request(`${BASE}/`), e)).text(), "glass-intercom is running.");
  assert.equal((await worker.fetch(new Request(`${BASE}/elsewhere`), e)).status, 404);
});

test("the minute cron drops a call long gone quiet, and a sweep failure never throws", async () => {
  const { env: e, store } = env();
  const old = openCall("ic-old", "t", "claude-code", Date.now() - QUIET_MS - TOMBSTONE_MS - 60_000);
  store.set(old.id, { content: JSON.stringify(old), version: 1, last_at: old.last_at });
  await worker.scheduled({} as ScheduledController, e, {} as ExecutionContext);
  assert.equal(store.size, 0);
  const broken = { ...e, DB: { prepare() { throw new Error("db down"); } } } as unknown as Env;
  await worker.scheduled({} as ScheduledController, broken, {} as ExecutionContext); // logs, does not throw
});
