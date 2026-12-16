import type { Bindings } from "../bindings";
export const r2Configured = (_env: Bindings) => true;
export async function r2Put(
  env: Bindings,
  key: string,
  body: ArrayBuffer | ReadableStream,
  contentType: string,
) {
  await env.MUSIC_MEDIA.put(key, body, { httpMetadata: { contentType } });
  const base = env.MUSIC_MEDIA_URL || `${env.WEB_APP_URL}/api/media`;
  return `${base.replace(/\/$/, "")}/${key.split("/").map(encodeURIComponent).join("/")}`;
}

/**
 * Maps a URL that points at our own music media (the public media URL, or
 * `/api/media/...` / `/media/...` on a trusted host) to its R2 key.
 */
export function extractMusicMediaKey(env: Bindings, imageUrl: string): string | null {
  if (env.MUSIC_MEDIA_URL) {
    const base = env.MUSIC_MEDIA_URL.replace(/\/$/, "");
    if (imageUrl.startsWith(`${base}/`)) {
      return imageUrl.slice(base.length + 1);
    }
  }
  try {
    const parsed = new URL(imageUrl);
    const knownHosts = new Set<string>();
    for (const candidate of [env.WEB_APP_URL, ...env.TRUSTED_ORIGINS.split(",")]) {
      const trimmed = candidate.trim();
      if (!trimmed) continue;
      try {
        knownHosts.add(new URL(trimmed).host);
      } catch {
        // Ignore malformed origins.
      }
    }
    if (!knownHosts.has(parsed.host)) return null;
    if (parsed.pathname.startsWith("/api/media/")) {
      return parsed.pathname.slice("/api/media/".length);
    }
    if (parsed.pathname.startsWith("/media/")) {
      return parsed.pathname.slice("/media/".length);
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Reads our own music media straight from R2. A Worker fetching its own zone's
 * public URL can fail (Cloudflare 522), so callers that need the bytes of an
 * uploaded file should use this instead of fetch(). Returns null for URLs that
 * are not ours or objects that do not exist.
 */
export async function loadMusicMediaObject(
  env: Bindings,
  url: string,
): Promise<{ data: Uint8Array; mediaType: string | undefined } | null> {
  const rawKey = extractMusicMediaKey(env, url);
  if (!rawKey) return null;
  let decodedKey = rawKey;
  try {
    decodedKey = decodeURIComponent(rawKey);
  } catch {
    // Keep the raw key when it is not valid percent-encoding.
  }
  const object =
    (await env.MUSIC_MEDIA.get(decodedKey)) ??
    (decodedKey !== rawKey ? await env.MUSIC_MEDIA.get(rawKey) : null);
  if (!object) return null;
  const mediaType = (
    object.httpMetadata?.contentType?.split(";")[0]?.trim().toLowerCase() ||
    inferMediaTypeFromKey(decodedKey)
  )?.replace("image/jpg", "image/jpeg");
  return { data: new Uint8Array(await object.arrayBuffer()), mediaType };
}

const EXTENSION_MEDIA_TYPES: Record<string, string> = {
  avif: "image/avif",
  gif: "image/gif",
  jpeg: "image/jpeg",
  jpg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
};

export function inferMediaTypeFromKey(key: string): string | undefined {
  const extension = key.split(".").pop()?.toLowerCase() ?? "";
  return EXTENSION_MEDIA_TYPES[extension];
}
