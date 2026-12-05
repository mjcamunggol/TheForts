// Shared by the Plan 7a importer tests: the made-up Sheet export, a fixed "now", and every package row.
import { readFileSync } from 'node:fs';
import { createTestDb } from './d1.js';

export const FIXTURE = readFileSync(new URL('../fixtures/sheet-sample.csv', import.meta.url), 'utf8');
export const NOW = new Date('2026-12-05T06:00:00Z'); // 14:00 Manila, Dec 5
export const allPackages = async (db = createTestDb()) => (await db.prepare('SELECT * FROM packages').all()).results;
