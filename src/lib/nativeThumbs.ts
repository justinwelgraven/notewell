/**
 * iPhone app: small square thumbnails for the native note list. A note's own picture is stored as a full data URL
 * (lib/images.ts, thumb "nwimg:<id>"); the list gets a 120 px JPEG made from it once per session instead.
 */
import { IMAGE_THUMB_PREFIX, loadImage } from "./images";

const ready = new Map<string, string | null>();
const making = new Set<string>();
const queue: string[] = [];
let running = 0;
let onReady: () => void = () => {};

/** Called when new thumbnails are ready (App rebuilds the list rows). */
export function onNativeThumbs(fn: () => void) {
  onReady = fn;
}

/** The thumbnail to show for a note's `thumb`: a web image as is, a stored picture once its small copy is made. */
export function nativeThumb(thumb: string | null | undefined): string | null {
  if (!thumb) return null;
  if (/^https?:/.test(thumb)) return thumb;
  if (!thumb.startsWith(IMAGE_THUMB_PREFIX)) return null;
  const id = thumb.slice(IMAGE_THUMB_PREFIX.length);
  if (ready.has(id)) return ready.get(id) ?? null;
  if (!making.has(id)) {
    making.add(id);
    queue.push(id);
    pump();
  }
  return null;
}

function pump() {
  while (running < 3 && queue.length) {
    const id = queue.shift()!;
    running++;
    void shrink(id)
      .then((small) => ready.set(id, small))
      .catch(() => ready.set(id, null))
      .finally(() => {
        running--;
        making.delete(id);
        onReady();
        pump();
      });
  }
}

async function shrink(id: string): Promise<string | null> {
  const src = await loadImage(id);
  const img = new Image();
  img.src = src;
  await img.decode();
  const size = 120;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx || !img.naturalWidth) return null;
  // Cover: fill the square, cropping the longer side (like the list's scaledToFill).
  const scale = Math.max(size / img.naturalWidth, size / img.naturalHeight);
  const w = img.naturalWidth * scale;
  const h = img.naturalHeight * scale;
  ctx.drawImage(img, (size - w) / 2, (size - h) / 2, w, h);
  return canvas.toDataURL("image/jpeg", 0.72);
}
