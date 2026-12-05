import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createTestDb } from '../helpers/d1.js';

test('0009 leaves owner-edited text alone', async () => {
  const db = createTestDb({ upTo: '0008_retired_packages.sql' });
  const faqs = JSON.stringify([{ question: 'q', answer: 'Extra Single Mattress costs 999' }]);
  const fees = '{"single":1,"double":2}';
  await db.prepare("UPDATE site_config SET config_json = ? WHERE config_key = 'faqs'").bind(faqs).run();
  await db.prepare("INSERT INTO site_config (config_key, config_json, is_public) VALUES ('mattress_fees', ?, 1)").bind(fees).run();
  await db.exec(readFileSync(new URL('../../db/migrations/0009_site_content.sql', import.meta.url), 'utf8'));
  const get = (k) => db.prepare('SELECT config_json FROM site_config WHERE config_key = ?').bind(k).first('config_json');
  assert.equal(await get('faqs'), faqs);
  assert.equal(await get('mattress_fees'), fees);
});
