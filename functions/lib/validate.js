import { ApiError } from './http.js';

const fail = (field, msg) => new ApiError(422, 'VALIDATION', `${field} ${msg}`, { field });
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const v = {
  string(value, field, { min = 1, max = 200, pattern } = {}) {
    if (typeof value !== 'string') throw fail(field, 'must be a string');
    const s = value.trim();
    if (s.length < min) throw fail(field, min <= 1 ? 'is required' : `must be at least ${min} characters`);
    if (s.length > max) throw fail(field, `must be at most ${max} characters`);
    if (pattern && !pattern.test(s)) throw fail(field, 'has an invalid format');
    return s;
  },
  email(value, field) {
    const s = v.string(value, field, { max: 254 }).toLowerCase();
    if (!EMAIL_RE.test(s)) throw fail(field, 'must be a valid email address');
    return s;
  },
  int(value, field, { min, max } = {}) {
    if (!Number.isInteger(value)) throw fail(field, 'must be an integer');
    if (min !== undefined && value < min) throw fail(field, `must be at least ${min}`);
    if (max !== undefined && value > max) throw fail(field, `must be at most ${max}`);
    return value;
  },
  bool(value, field) {
    if (typeof value !== 'boolean') throw fail(field, 'must be true or false');
    return value;
  },
  oneOf(value, field, list) {
    if (!list.includes(value)) throw fail(field, `must be one of: ${list.join(', ')}`);
    return value;
  },
};
