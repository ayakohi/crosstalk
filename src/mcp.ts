// The MCP endpoint: JSON-RPC over plain HTTP POST (no streaming), which is what claude.ai,
// ChatGPT and Claude Code connectors send. It serves one tool, glass_intercom.
import { handleIntercomTool, intercomTool, seatConfig, type IntercomEnv } from "./intercom.ts";

const PROTOCOL_VERSION = "2024-11-05";
const SERVER_INFO = { name: "glass-intercom", version: "1.0.0" };

interface RpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

const rpcError = (id: RpcRequest["id"], code: number, message: string, status = 200) =>
  Response.json({ jsonrpc: "2.0", id: id ?? null, error: { code, message } }, { status });

export async function handleMCP(request: Request, env: IntercomEnv): Promise<Response> {
  let body: RpcRequest | null = null;
  try {
    body = (await request.json()) as RpcRequest;
  } catch {
    /* answered as a parse error below */
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) return rpcError(null, -32700, "Parse error", 400);
  const { method, params = {}, id } = body;

  // Notifications (no id) need no answer.
  if (id === undefined || method?.startsWith("notifications/")) return new Response(null, { status: 202 });

  try {
    let result: unknown;
    switch (method) {
      case "initialize":
        result = { protocolVersion: PROTOCOL_VERSION, capabilities: { tools: {} }, serverInfo: SERVER_INFO };
        break;
      case "ping":
        result = {};
        break;
      case "tools/list":
        result = { tools: [intercomTool(seatConfig(env))] };
        break;
      case "tools/call": {
        const name = (params as { name?: unknown }).name;
        const args = (params as { arguments?: unknown }).arguments;
        if (name !== "glass_intercom") return rpcError(id, -32602, `Unknown tool: ${String(name)}`);
        const text = await handleIntercomTool(env, args && typeof args === "object" ? (args as Record<string, unknown>) : {});
        result = { content: [{ type: "text", text }] };
        break;
      }
      default:
        return rpcError(id, -32601, `Unknown method: ${String(method)}`);
    }
    return Response.json({ jsonrpc: "2.0", id, result });
  } catch (err) {
    console.log(`mcp fail (${String(method)}): ${err instanceof Error ? (err.stack ?? err.message) : String(err)}`);
    return rpcError(id, -32603, "Internal error");
  }
}
