/* Lyrica lyrics sources:
 *  - LiriQo (çoklu sağlayıcı: Apple Music, KuGou, QQ, NetEase, Kuwo, Migu, PetitLyrics, Unison, LRCLIB, YouTube Music)
 *  - AMLL TTML DB
 *  - LRCLIB (doğrudan)
 */
(function () {
  const Lyrica = (window.Lyrica = window.Lyrica || {});
  const { requestJSON, requestText, normalizeWords, detectSyncLevel, parseLyricText, num } = Lyrica.core;

  const LIRIQO_BASE = "https://api.liriqo-alfarrizi.my.id/v1";
  const CLIENT_ID_KEY = "ttml-lyrics:client-id";
  const AMLL_SEARCH = "https://amlldb.bikonoo.com/api/search-lyrics";
  const AMLL_CDN = "https://cdn.jsdelivr.net/gh/amll-dev/amll-ttml-db@main/";
  const AMLL_GH = "https://raw.githubusercontent.com/amll-dev/amll-ttml-db/main/";

  // Sabit istemci kimliği (bir kez üretilir, kalıcıdır).
  function clientId() {
    try {
      let id = localStorage.getItem(CLIENT_ID_KEY);
      if (!id || id.length < 8) {
        const rand = Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
        id = "lyrica-spicetify-" + rand;
        localStorage.setItem(CLIENT_ID_KEY, id);
      }
      return id;
    } catch {
      return "lyrica-spicetify-anonymous";
    }
  }

  const PROVIDER_MAP = [
    { key: "apple", name: "Apple Music", re: /^apple/i },
    { key: "kugou", name: "KuGou", re: /^kugou/i },
    { key: "qq", name: "QQ Music", re: /^qq/i },
    { key: "netease", name: "NetEase", re: /^netease/i },
    { key: "kuwo", name: "Kuwo", re: /^kuwo/i },
    { key: "migu", name: "Migu", re: /^migu/i },
    { key: "petitlyrics", name: "PetitLyrics", re: /^petit/i },
    { key: "unison", name: "Unison", re: /^unison/i },
    { key: "lrclib", name: "LRCLIB", re: /^lrclib/i },
    { key: "ytmusic", name: "YouTube Music", re: /^(ytm|youtube)/i },
    { key: "musixmatch", name: "Musixmatch", re: /^musixmatch/i },
  ];

  const PROVIDER_KEYS = PROVIDER_MAP.map((p) => p.key);

  function providerInfo(raw) {
    const value = String(raw || "");
    const hit = PROVIDER_MAP.find((p) => p.re.test(value));
    return hit || { key: value || "unknown", name: value || "Bilinmeyen" };
  }

  function lineSignature(lines) {
    const first = (lines || []).find((l) => l.text && l.text.trim());
    return first ? String(first.text).trim().slice(0, 24) : "";
  }

  function candidateId(platform, providerKey, syncLevel, lines) {
    return [platform, providerKey, syncLevel, (lines || []).length, lineSignature(lines)].join("|");
  }

  function normalizeTimedLines(timed) {
    const lines = [];
    for (const l of timed || []) {
      const words = normalizeWords(l.words || []);
      const text = String(l.text || "").replace(/\s+/g, " ").trim();
      if (!text && !words.length) continue;
      lines.push({
        text: text || words.map((w) => w.text).join("").trim(),
        begin: num(l.start),
        end: num(l.end),
        words,
        roman: l.roman || l.romanization || "",
        translation: l.translation || "",
        agent: l.agent || l.singer || "",
      });
    }
    return lines;
  }

  function fromLiriqoTrack(t) {
    if (!t) return null;
    const info = providerInfo(t.provider);
    let lines = normalizeTimedLines(t.timed);
    let syncLevel = t.syncLevel || "plain";
    if (!lines.length && t.plain) {
      lines = String(t.plain)
        .split(/\r?\n/)
        .map((x) => x.trim())
        .filter(Boolean)
        .map((x) => ({ text: x, begin: null, end: null, words: [], roman: "", translation: "", agent: "" }));
      syncLevel = "plain";
    }
    if (!lines.length) return null;
    if (syncLevel === "word" && !lines.some((l) => l.words.length)) syncLevel = "line";
    if (syncLevel === "character") syncLevel = detectSyncLevel(lines, "word");
    return {
      id: candidateId("liriqo", info.key, syncLevel, lines),
      platform: "liriqo",
      providerKey: info.key,
      providerName: t.upstreamProvider || info.name,
      syncLevel,
      lines,
      meta: {
        title: t.title || "",
        artist: t.artist || "",
        album: t.album || "",
        duration: num(t.duration),
        isrc: t.isrc || "",
        nativeWordTiming: !!t.nativeWordTiming,
        rawProvider: t.provider,
      },
    };
  }

  function providerEnabled(key, enabled) {
    return enabled[key] !== false;
  }

  async function liriqo(track, enabled = {}, signal) {
    if (!track || (!track.title && !track.id)) return [];
    const params = new URLSearchParams();
    params.set("full", "1");
    if (track.title) params.set("title", track.title);
    if (track.artist) params.set("artist", track.artist);
    if (track.album) params.set("album", track.album);
    if (track.duration) params.set("duration", String(Math.round(track.duration / 1000)));
    if (track.isrc) params.set("isrc", track.isrc);

    const data = await requestJSON(LIRIQO_BASE + "/lyrics?" + params.toString(), {
      signal,
      timeoutMs: 20000,
      retries: 1,
      headers: { "X-Client-ID": clientId() },
    });

    const tracks = Array.isArray(data?.tracks)
      ? data.tracks
      : data?.primary
      ? [data.primary]
      : [];
    const out = [];
    for (const t of tracks) {
      const cand = fromLiriqoTrack(t);
      if (!cand) continue;
      if (!providerEnabled(cand.providerKey, enabled)) continue;
      out.push(cand);
    }
    return out;
  }

  /* ---------------- AMLL TTML DB ---------------- */

  async function amllBestPath(track, signal) {
    if (track.id) {
      const direct = await fetchAmllTTML("spotify-lyrics/" + track.id + ".ttml", signal);
      if (direct) return { ttml: direct, title: track.title, artist: track.artist, album: track.album };
    }
    let results = [];
    try {
      if (track.id) {
        results = await requestJSON(AMLL_SEARCH, {
          method: "POST",
          body: JSON.stringify({ query: track.id, type: "id" }),
          signal,
          timeoutMs: 9000,
        });
      }
      if (!results?.length) {
        const q = [track.title, track.artist].filter(Boolean).join(" ");
        if (!q) return null;
        results = await requestJSON(AMLL_SEARCH, {
          method: "POST",
          body: JSON.stringify({ query: q, type: "all" }),
          signal,
          timeoutMs: 9000,
        });
      }
    } catch (e) {
      if (e.name === "AbortError") throw e;
      return null;
    }

    const best = pickAmll(results, track);
    if (!best || !best.file) return null;
    const ttml = await fetchAmllTTML((best.platform || "raw-lyrics") + "/" + best.file, signal);
    if (!ttml) return null;
    return { ttml, title: best.title, artist: best.artist, album: best.album };
  }

  function pickAmll(results, track) {
    const t = Lyrica.rank.normText(track.title);
    const a = Lyrica.rank.normText(track.artist);
    let best = null;
    let bestScore = -1;
    for (const r of results || []) {
      let score = 0;
      if (track.id && (r.spotifyIds || []).includes(track.id)) score += 1000;
      const rt = Lyrica.rank.normText(r.title);
      const ra = Lyrica.rank.normText(r.artist);
      if (rt && t && rt === t) score += 100;
      else if (rt && t && (rt.includes(t) || t.includes(rt))) score += 40;
      if (a && ra && (ra.includes(a) || a.includes(ra))) score += 30;
      if (score > bestScore) {
        bestScore = score;
        best = r;
      }
    }
    return bestScore >= 30 ? best : null;
  }

  async function fetchAmllTTML(path, signal) {
    for (const base of [AMLL_CDN, AMLL_GH]) {
      try {
        const text = await requestText(base + path, { signal, timeoutMs: 12000 });
        if (text && text.includes("<tt")) return text;
      } catch (e) {
        if (e.name === "AbortError") throw e;
      }
    }
    return null;
  }

  async function amll(track, signal) {
    const res = await amllBestPath(track, signal);
    if (!res) return [];
    let parsed;
    try {
      parsed = parseLyricText(res.ttml, "ttml");
    } catch {
      return [];
    }
    if (!parsed.lines.length) return [];
    const syncLevel = detectSyncLevel(parsed.lines);
    return [
      {
        id: candidateId("amll", "amll", syncLevel, parsed.lines),
        platform: "amll",
        providerKey: "amll",
        providerName: "AMLL TTML DB",
        syncLevel,
        lines: parsed.lines,
        credits: parsed.credits || null,
        meta: {
          title: res.title || track.title,
          artist: res.artist || track.artist,
          album: res.album || track.album,
          duration: Math.round((parsed.lines[parsed.lines.length - 1]?.end || 0) / 1000) || null,
          isrc: "",
        },
      },
    ];
  }

  /* ---------------- LRCLIB ---------------- */

  async function lrclib(track, signal) {
    if (!track.title) return [];
    const base = "https://lrclib.net/api";
    const qs = new URLSearchParams({ track_name: track.title, artist_name: track.artist || "" });
    if (track.album) qs.set("album_name", track.album);
    if (track.duration) qs.set("duration", String(Math.round(track.duration / 1000)));

    let hit = null;
    try {
      hit = await requestJSON(base + "/get?" + qs.toString(), { signal, timeoutMs: 10000, retries: 0 });
    } catch (e) {
      if (e.name === "AbortError") throw e;
      if (e.status !== 404) return [];
    }

    if (!hit) {
      try {
        const list = await requestJSON(base + "/search?" + qs.toString(), { signal, timeoutMs: 10000, retries: 0 });
        if (Array.isArray(list) && list.length) {
          const want = track.duration ? Math.round(track.duration / 1000) : 0;
          hit =
            list.find((x) => want && Math.abs(x.duration - want) <= 3) ||
            list[0];
        }
      } catch (e) {
        if (e.name === "AbortError") throw e;
        return [];
      }
    }
    if (!hit || hit.instrumental) return [];

    let lines = [];
    let syncLevel = "plain";
    if (hit.syncedLyrics) {
      const parsed = parseLyricText(hit.syncedLyrics, "lrc");
      lines = parsed.lines;
      syncLevel = parsed.syncLevel;
    }
    if (!lines.length && hit.plainLyrics) {
      const parsed = parseLyricText(hit.plainLyrics, "plain");
      lines = parsed.lines;
      syncLevel = "plain";
    }
    if (!lines.length) return [];

    return [
      {
        id: candidateId("lrclib", "lrclib", syncLevel, lines),
        platform: "lrclib",
        providerKey: "lrclib",
        providerName: "LRCLIB",
        syncLevel,
        lines,
        meta: {
          title: hit.trackName || track.title,
          artist: hit.artistName || track.artist,
          album: hit.albumName || track.album,
          duration: num(hit.duration),
          isrc: "",
        },
      },
    ];
  }

  Lyrica.sources = { liriqo, amll, lrclib, PROVIDER_MAP, PROVIDER_KEYS, providerInfo, candidateId, clientId };
})();
