// In-memory stand-in for a Workers KV namespace (just the methods the photo endpoints use).
export function createKv() {
  const data = new Map();
  const out = (e, type) => (type === 'arrayBuffer' ? e.value.slice().buffer : e.value);
  return {
    data,
    async get(key, type) { const e = data.get(key); return e ? out(e, type) : null; },
    async getWithMetadata(key, type) { const e = data.get(key); return e ? { value: out(e, type), metadata: e.metadata } : { value: null, metadata: null }; },
    async put(key, value, { metadata = null } = {}) {
      const bytes = value instanceof ArrayBuffer ? new Uint8Array(value) : new Uint8Array(value.buffer ?? value, value.byteOffset ?? 0, value.byteLength);
      data.set(key, { value: bytes.slice(), metadata });
    },
    async delete(key) { data.delete(key); },
  };
}
