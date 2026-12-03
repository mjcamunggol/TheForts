// Shared fixtures for booking endpoint tests.
import { makeEnv } from './api.js';
import { clock } from '../../functions/lib/clock.js';

export const GATEPASS_TEST_KEY = Buffer.alloc(32, 7).toString('base64');

export function bookingEnv(db, extra = {}) {
  return makeEnv(db, {
    GATEPASS_KEY: GATEPASS_TEST_KEY,
    TURNSTILE_SECRET_KEY: 'test-secret',
    OWNER_EMAIL: 'owner@example.com',
    PUBLIC_SITE_URL: 'https://theforts.pages.dev',
    ...extra,
  });
}

// Valid overnight-family body: 8 guests, 2 nights from 2026-12-10 (6 slots: 12-10 PM/NT, 12-11 AM/PM/NT, 12-12 AM).
export function bookingBody(overrides = {}) {
  return {
    packageId: 'overnight-family',
    checkInDate: '2026-12-10',
    nights: 2,
    guestCount: 8,
    guestName: 'Juan Dela Cruz',
    guestEmail: 'juan@example.com',
    guestPhone: '09170000000',
    turnstileToken: 'tok',
    ...overrides,
  };
}

// Sets clock.now to a fixed instant; returns a function that restores the real clock.
export function fixedClock(iso) {
  const real = clock.now;
  clock.now = () => new Date(iso);
  return () => { clock.now = real; };
}
