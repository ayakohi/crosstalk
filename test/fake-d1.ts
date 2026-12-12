// A fake D1 that speaks just the statements src/intercom.ts sends, for the tests.
// `beforeWrite` runs inside an UPDATE or versioned DELETE, so a test can slip a rival
// write in between a read and its write.
import type { IntercomEnv } from "../src/intercom.ts";

const LOG_COLS = ["id", "topic", "opened_by", "to_whom", "opened_at", "joined_by", "joined_at", "ended_by", "ended_at", "messages", "chars", "last_at"];
export type Row = { content: string; version: number; last_at: string };
export function fakeEnv(hooks: { beforeWrite?: (store: Map<string, Row>, id: string) => void } = {}) {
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
