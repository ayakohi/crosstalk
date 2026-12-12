// glass-intercom — the Worker entry. Three doors and a minute cron:
//   POST /mcp/<MCP_SECRET>   the MCP server your assistants connect to (src/mcp.ts)
//   GET  /intercom/...       the watcher's door, behind INTERCOM_KEY (src/intercom.ts)
//   GET  /                   a plain "it's running" line
//   cron, every minute       the sweep: closes quiet calls, drops old tombstones and log rows
import { handleIntercomRoute, sameKey, sweepIntercom, type IntercomEnv } from "./intercom.ts";
import { handleMCP } from "./mcp.ts";

export interface Env extends IntercomEnv {
  MCP_SECRET?: string; // the secret part of the MCP URL; at least 16 characters
}

const MIN_SECRET = 16;

async function route(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);

  if (url.pathname.startsWith("/mcp/")) {
    const secret = env.MCP_SECRET ?? "";
    const given = url.pathname.slice("/mcp/".length);
    // A missing or short secret keeps the door shut rather than guessable.
    if (secret.length < MIN_SECRET || !sameKey(given, secret)) return new Response("Not found", { status: 404 });
    if (request.method !== "POST") return new Response("POST only", { status: 405, headers: { Allow: "POST" } });
    return handleMCP(request, env);
  }

  if (url.pathname.startsWith("/intercom/")) return handleIntercomRoute(request, env, url);

  if (url.pathname === "/") return new Response("glass-intercom is running.", { headers: { "Content-Type": "text/plain" } });

  return new Response("Not found", { status: 404 });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    try {
      return await route(request, env);
    } catch (err) {
      console.log(`fetch fail: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}`);
      return Response.json({ error: "Internal error" }, { status: 500 });
    }
  },

  async scheduled(_controller: ScheduledController, env: Env, _ctx: ExecutionContext): Promise<void> {
    try {
      const swept = await sweepIntercom(env);
      if (swept) console.log(`intercom sweep: dropped ${swept} call${swept === 1 ? "" : "s"}`);
    } catch (err) {
      console.log(`intercom sweep fail: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}`);
    }
  },
};
