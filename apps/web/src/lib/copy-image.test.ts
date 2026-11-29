import { afterEach, expect, test, vi } from "vitest";
import {
  copyImage,
  enableOriginalImagePrefetch,
  prefetchOriginalImage,
} from "./copy-image";

const original =
  "/api/v1/attachments/0b42d6c9-4872-4be3-9d3e-b11da10f2ef0/original";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("copy reuses the prefetched original and clears it when the session ends", async () => {
  vi.useFakeTimers();
  const first = new Blob(["first image"], { type: "image/png" });
  const second = new Blob(["second image"], { type: "image/png" });
  const fetchImage = vi
    .fn()
    .mockResolvedValueOnce({ ok: true, blob: async () => first })
    .mockResolvedValueOnce({ ok: true, blob: async () => second });
  class Item {
    constructor(readonly data: Record<string, Promise<Blob>>) {}
  }
  const clipboard = {
    write: vi.fn(async ([item]: Item[]) => item.data["image/png"]),
  };
  vi.stubGlobal("fetch", fetchImage);
  vi.stubGlobal("ClipboardItem", Item);
  vi.stubGlobal("navigator", { clipboard });
  const dispose = enableOriginalImagePrefetch();
  try {
    prefetchOriginalImage(original, first.size);
    prefetchOriginalImage(original, first.size);
    await vi.advanceTimersByTimeAsync(120);
    await copyImage(original);
    expect(fetchImage).toHaveBeenCalledTimes(1);
    expect(await clipboard.write.mock.results[0].value).toBe(first);
  } finally {
    dispose();
  }
  const disposeNext = enableOriginalImagePrefetch();
  try {
    await copyImage(original);
    expect(fetchImage).toHaveBeenCalledTimes(2);
    expect(await clipboard.write.mock.results[1].value).toBe(second);
  } finally {
    disposeNext();
  }
});
