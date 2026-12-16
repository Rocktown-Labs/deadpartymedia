import { env } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { loadMusicMediaObject, r2Put } from "../src/lib/r2";

describe("loadMusicMediaObject", () => {
  beforeEach(() => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
      throw new Error("Unexpected outbound request");
    });
  });
  afterEach(() => vi.restoreAllMocks());

  it("reads an uploaded flyer from R2 without fetching its public URL", async () => {
    const url = await r2Put(
      env,
      "uploads/user_1/events/images/Flyer 1.JPG",
      new TextEncoder().encode("flyer-bytes").buffer as ArrayBuffer,
      "image/jpeg",
    );
    const stored = await loadMusicMediaObject(env, url);
    expect(stored).not.toBeNull();
    expect(new TextDecoder().decode(stored!.data)).toBe("flyer-bytes");
    expect(stored!.mediaType).toBe("image/jpeg");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("infers the media type from the extension when R2 has none", async () => {
    await env.MUSIC_MEDIA.put("uploads/no-type.png", "png-bytes");
    const stored = await loadMusicMediaObject(
      env,
      `${env.WEB_APP_URL}/api/media/uploads/no-type.png`,
    );
    expect(stored?.mediaType).toBe("image/png");
  });

  it("returns null for other hosts and missing objects", async () => {
    expect(await loadMusicMediaObject(env, "https://images.example.test/flyer.jpg")).toBeNull();
    expect(
      await loadMusicMediaObject(env, `${env.WEB_APP_URL}/api/media/uploads/missing.jpg`),
    ).toBeNull();
  });
});
