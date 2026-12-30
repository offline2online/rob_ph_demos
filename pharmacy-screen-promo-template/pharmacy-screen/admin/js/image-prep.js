// An image picked for a location's own template, checked and made ready to send. Files up to 20 MB are accepted; what is
// sent is at most what one request may hold (config-api/src/own-templates.js MAX_UPLOAD_BYTES) and no larger than a
// screen can show, twice over. The server checks the content again and strips its metadata whatever is sent.

export const MAX_FILE_BYTES = 20 * 1024 * 1024;
const SEND_BYTES = 3.5 * 1024 * 1024;
const MAX_SIDE = 3840;

const NOT_IMAGE = 'This file is not a PNG, JPEG or WebP image. Choose another file.';

/** The image type of a file's first bytes, or null. The file's name and the type the browser gives it are not used. */
export function sniffImage(b) {
  const ascii = (from, to) => String.fromCharCode(...b.slice(from, to));
  if (b[0] === 0x89 && ascii(1, 4) === 'PNG') return 'image/png';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'image/webp';
  return null;
}

const mb = (n) => `${Math.ceil((n / 1024 / 1024) * 10) / 10} MB`;

/** What is wrong with a file before it is opened, or ''. */
export function fileProblem(size, head) {
  if (!size) return 'This file is empty. Choose another file.';
  if (!sniffImage(head)) return NOT_IMAGE;
  if (size > MAX_FILE_BYTES) return `This image is ${mb(size)}. Choose one up to 20 MB.`;
  return '';
}

function open(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file), im = new Image();
    im.onload = () => resolve({ im, close: () => URL.revokeObjectURL(url) });
    im.onerror = () => { URL.revokeObjectURL(url); reject(new Error('This image could not be opened. It may be damaged. Choose another file.')); };
    im.src = url;
  });
}

function draw(im, scale, type, quality) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(im.naturalWidth * scale));
  c.height = Math.max(1, Math.round(im.naturalHeight * scale));
  const x = c.getContext('2d');
  if (type === 'image/jpeg') { x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); } // JPEG has no transparency
  x.drawImage(im, 0, 0, c.width, c.height);
  return new Promise((resolve) => c.toBlob(resolve, type, quality));
}

/** The blob to send for `file`: the file itself when it is small enough, else a smaller copy. Rejects with a message.
 *  clear: what is transparent in it stays so whatever its size (a free design's image and logo), so it is never sent as a
 *  JPEG; a browser that can't write WebP sends a PNG. */
export async function prepareImage(file, { clear = false } = {}) {
  const head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  const problem = fileProblem(file.size, head);
  if (problem) throw new Error(problem);
  const { im, close } = await open(file);
  try {
    const side = Math.max(im.naturalWidth, im.naturalHeight);
    if (file.size <= SEND_BYTES && side <= MAX_SIDE) return file;
    const hasClear = sniffImage(head) !== 'image/jpeg';
    const jpeg = [['image/jpeg', 0.9], ['image/jpeg', 0.8]], webp = [['image/webp', 0.9]];
    const types = !hasClear ? jpeg : clear ? [...webp, ['image/webp', 0.75], ['image/png']] : [...webp, ...jpeg];
    for (let scale = Math.min(1, MAX_SIDE / side); scale > 0.05; scale *= 0.75) {
      for (const [type, quality] of types) {
        const blob = await draw(im, scale, type, quality);
        if (blob && blob.size && blob.size <= SEND_BYTES && blob.type === type) return blob;
      }
    }
    throw new Error('This image could not be made small enough to send. Choose a smaller one.');
  } finally { close(); }
}
