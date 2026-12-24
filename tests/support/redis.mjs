/** Just enough of @upstash/redis for cache.server.ts. */
export function fakeRedis() {
  const kv = new Map();
  const sets = new Map();
  const api = {
    kv,
    get: async (k) => (kv.has(k) ? kv.get(k) : null),
    set: async (k, v) => void kv.set(k, v),
    smembers: async (k) => [...(sets.get(k) ?? [])],
    del: async (...ks) => ks.forEach((k) => (kv.delete(k), sets.delete(k))),
    pipeline() {
      const ops = [];
      const p = {
        set: (...a) => (ops.push(() => api.set(...a)), p),
        sadd: (k, v) => (ops.push(() => sets.set(k, new Set([...(sets.get(k) ?? []), v]))), p),
        expire: () => p,
        del: (...ks) => (ops.push(() => api.del(...ks)), p),
        srem: (k, ...vs) => (ops.push(() => vs.forEach((v) => sets.get(k)?.delete(v))), p),
        exec: async () => {
          for (const op of ops) await op();
        },
      };
      return p;
    },
  };
  return api;
}
