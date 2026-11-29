const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const CACHE_BYTES = 32 * 1024 * 1024;
const MAX_QUEUED = 16;

interface ImagePrefetch {
  cache: Map<string, Blob>;
  queue: Set<string>;
  bytes: number;
  controller: AbortController;
  active?: { url: string; blob: Promise<Blob> };
  timer?: number;
}

let prefetch: ImagePrefetch | undefined;

export function enableOriginalImagePrefetch() {
  const state: ImagePrefetch = {
    cache: new Map(),
    queue: new Set(),
    bytes: 0,
    controller: new AbortController(),
  };
  prefetch = state;
  return () => {
    window.clearTimeout(state.timer);
    state.controller.abort();
    state.cache.clear();
    state.queue.clear();
    if (prefetch === state) prefetch = undefined;
  };
}

async function imageBlob(url: string, init: RequestInit = {}) {
  const response = await fetch(url, { credentials: "same-origin", ...init });
  if (!response.ok) throw new Error("The image couldn't be loaded.");
  return response.blob();
}

function schedulePrefetch(state: ImagePrefetch) {
  if (state.active || state.timer !== undefined || !state.queue.size) return;
  state.timer = window.setTimeout(() => {
    state.timer = undefined;
    const url = state.queue.values().next().value;
    if (!url || state.controller.signal.aborted) return;
    state.queue.delete(url);
    const blob = imageBlob(url, {
      cache: "no-store",
      priority: "low",
      signal: state.controller.signal,
    });
    state.active = { url, blob };
    void blob
      .then((image) => {
        if (
          state.controller.signal.aborted ||
          image.size > MAX_IMAGE_BYTES ||
          !image.type.startsWith("image/")
        )
          return;
        for (const [key, entry] of state.cache) {
          if (state.bytes + image.size <= CACHE_BYTES) break;
          state.bytes -= entry.size;
          state.cache.delete(key);
        }
        state.cache.set(url, image);
        state.bytes += image.size;
      })
      .catch(() => {})
      .finally(() => {
        state.active = undefined;
        schedulePrefetch(state);
      });
  }, 120);
}

export function prefetchOriginalImage(url: string, size: number) {
  const state = prefetch;
  if (
    !state ||
    !/^\/api\/v1\/attachments\/[\da-f-]+\/original$/i.test(url) ||
    size <= 0 ||
    size > MAX_IMAGE_BYTES ||
    state.queue.size >= MAX_QUEUED ||
    state.cache.has(url) ||
    state.active?.url === url
  )
    return;
  state.queue.add(url);
  schedulePrefetch(state);
}

async function originalForCopy(url: string) {
  const state = prefetch;
  const cached = state?.cache.get(url);
  if (cached && state) {
    state.cache.delete(url);
    state.cache.set(url, cached);
    return cached;
  }
  state?.queue.delete(url);
  if (state?.active?.url === url) {
    try {
      return await state.active.blob;
    } catch (error) {
      if (state.controller.signal.aborted) throw error;
    }
  }
  return imageBlob(url);
}

/** Browsers only accept PNG images on the clipboard, so other formats are redrawn as PNG. */
async function pngFrom(url: string): Promise<Blob> {
  const blob = await originalForCopy(url);
  if (blob.type === "image/png") return blob;
  const bitmap = await createImageBitmap(blob);
  const canvas = document.createElement("canvas");
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  canvas.getContext("2d")?.drawImage(bitmap, 0, 0);
  bitmap.close();
  const png = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, "image/png"),
  );
  if (!png) throw new Error("The image couldn't be copied.");
  return png;
}

/**
 * Copies an image, with optional text beside it. The clipboard item is created right away
 * with a pending image, because Safari only allows writes during the click itself.
 */
export async function copyImage(url: string, text?: string) {
  if (typeof ClipboardItem === "undefined" || !navigator.clipboard?.write)
    throw new Error("This browser can't copy images.");
  const items: Record<string, Promise<Blob>> = { "image/png": pngFrom(url) };
  if (text)
    items["text/plain"] = Promise.resolve(
      new Blob([text], { type: "text/plain" }),
    );
  await navigator.clipboard.write([new ClipboardItem(items)]);
}
