// Detects an image type from its magic bytes only (never from a declared type).
const at = (b, i, s) => [...s].every((c, k) => b[i + k] === c.charCodeAt(0));

export function imageTypeOf(b) {
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b[0] === 0x89 && at(b, 1, 'PNG')) return 'image/png';
  if (at(b, 0, 'RIFF') && at(b, 8, 'WEBP')) return 'image/webp';
  return null;
}
