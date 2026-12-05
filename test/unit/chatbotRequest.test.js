import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

// The server rejects POSTs without the X-Forts-Request header (CSRF); the shared api() client adds it.
test('chatbot posts through the shared api client, not a raw fetch', async () => {
  const code = await readFile(new URL('../../src/components/FortsAIChatbot.jsx', import.meta.url), 'utf8');
  assert.ok(!/\bfetch\(/.test(code), 'raw fetch skips the CSRF header');
  assert.match(code, /api\('\/public\/chat', \{ method: 'POST'/);
});
