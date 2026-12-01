const SPOTIFY_URL_REGEX =
  /^https?:\/\/open\.spotify\.com\/(?:intl-[a-z]{2}\/)?(track|playlist|album)\/([a-zA-Z0-9]+)/i;

export function parseSpotifyUrl(
  url: string
): { type: "track" | "playlist" | "album"; id: string } | null {
  const match = url.trim().match(SPOTIFY_URL_REGEX);
  if (!match) return null;
  return {
    type: match[1].toLowerCase() as "track" | "playlist" | "album",
    id: match[2],
  };
}

/**
 * Resolves a public Spotify track, playlist, or album URL into YouTube search queries
 * ("Title Artist") without needing a Spotify API key, using Spotify's public embed page.
 */
export async function resolveSpotifyQueries(
  url: string,
  maxTracks = 30
): Promise<{ title: string; queries: string[] } | null> {
  const parsed = parseSpotifyUrl(url);
  if (!parsed) return null;

  try {
    const embedUrl = `https://open.spotify.com/embed/${parsed.type}/${parsed.id}`;
    const res = await fetch(embedUrl, {
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36",
      },
      signal: AbortSignal.timeout(12_000),
    });

    if (res.ok) {
      const html = await res.text();
      const nextDataMatch = html.match(
        /<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/
      );
      if (nextDataMatch) {
        const json = JSON.parse(nextDataMatch[1]) as {
          props?: {
            pageProps?: {
              state?: {
                data?: {
                  entity?: {
                    name?: string;
                    title?: string;
                    artists?: Array<{ name?: string }>;
                    trackList?: Array<{ title?: string; subtitle?: string }>;
                  };
                };
              };
            };
          };
        };

        const entity = json.props?.pageProps?.state?.data?.entity;
        if (entity) {
          const title = entity.name || entity.title || "Spotify";

          if (parsed.type === "track") {
            const artistNames = (entity.artists ?? [])
              .map((a) => a.name)
              .filter(Boolean)
              .join(" ");
            const q = `${title} ${artistNames}`.trim();
            if (q) return { title, queries: [q] };
          }

          if (Array.isArray(entity.trackList) && entity.trackList.length > 0) {
            const queries = entity.trackList
              .slice(0, maxTracks)
              .map((t) => `${t.title ?? ""} ${t.subtitle ?? ""}`.trim())
              .filter(Boolean);
            if (queries.length > 0) {
              return { title, queries };
            }
          }
        }
      }
    }
  } catch (err) {
    console.warn("[Spotify] Embed parse failed, trying oEmbed:", err);
  }

  // Fallback for single tracks via public oEmbed
  if (parsed.type === "track") {
    try {
      const oembedRes = await fetch(
        `https://open.spotify.com/oembed?url=${encodeURIComponent(url)}`,
        { signal: AbortSignal.timeout(8_000) }
      );
      if (oembedRes.ok) {
        const data = (await oembedRes.json()) as { title?: string };
        if (data.title) {
          return { title: data.title, queries: [data.title] };
        }
      }
    } catch {
      // ignore
    }
  }

  return null;
}

/**
 * Fetches song lyrics from lrclib.net (100% free, no API key required).
 */
export async function fetchSongLyrics(
  query: string
): Promise<{ title: string; artist: string; lyrics: string } | null> {
  // Clean common YouTube title noise like "(Official Video)", "[Lyrics]", etc.
  const cleaned = query
    .replace(/\([^)]*(?:official|video|audio|lyrics|hd|4k|mv|remaster)[^)]*\)/gi, "")
    .replace(/\[[^\]]*(?:official|video|audio|lyrics|hd|4k|mv|remaster)[^\]]*\]/gi, "")
    .replace(/\s+/g, " ")
    .trim();

  if (!cleaned) return null;

  try {
    const res = await fetch(
      `https://lrclib.net/api/search?q=${encodeURIComponent(cleaned)}`,
      {
        headers: { "User-Agent": "JARVIS-Discord-Bot/1.0" },
        signal: AbortSignal.timeout(10_000),
      }
    );
    if (!res.ok) return null;

    const results = (await res.json()) as Array<{
      trackName?: string;
      artistName?: string;
      plainLyrics?: string;
    }>;

    const match = results.find((r) => r.plainLyrics && r.plainLyrics.trim().length > 0);
    if (!match || !match.plainLyrics) return null;

    return {
      title: match.trackName || cleaned,
      artist: match.artistName || "Unknown Artist",
      lyrics: match.plainLyrics.trim(),
    };
  } catch {
    return null;
  }
}
