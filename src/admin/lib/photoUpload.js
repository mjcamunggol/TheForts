import { MAX_PHOTO_BYTES } from '../../../functions/lib/sitePhotos.js';

const MAX_SIDE = 1600;
const QUALITY = 0.82;

const encode = (canvas, type) => new Promise((resolve) => canvas.toBlob(resolve, type, QUALITY));

// Shrinks a chosen photo in the browser so phone photos fit the upload limit.
export async function shrinkPhoto(file) {
  let bmp;
  try { bmp = await createImageBitmap(file); } catch { throw new Error('UNREADABLE'); }
  const scale = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bmp.width * scale);
  canvas.height = Math.round(bmp.height * scale);
  canvas.getContext('2d').drawImage(bmp, 0, 0, canvas.width, canvas.height);
  let blob = await encode(canvas, 'image/webp');
  // Browsers without WebP encoding hand back a PNG; use JPEG instead.
  if (!blob || blob.type !== 'image/webp') blob = await encode(canvas, 'image/jpeg');
  if (!blob) throw new Error('UNREADABLE');
  if (blob.size > MAX_PHOTO_BYTES) throw new Error('TOO_LARGE');
  return blob;
}
