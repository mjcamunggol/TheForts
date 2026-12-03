import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { sendTelegramOwnerAlert } from '../../functions/lib/telegramService.js';

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

test('no-ops without Telegram secrets', async () => {
  let called = false; globalThis.fetch = async () => { called = true; };
  await sendTelegramOwnerAlert({}, { booking_id: 'FORTS-1' }, 'T');
  assert.equal(called, false);
});
test('sends notify-only message without buttons', async () => {
  let body; globalThis.fetch = async (_u, init) => { body = JSON.parse(init.body); return new Response('{}'); };
  await sendTelegramOwnerAlert({ TELEGRAM_BOT_TOKEN: 'x', TELEGRAM_CHAT_ID: '9' },
    { reference: 'FORTS-123456', guest_name: 'Juan', package_name: 'Day Tour', check_in_date: '2026-12-20' }, 'NEW');
  assert.equal(body.chat_id, '9');
  assert.match(body.text, /FORTS-123456/);
  assert.match(body.text, /NEW/);
  assert.match(body.text, /Juan/);
  assert.match(body.text, /Day Tour/);
  assert.match(body.text, /2026-12-20/);
  assert.equal(body.disable_web_page_preview, true);
  assert.equal(body.reply_markup, undefined);
});
test('swallows network errors', async () => {
  const origErr = console.error; console.error = () => {};
  try {
    globalThis.fetch = async () => { throw new Error('down'); };
    await sendTelegramOwnerAlert({ TELEGRAM_BOT_TOKEN: 'x', TELEGRAM_CHAT_ID: '9' }, { booking_id: 'F' }, 'T');
  } finally { console.error = origErr; }
});
test('falls back to legacy booking_id when no reference', async () => {
  let body; globalThis.fetch = async (_u, init) => { body = JSON.parse(init.body); return new Response('{}'); };
  await sendTelegramOwnerAlert({ TELEGRAM_BOT_TOKEN: 'x', TELEGRAM_CHAT_ID: '9' }, { booking_id: 'FORTS-654321' }, 'T');
  assert.match(body.text, /FORTS-654321/);
});
