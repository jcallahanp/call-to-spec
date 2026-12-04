// Private storage for call data (recordings, transcripts, records). Never public: only the Worker reads it.
// Uses an R2 bucket bound as STORE if present, else a KV namespace bound as STORE_KV.
// Minimal structural types so this compiles without @cloudflare/workers-types.

export interface R2Like {
  get(key: string): Promise<{ text(): Promise<string>; arrayBuffer(): Promise<ArrayBuffer> } | null>;
  put(key: string, value: string | ArrayBuffer, opts?: { httpMetadata?: { contentType?: string } }): Promise<unknown>;
  list(opts: { prefix: string; cursor?: string }): Promise<{ objects: { key: string }[]; truncated: boolean; cursor?: string }>;
}
export interface KVLike {
  get(key: string, type: "text"): Promise<string | null>;
  get(key: string, type: "arrayBuffer"): Promise<ArrayBuffer | null>;
  put(key: string, value: string | ArrayBuffer, opts?: { expirationTtl?: number }): Promise<void>;
  list(opts: { prefix: string; cursor?: string }): Promise<{ keys: { name: string }[]; list_complete: boolean; cursor?: string }>;
}

export interface Store {
  kind: "r2" | "kv";
  text(key: string): Promise<string | null>;
  bytes(key: string): Promise<ArrayBuffer | null>;
  /** ttlDays: only honoured on KV. On R2 use a bucket lifecycle rule for the same prefix (docs/calls.md). */
  put(key: string, value: string | ArrayBuffer, o?: { contentType?: string; ttlDays?: number }): Promise<void>;
  list(prefix: string): Promise<string[]>;
}

export const json = async <T>(s: Store, key: string): Promise<T | null> => {
  const t = await s.text(key);
  return t === null ? null : (JSON.parse(t) as T);
};
export const putJson = (s: Store, key: string, v: unknown) => s.put(key, JSON.stringify(v), { contentType: "application/json" });

export function r2Store(b: R2Like): Store {
  return {
    kind: "r2",
    async text(k) { const o = await b.get(k); return o ? o.text() : null; },
    async bytes(k) { const o = await b.get(k); return o ? o.arrayBuffer() : null; },
    async put(k, v, o = {}) { await b.put(k, v, { httpMetadata: { contentType: o.contentType } }); },
    async list(prefix) {
      const out: string[] = []; let cursor: string | undefined;
      do { const r = await b.list({ prefix, cursor }); out.push(...r.objects.map((x) => x.key)); cursor = r.truncated ? r.cursor : undefined; } while (cursor);
      return out;
    },
  };
}

export function kvStore(kv: KVLike): Store {
  return {
    kind: "kv",
    text: (k) => kv.get(k, "text"),
    bytes: (k) => kv.get(k, "arrayBuffer"),
    async put(k, v, o = {}) { await kv.put(k, v, o.ttlDays ? { expirationTtl: o.ttlDays * 86400 } : undefined); },
    async list(prefix) {
      const out: string[] = []; let cursor: string | undefined;
      do { const r = await kv.list({ prefix, cursor }); out.push(...r.keys.map((x) => x.name)); cursor = r.list_complete ? undefined : r.cursor; } while (cursor);
      return out;
    },
  };
}

/** In-memory store for tests and local runs. */
export function memoryStore(): Store & { data: Map<string, string | ArrayBuffer> } {
  const data = new Map<string, string | ArrayBuffer>();
  return {
    kind: "kv", data,
    async text(k) { const v = data.get(k); return v === undefined ? null : typeof v === "string" ? v : new TextDecoder().decode(v); },
    async bytes(k) { const v = data.get(k); return v === undefined ? null : typeof v === "string" ? new TextEncoder().encode(v).buffer as ArrayBuffer : v; },
    async put(k, v) { data.set(k, v); },
    async list(prefix) { return [...data.keys()].filter((k) => k.startsWith(prefix)).sort(); },
  };
}
