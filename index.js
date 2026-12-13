/* Lyrica Lyrics - Spicetify custom app
 * Çoklu sağlayıcılı lirik motoru: LiriQo (Apple Music, KuGou, QQ, NetEase, Kuwo,
 * Migu, PetitLyrics, Unison, LRCLIB, YouTube Music), AMLL TTML DB ve LRCLIB.
 * Adaylar doğruluk + senkron kalitesine göre sıralanır; kullanıcı kaynağı değiştirebilir.
 */
const React = Spicetify.React;
const { useState, useEffect, useMemo, useRef } = React;
const h = React.createElement;

const STORE_PREFIX = "ttml-lyrics:manual:";
const SIDE_KEY = "ttml-lyrics:side";
const SETTINGS_KEY = "ttml-lyrics:settings";
const IDB_NAME = "ttml-lyrics-bg";
const IDB_STORE = "media";

const DEFAULT_SETTINGS = {
  bg: "cover", // cover | photo | video | artist
  blur: 58,
  dim: 0.55,
  flow: true,
  // Lirik ayarları
  lyricsSize: 115,
  rendererVisualStyle: "spring", // spring | bloom
  fadeAwayPreviousLines: true,
  joinSplitWords: "all", // all | off | steadily | held
  keepSyllablePace: true,
  romanization: "under_each_line", // under_each_line | replace
  highlightOnHover: true,
  duetLinePadding: true,
  creditsFollowLastSinger: true,
  pinnedCredits: "off", // off | no_writers | full
  // Lirik sağlayıcıları (false = kapalı)
  providers: {
    apple: true,
    kugou: true,
    qq: true,
    netease: true,
    kuwo: true,
    migu: true,
    petitlyrics: true,
    unison: true,
    lrclib: true,
    ytmusic: true,
    musixmatch: true,
    amll: true,
  },
};

const JOIN_MODES = ["all", "off", "steadily", "held"];
const SYNC_LABELS = { syllable: "hece", word: "kelime", character: "karakter", line: "satır", plain: "düz" };

function clampNumber(value, fallback, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

// Kayıtlı ayarları doğrular; eksik/geçersiz değerlerde varsayılana döner.
function sanitizeSettings(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  const s = { ...DEFAULT_SETTINGS, ...src };
  const bool = (key) => {
    s[key] = typeof src[key] === "boolean" ? src[key] : DEFAULT_SETTINGS[key];
  };
  s.blur = clampNumber(s.blur, DEFAULT_SETTINGS.blur, 0, 120);
  s.dim = clampNumber(s.dim, DEFAULT_SETTINGS.dim, 0, 0.9);
  s.lyricsSize = Math.round(clampNumber(s.lyricsSize, DEFAULT_SETTINGS.lyricsSize, 60, 200));
  s.bg = ["cover", "photo", "video", "artist"].includes(s.bg) ? s.bg : DEFAULT_SETTINGS.bg;
  s.rendererVisualStyle = s.rendererVisualStyle === "bloom" ? "bloom" : "spring";
  s.romanization = s.romanization === "replace" ? "replace" : "under_each_line";
  s.joinSplitWords = JOIN_MODES.includes(s.joinSplitWords) ? s.joinSplitWords : DEFAULT_SETTINGS.joinSplitWords;
  s.pinnedCredits = ["no_writers", "full"].includes(s.pinnedCredits) ? s.pinnedCredits : "off";
  // Sağlayıcı anahtarları: eksikse açık kabul edilir, yalnızca false kapatır.
  const providers = {};
  const rawProviders = src.providers && typeof src.providers === "object" ? src.providers : {};
  for (const key of Object.keys(DEFAULT_SETTINGS.providers)) {
    providers[key] = rawProviders[key] === false ? false : true;
  }
  s.providers = providers;
  ["flow", "fadeAwayPreviousLines", "keepSyllablePace", "highlightOnHover", "duetLinePadding", "creditsFollowLastSinger"].forEach(
    bool
  );
  return s;
}

function loadSettings() {
  try {
    return sanitizeSettings(JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}"));
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

function saveSettings(s) {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(s));
  } catch {}
}

// Arka plan fotoğraf/video dosyaları IndexedDB'de tutulur (localStorage boyutu yetmez).
function idbOpen() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(IDB_STORE)) req.result.createObjectStore(IDB_STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbSet(key, blob) {
  const db = await idbOpen();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, "readwrite");
    tx.objectStore(IDB_STORE).put(blob, key);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}

async function idbGet(key) {
  const db = await idbOpen();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, "readonly");
    const req = tx.objectStore(IDB_STORE).get(key);
    req.onsuccess = () => {
      db.close();
      resolve(req.result || null);
    };
    req.onerror = () => {
      db.close();
      reject(req.error);
    };
  });
}

function getTrack() {
  const item = Spicetify.Player?.data?.item;
  if (!item) return null;
  const uri = item.uri || "";
  const id = uri.startsWith("spotify:track:") ? uri.split(":")[2] : null;
  const images = (item.album?.images || item.images || [])
    .slice()
    .sort((a, b) => Number(b.width || b.label || 0) - Number(a.width || a.label || 0));
  const cover = images[0]?.url || item.metadata?.image_xlarge_url || item.metadata?.image_large_url || "";
  const meta = item.metadata || {};
  const isrc =
    item.isrc ||
    meta.isrc ||
    meta.isrc_code ||
    meta.track_isrc ||
    Object.keys(meta)
      .filter((k) => /(^|_)isrc$/i.test(k))
      .map((k) => meta[k])
      .find(Boolean) ||
    "";
  return {
    uri,
    id,
    title: item.name || item.metadata?.title || "",
    artistUri: item.artists?.[0]?.uri || item.metadata?.artist_uri || "",
    artist:
      (item.artists || []).map((a) => a.name).filter(Boolean).join(", ") ||
      item.metadata?.artist_name ||
      "",
    album: item.album?.name || item.metadata?.album_title || "",
    cover,
    year: String(item.album?.release_date || item.metadata?.album_date || "").slice(0, 4),
    duration: item.duration?.milliseconds || Number(item.metadata?.duration_ms) || 0,
    isrc: String(isrc || ""),
  };
}

// Sanatçı arka plan görseli: önce şarkı meta'sındaki canvas avatarı, sonra Spotify artist API.
async function fetchArtistImage(track) {
  const meta = Spicetify.Player?.data?.item?.metadata || {};
  if (meta["canvas.artist.avatar"]) return meta["canvas.artist.avatar"];
  const id = (track.artistUri || "").split(":").pop();
  if (!id) return "";
  try {
    const api = Spicetify.Platform?.ArtistAPI?.getArtist;
    if (api) {
      const a = await api(track.artistUri);
      const url =
        a?.visuals?.headerImage?.sources?.[0]?.url ||
        a?.images?.[0]?.url ||
        a?.visuals?.avatarImage?.sources?.[0]?.url;
      if (url) return url;
    }
  } catch {}
  try {
    const a = await Spicetify.CosmosAsync?.get?.("https://api.spotify.com/v1/artists/" + id);
    if (a?.images?.[0]?.url) return a.images[0].url;
  } catch {}
  return "";
}

function readManual(uri) {
  try {
    const raw = localStorage.getItem(STORE_PREFIX + uri);
    if (!raw) return null;
    const data = JSON.parse(raw);
    return data?.ttml || null;
  } catch {
    return null;
  }
}

function fmt(ms) {
  if (!ms || !Number.isFinite(ms)) return "0:00";
  const s = Math.max(0, Math.floor(ms / 1000));
  return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
}

/* ---------- Kelime birleştirme (Join Split Words) ---------- */

const JOIN = {
  gapTolerance: 60, // ms; heceler arasında boşluk sayılmama eşiği
  paceRatio: 2.3, // "düzenli tempo" için en uzun/en kısa hece oranı
  heldMin: 650, // "Held Words" için toplam minimum süre (ms)
};

// Boşlukla ayrılmayan ardışık heceleri grupla.
function splitGroups(words) {
  const groups = [];
  for (const w of words || []) {
    const last = groups[groups.length - 1];
    if (last && !/^\s/.test(w.text)) last.push(w);
    else groups.push([w]);
  }
  return groups;
}

function groupStats(parts) {
  let total = 0;
  let maxPart = 0;
  let minPart = Infinity;
  let gap = 0;
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    const dur = p.begin != null && p.end != null ? Math.max(0, p.end - p.begin) : 0;
    total += dur;
    if (dur) {
      maxPart = Math.max(maxPart, dur);
      minPart = Math.min(minPart, dur);
    }
    if (i > 0 && parts[i - 1].end != null && p.begin != null) {
      gap = Math.max(gap, p.begin - parts[i - 1].end);
    }
  }
  return { total, maxPart, minPart: Number.isFinite(minPart) ? minPart : 0, gap };
}

function shouldJoin(parts, mode) {
  if (mode === "off" || parts.length < 2) return false;
  if (mode === "all") return true;
  const { total, maxPart, minPart, gap } = groupStats(parts);
  if (mode === "steadily") {
    const even = minPart > 0 && maxPart / minPart <= JOIN.paceRatio;
    return gap <= JOIN.gapTolerance && even;
  }
  return total >= JOIN.heldMin;
}

function buildWords(words, mode) {
  const out = [];
  for (const parts of splitGroups(words)) {
    if (!shouldJoin(parts, mode)) {
      out.push(...parts);
      continue;
    }
    const first = parts[0];
    const last = parts[parts.length - 1];
    out.push({
      text: parts.map((p) => p.text).join(""),
      begin: first.begin,
      end: last.end,
      parts,
      joined: true,
    });
  }
  return out;
}

// Kelimenin dolgu oranı. keepPace açıkken birleşik kelime, hece sürelerine
// göre harf harf dolar (uzun hece yavaş, kısa hece hızlı).
function wordFill(word, pos, keepPace) {
  const timed = word.begin != null && word.end != null && word.end > word.begin;
  if (!timed) return word.begin != null && pos >= word.begin ? 1 : 1;
  const frac = pos <= word.begin ? 0 : pos >= word.end ? 1 : (pos - word.begin) / (word.end - word.begin);
  if (!keepPace || !word.joined || !word.parts || word.parts.length < 2) return frac;

  let totalChars = 0;
  let filledChars = 0;
  for (const p of word.parts) {
    const len = Array.from(p.text).length || 1;
    totalChars += len;
    const partTimed = p.begin != null && p.end != null && p.end > p.begin;
    if (!partTimed) {
      if (p.begin != null && pos >= p.begin) filledChars += len;
      continue;
    }
    const f = pos <= p.begin ? 0 : pos >= p.end ? 1 : (pos - p.begin) / (p.end - p.begin);
    filledChars += len * f;
  }
  return totalChars ? filledChars / totalChars : frac;
}

function lineFill(line, pos) {
  if (line.begin == null || line.end == null || line.end <= line.begin) {
    return line.begin != null && pos >= line.begin ? 1 : 0;
  }
  if (pos <= line.begin) return 0;
  if (pos >= line.end) return 1;
  return (pos - line.begin) / (line.end - line.begin);
}

const ICONS = {
  heart: [{ d: "M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 1 0-7.78 7.78L12 21.23l8.84-8.84a5.5 5.5 0 0 0 0-7.78Z" }],
  heartFilled: [{ d: "M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 1 0-7.78 7.78L12 21.23l8.84-8.84a5.5 5.5 0 0 0 0-7.78Z", fill: true }],
  play: [{ d: "M8 5.14v13.72L19 12z", fill: true }],
  pause: [{ d: "M7 5h3.2v14H7z", fill: true }, { d: "M13.8 5H17v14h-3.2z", fill: true }],
  prev: [{ d: "M19 20 9 12l10-8z", fill: true }, { d: "M5 19V5" }],
  next: [{ d: "M5 4l10 8-10 8z", fill: true }, { d: "M19 5v14" }],
  shuffle: [
    { d: "M2 18h1.4c1.3 0 2.5-.6 3.3-1.7l6.1-8.6c.8-1.1 2-1.7 3.3-1.7H22" },
    { d: "m18 2 4 4-4 4" },
    { d: "M2 6h1.9c1.5 0 2.9.9 3.6 2.2" },
    { d: "M22 18h-5.9c-1.3 0-2.6-.7-3.3-1.8l-.5-.8" },
    { d: "m18 14 4 4-4 4" },
  ],
  repeat: [
    { d: "m17 2 4 4-4 4" },
    { d: "M3 11v-1a4 4 0 0 1 4-4h14" },
    { d: "m7 22-4-4 4-4" },
    { d: "M21 13v1a4 4 0 0 1-4 4H3" },
  ],
  repeat1: [
    { d: "m17 2 4 4-4 4" },
    { d: "M3 11v-1a4 4 0 0 1 4-4h14" },
    { d: "m7 22-4-4 4-4" },
    { d: "M21 13v1a4 4 0 0 1-4 4H3" },
    { d: "M11 10h1v4" },
  ],
  volume: [
    { d: "M11 5 6 9H2v6h4l5 4z", fill: true },
    { d: "M15.5 8.5a5 5 0 0 1 0 7" },
    { d: "M18.5 5.5a9 9 0 0 1 0 13" },
  ],
  volumeMute: [
    { d: "M11 5 6 9H2v6h4l5 4z", fill: true },
    { d: "M22 9l-6 6" },
    { d: "M16 9l6 6" },
  ],
  close: [{ d: "M18 6 6 18M6 6l12 12" }],
  swap: [
    { d: "M8 3 4 7l4 4" },
    { d: "M4 7h16" },
    { d: "M16 21l4-4-4-4" },
    { d: "M20 17H4" },
  ],
  expand: [
    { d: "M8 3H5a2 2 0 0 0-2 2v3" },
    { d: "M16 3h3a2 2 0 0 1 2 2v3" },
    { d: "M8 21H5a2 2 0 0 1-2-2v-3" },
    { d: "M16 21h3a2 2 0 0 0 2-2v-3" },
  ],
  collapse: [
    { d: "M8 3v3a2 2 0 0 1-2 2H3" },
    { d: "M16 3v3a2 2 0 0 0 2 2h3" },
    { d: "M8 21v-3a2 2 0 0 0-2-2H3" },
    { d: "M16 21v-3a2 2 0 0 1 2-2h3" },
  ],
  scroll: [{ d: "M12 4v14M6 12l6 6 6-6" }],
  music: [{ d: "M13 3v12.55A4 4 0 1 0 15 19V8h5V3z", fill: true }],
  settings: [
    { d: "M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Z" },
    { d: "M19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.7 1.7 0 0 0-1.87-.34 1.7 1.7 0 0 0-1.03 1.56V21a2 2 0 1 1-4 0v-.09A1.7 1.7 0 0 0 8.9 19.3a1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.7 1.7 0 0 0 4.6 15a1.7 1.7 0 0 0-1.56-1.03H3a2 2 0 1 1 0-4h.09A1.7 1.7 0 0 0 4.7 8.9a1.7 1.7 0 0 0-.34-1.87l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.7 1.7 0 0 0 9 4.6a1.7 1.7 0 0 0 1.03-1.56V3a2 2 0 1 1 4 0v.09A1.7 1.7 0 0 0 15 4.7a1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.7 1.7 0 0 0 19.4 9v.09A1.7 1.7 0 0 0 21 10.03H21a2 2 0 1 1 0 4h-.09A1.7 1.7 0 0 0 19.4 15Z" },
  ],
  image: [
    { d: "M4 4h16v16H4z" },
    { d: "m4 16 5-5 4 4 3-3 4 4" },
    { d: "M15.5 8.5h.01" },
  ],
  video: [
    { d: "m22 8-6 4 6 4V8Z" },
    { d: "M2 6h14v12H2z" },
  ],
  user: [
    { d: "M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" },
    { d: "M12 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z" },
  ],
  check: [{ d: "M20 6 9 17l-5-5" }],
  chevron: [{ d: "m6 9 6 6 6-6" }],
  search: [
    { d: "M11 3a8 8 0 1 0 0 16 8 8 0 0 0 0-16Z" },
    { d: "m21 21-4.3-4.3" },
  ],
};

function Icon({ name, size = 20 }) {
  return h(
    "svg",
    { viewBox: "0 0 24 24", width: size, height: size, className: "ttml-icon", "aria-hidden": "true" },
    (ICONS[name] || []).map((p, i) =>
      h("path", {
        key: i,
        d: p.d,
        fill: p.fill ? "currentColor" : "none",
        stroke: p.fill ? "none" : "currentColor",
        strokeWidth: 1.8,
        strokeLinecap: "round",
        strokeLinejoin: "round",
      })
    )
  );
}

function Progress({ pos, duration, onSeek }) {
  const ref = useRef(null);
  const pct = duration > 0 ? Math.max(0, Math.min(100, (pos / duration) * 100)) : 0;
  const seek = (e) => {
    if (!duration || !ref.current) return;
    const r = ref.current.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
    onSeek(Math.round(ratio * duration));
  };
  return h(
    "div",
    {
      className: "ttml-progress",
      ref,
      onClick: seek,
      role: "slider",
      "aria-label": "Şarkı konumu",
      "aria-valuemin": 0,
      "aria-valuemax": duration || 0,
      "aria-valuenow": Math.round(pos),
    },
    h("div", { className: "ttml-progress-fill", style: { width: pct + "%" } }),
    h("div", { className: "ttml-progress-thumb", style: { left: pct + "%" } })
  );
}

function Artwork({ track, className }) {
  if (track?.cover) return h("img", { className, src: track.cover, alt: "" });
  return h("div", { className: className + " ttml-art-empty" }, h(Icon, { name: "music", size: 64 }));
}

function LyricsView({ lines, pos, autoScroll, className, onSeek, settings, credits, mode }) {
  const activeRef = useRef(null);
  const s = settings || DEFAULT_SETTINGS;
  const fs = mode === "fs";

  const activeIndex = useMemo(() => {
    let idx = -1;
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].begin != null && lines[i].begin <= pos) idx = i;
      else if (lines[i].begin != null && lines[i].begin > pos) break;
    }
    return idx;
  }, [lines, pos]);

  // Duet: ilk söyleyen sol, ikinci söyleyen sağ sütun.
  const duet = useMemo(() => {
    const order = [];
    for (const line of lines) {
      if (line.agent && !order.includes(line.agent)) order.push(line.agent);
    }
    return { size: order.length, left: order[0] || "", right: order[1] || "" };
  }, [lines]);

  const lastAgent = useMemo(() => {
    for (let i = lines.length - 1; i >= 0; i--) if (lines[i].agent) return lines[i].agent;
    return "";
  }, [lines]);

  const wordsByLine = useMemo(
    () => lines.map((line) => buildWords(line.words, s.joinSplitWords)),
    [lines, s.joinSplitWords]
  );

  useEffect(() => {
    if (autoScroll && activeRef.current) {
      activeRef.current.scrollIntoView({ block: "center", behavior: "smooth" });
    }
  }, [activeIndex, autoScroll]);

  const duetOn = !!s.duetLinePadding && duet.size >= 2;
  const fadeOn = fs && !!s.fadeAwayPreviousLines;
  const bloom = s.rendererVisualStyle === "bloom";

  const alignRight = !!s.creditsFollowLastSinger && duet.size >= 2 && lastAgent === duet.right;

  const creditRows = (opts) => {
    const rows = [];
    if (opts.source && credits?.source) rows.push({ key: "source", text: credits.source });
    if (opts.provider && credits?.provider) {
      rows.push({ key: "provider", text: "TTML: @" + credits.provider + " · AMLL TTML DB" });
    }
    if (opts.writers && credits?.writers?.length) {
      rows.push({ key: "writers", text: "Söz yazarları: " + credits.writers.join(", ") });
    }
    return rows;
  };

  const creditsBlock = (opts, pinned) => {
    const rows = creditRows(opts);
    if (!rows.length) return null;
    return h(
      "div",
      {
        className:
          "ttml-credits" + (pinned ? " ttml-credits-pinned" : "") + (alignRight ? " ttml-credits-right" : ""),
      },
      rows.map((row) => h("div", { key: row.key, className: "ttml-credit ttml-credit-" + row.key }, row.text))
    );
  };

  const gradient = (frac) =>
    `linear-gradient(90deg, var(--ttml-word-fill-color, #fff) ${(frac * 100).toFixed(2)}%, transparent ${(
      frac * 100
    ).toFixed(2)}%)`;

  const renderWord = (w, j) => {
    const fill = wordFill(w, pos, s.keepSyllablePace);
    const now = fill > 0 && fill < 1;
    return h(
      "span",
      {
        key: j,
        className: "ttml-word" + (now ? " ttml-word-now" : "") + (fill >= 1 ? " ttml-word-sung" : ""),
        style: { "--i": j },
        onClick:
          w.begin != null
            ? (e) => {
                e.stopPropagation();
                onSeek(w.begin);
              }
            : undefined,
      },
      w.text,
      h(
        "span",
        { className: "ttml-word-fill", style: { backgroundImage: gradient(fill) }, "aria-hidden": "true" },
        w.text
      )
    );
  };

  const renderLine = (line, i) => {
    const isActive = i === activeIndex;
    const words = wordsByLine[i] || [];
    const hasWords = line.words.some((w) => w.begin != null && w.end != null);
    const roman = line.roman || "";
    const replaceRoman = !!roman && s.romanization === "replace";

    let duetClass = "";
    if (duetOn) {
      if (line.agent === duet.right) duetClass = " ttml-duet-right";
      else if (line.agent === duet.left) duetClass = " ttml-duet-left";
    }

    let content;
    if (replaceRoman) {
      content = h(
        "span",
        { className: "ttml-line-roman" },
        roman,
        isActive
          ? h(
              "span",
              {
                className: "ttml-word-fill",
                style: { backgroundImage: gradient(lineFill(line, pos)) },
                "aria-hidden": "true",
              },
              roman
            )
          : null
      );
    } else if (hasWords && isActive) {
      content = words.map(renderWord);
    } else {
      content = line.text;
    }

    return h(
      "div",
      {
        key: i,
        ref: isActive ? activeRef : null,
        className:
          "ttml-line" +
          (isActive ? " ttml-line-active" : "") +
          (isActive && s.flow ? " ttml-line-flow" : "") +
          (fadeOn && i < activeIndex ? " ttml-line-sung" : "") +
          (roman ? " ttml-line-has-roman" : "") +
          duetClass,
        onClick: line.begin != null ? () => onSeek(line.begin) : undefined,
        role: line.begin != null ? "button" : undefined,
        title: line.begin != null ? "Buraya atla" : undefined,
      },
      content,
      roman && !replaceRoman ? h("div", { className: "ttml-roman" }, roman) : null
    );
  };

  const pinnedMode = s.pinnedCredits;
  const flowCredits =
    pinnedMode === "off"
      ? creditsBlock({ source: true, provider: true, writers: true }, false)
      : pinnedMode === "no_writers"
      ? creditsBlock({ source: false, provider: false, writers: true }, false)
      : null;
  const pinnedCredits =
    pinnedMode === "no_writers"
      ? creditsBlock({ source: true, provider: true, writers: false }, true)
      : pinnedMode === "full"
      ? creditsBlock({ source: true, provider: true, writers: true }, true)
      : null;

  return h(
    "div",
    {
      className: "ttml-lyrics-wrap" + (fs ? " ttml-lyrics-wrap-fs" : ""),
      style: { "--ttml-scale": (s.lyricsSize / 100).toFixed(3) },
    },
    h(
      "div",
      {
        className:
          "ttml-lyrics" +
          (className ? " " + className : "") +
          (bloom ? " ttml-style-bloom" : "") +
          (s.highlightOnHover ? " ttml-hover-on" : "") +
          (fadeOn ? " ttml-fade-on" : ""),
      },
      lines.map(renderLine),
      flowCredits
    ),
    pinnedCredits
  );
}

function SettingsPanel({ settings, onChange, onClose, media, onPick, onClearMedia }) {
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();

  const set = (key, value) => onChange({ [key]: value });

  const toggleControl = (key) =>
    h(
      "label",
      { className: "ttml-switch" },
      h("input", {
        type: "checkbox",
        checked: !!settings[key],
        onChange: (e) => set(key, e.target.checked),
        "aria-label": key,
      }),
      h("span", { className: "ttml-switch-track" }, h("span", { className: "ttml-switch-knob" }))
    );

  // Sağlayıcı açma/kapama: providers nesnesini bütün olarak gönderir.
  const providerToggle = (key) =>
    h(
      "label",
      { className: "ttml-switch" },
      h("input", {
        type: "checkbox",
        checked: settings.providers?.[key] !== false,
        onChange: (e) =>
          onChange({ providers: { ...(settings.providers || {}), [key]: !!e.target.checked } }),
        "aria-label": "provider " + key,
      }),
      h("span", { className: "ttml-switch-track" }, h("span", { className: "ttml-switch-knob" }))
    );

  const sliderControl = (key, min, max, step, format) =>
    h(
      "div",
      { className: "ttml-set-slider" },
      h("input", {
        type: "range",
        min,
        max,
        step,
        value: settings[key],
        className: "ttml-range",
        onChange: (e) => set(key, Number(e.target.value)),
        "aria-label": key,
      }),
      h("span", { className: "ttml-set-value" }, format ? format(settings[key]) : String(settings[key]))
    );

  const segControl = (key, options) =>
    h(
      "div",
      { className: "ttml-seg", role: "group" },
      options.map((o) =>
        h(
          "button",
          {
            key: o.value,
            className: "ttml-seg-btn" + (settings[key] === o.value ? " ttml-seg-active" : ""),
            onClick: () => set(key, o.value),
            "aria-pressed": settings[key] === o.value,
          },
          o.label
        )
      )
    );

  const selectControl = (key, options) =>
    h(
      "div",
      { className: "ttml-select-wrap" },
      h(
        "select",
        {
          className: "ttml-select",
          value: settings[key],
          onChange: (e) => set(key, e.target.value),
          "aria-label": key,
        },
        options.map((o) => h("option", { key: o.value, value: o.value }, o.label))
      ),
      h(Icon, { name: "chevron", size: 16 })
    );

  const row = (label, desc, control) =>
    h(
      "div",
      { className: "ttml-set-row" },
      h(
        "div",
        { className: "ttml-set-label" },
        h("span", { className: "ttml-set-name" }, label),
        desc ? h("span", { className: "ttml-set-hint" }, desc) : null
      ),
      h("div", { className: "ttml-set-control" }, control)
    );

  const bgOptions = [
    { key: "cover", icon: "music", label: "Kapak" },
    { key: "photo", icon: "image", label: "Fotoğraf" },
    { key: "video", icon: "video", label: "Video" },
    { key: "artist", icon: "user", label: "Sanatçı" },
  ];

  const mediaRow = (kind, label, accept, desc) => ({
    label,
    desc,
    keywords: kind === "image" ? "fotoğraf image dosya arka plan" : "video mp4 dosya arka plan",
    control: () =>
      h(
        "div",
        { className: "ttml-set-file" },
        h(
          "label",
          { className: "ttml-btn ttml-btn-small" },
          media[kind] ? "Değiştir" : kind === "image" ? "Fotoğraf seç" : "MP4 seç",
          h("input", {
            type: "file",
            accept,
            style: { display: "none" },
            onChange: (e) => onPick(kind, e.target.files?.[0]),
          })
        ),
        media[kind]
          ? h("button", { className: "ttml-btn ttml-btn-small", onClick: () => onClearMedia(kind) }, "Kaldır")
          : h("span", { className: "ttml-set-hint" }, "Henüz dosya yok")
      ),
  });

  const sourceItems = Lyrica.sources.PROVIDER_MAP.map((p) => ({
    label: p.name,
    desc:
      p.key === "lrclib"
        ? "LiriQo + doğrudan LRCLIB API."
        : "LiriQo çoklu sağlayıcı aramasında " + p.name + " sonuçları.",
    keywords: "sağlayıcı provider kaynak " + p.name.toLowerCase() + " " + p.key,
    control: () => providerToggle(p.key),
  }));
  sourceItems.push({
    label: "AMLL TTML DB",
    desc: "AMLL TTML veritabanından ek TTML araması.",
    keywords: "sağlayıcı provider kaynak amll ttml",
    control: () => providerToggle("amll"),
  });

  const groups = [
    {
      title: "Metin",
      items: [
        {
          label: "Söz boyutu",
          desc: "Lirik yazılarının büyüklüğü.",
          keywords: "lyrics size yazı boyut font",
          control: () => sliderControl("lyricsSize", 60, 200, 1, (v) => v + "%"),
        },
      ],
    },
    {
      title: "Stil",
      items: [
        {
          label: "Görsel stil",
          desc: "Spring varsayılan lirik stili, Bloom alternatif görünüm.",
          keywords: "renderer visual style spring bloom görsel stil",
          control: () =>
            segControl("rendererVisualStyle", [
              { value: "spring", label: "Spring" },
              { value: "bloom", label: "Bloom" },
            ]),
        },
        {
          label: "Önceki satırları soldur",
          desc: "Söylenmiş satırlar tam ekranda gizlenir.",
          keywords: "fade away previous lines önceki satır soldur",
          control: () => toggleControl("fadeAwayPreviousLines"),
        },
        {
          label: "Bölünmüş kelimeleri birleştir",
          desc: "Hece hece söylenen kelimeleri tek kelime olarak gösterir.",
          keywords: "join split words hece kelime birleştir steadily held tüm",
          control: () =>
            selectControl("joinSplitWords", [
              { value: "all", label: "Tüm kelimeler" },
              { value: "off", label: "Kapalı" },
              { value: "steadily", label: "Düzenli söylenen" },
              { value: "held", label: "Uzun söylenen" },
            ]),
        },
        {
          label: "Hece temposunu koru",
          desc: "Birleşik kelime, hece sürelerine göre harf harf dolar.",
          keywords: "keep syllable pace hece tempo",
          control: () => toggleControl("keepSyllablePace"),
        },
        {
          label: "Söz akış animasyonu",
          desc: "Satırlar soldan sağa akarak gelir.",
          keywords: "flow animasyon akış",
          control: () => toggleControl("flow"),
        },
        {
          label: "Satır vurgusu",
          desc: "Fareyle üzerine gelince satırın arkasında yumuşak kutu.",
          keywords: "highlight on hover vurgu hover",
          control: () => toggleControl("highlightOnHover"),
        },
      ],
    },
    {
      title: "Satırlar",
      items: [
        {
          label: "Romanizasyon",
          desc: "Satırın altında göster veya satırın yerine koy.",
          keywords: "romanization romanizasyon",
          control: () =>
            segControl("romanization", [
              { value: "under_each_line", label: "Satır altında" },
              { value: "replace", label: "Satırın yerine" },
            ]),
        },
        {
          label: "Duet girintisi",
          desc: "Duet satırlarını iki sütun gibi hizalar.",
          keywords: "duet line padding duet girinti",
          control: () => toggleControl("duetLinePadding"),
        },
        {
          label: "Krediler son şarkıcıyı izlesin",
          desc: "Şarkı sağdaki duet satırıyla biterse krediler sağa hizalanır.",
          keywords: "credits follow last singer kredi şarkıcı",
          control: () => toggleControl("creditsFollowLastSinger"),
        },
        {
          label: "Sabit krediler",
          desc: "Kredileri kaydırırken alt kısımda tutar.",
          keywords: "pinned credits sabit kredi",
          control: () =>
            selectControl("pinnedCredits", [
              { value: "off", label: "Kapalı" },
              { value: "no_writers", label: "Yazarlar hariç" },
              { value: "full", label: "Tümü" },
            ]),
        },
      ],
    },
    {
      title: "Tam ekran arka planı",
      items: [
        {
          label: "Arka plan",
          desc: "Kapak, fotoğraf, MP4 video veya sanatçı görseli.",
          keywords: "background arka plan kapak fotoğraf video sanatçı",
          control: () =>
            h(
              "div",
              { className: "ttml-set-chips" },
              bgOptions.map((o) =>
                h(
                  "button",
                  {
                    key: o.key,
                    className: "ttml-chip" + (settings.bg === o.key ? " ttml-chip-active" : ""),
                    onClick: () => set("bg", o.key),
                  },
                  h(Icon, { name: o.icon, size: 15 }),
                  o.label
                )
              )
            ),
        },
        ...(settings.bg === "photo"
          ? [mediaRow("image", "Fotoğraf dosyası", "image/*", "Seçilen görsel arka planda bulanıklaşır.")]
          : []),
        ...(settings.bg === "video"
          ? [mediaRow("video", "Video dosyası", "video/mp4,video/*", "Ses kapalı, döngüde oynar.")]
          : []),
        {
          label: "Bulanıklık",
          desc: "Arka planın bulanıklık miktarı.",
          keywords: "blur bulanıklık",
          control: () => sliderControl("blur", 0, 120, 1, (v) => v + "px"),
        },
        {
          label: "Karartma",
          desc: "Liriklerin okunması için arka planı karartır.",
          keywords: "dim karartma",
          control: () => sliderControl("dim", 0, 0.9, 0.05, (v) => Math.round(v * 100) + "%"),
        },
      ],
    },
    {
      title: "Lirik kaynakları",
      items: sourceItems,
    },
  ];

  const rendered = groups.map((group) => {
    const items = group.items.filter((item) => {
      if (!q) return true;
      const hay = (item.label + " " + (item.desc || "") + " " + (item.keywords || "") + " " + group.title).toLowerCase();
      return hay.includes(q);
    });
    if (!items.length) return null;
    return h(
      "section",
      { key: group.title, className: "ttml-set-group" },
      h("h3", { className: "ttml-set-group-title" }, group.title),
      items.map((item, i) => h(React.Fragment, { key: i }, row(item.label, item.desc, item.control())))
    );
  });

  const visibleCount = groups.reduce((total, group) => {
    return (
      total +
      group.items.filter((item) => {
        if (!q) return true;
        const hay = (item.label + " " + (item.desc || "") + " " + (item.keywords || "") + " " + group.title).toLowerCase();
        return hay.includes(q);
      }).length
    );
  }, 0);

  return h(
    "div",
    { className: "ttml-set-backdrop", onClick: onClose },
    h(
      "div",
      {
        className: "ttml-set-panel ttml-glass",
        onClick: (e) => e.stopPropagation(),
        onKeyDown: (e) => {
          if (e.key === "Escape") {
            e.stopPropagation();
            onClose();
          }
        },
      },
      h(
        "div",
        { className: "ttml-set-head" },
        h("h2", null, "Ayarlar"),
        h(
          "button",
          { className: "ttml-glass-btn", onClick: onClose, title: "Kapat", "aria-label": "Kapat" },
          h(Icon, { name: "close", size: 20 })
        )
      ),
      h(
        "div",
        { className: "ttml-set-search" },
        h(Icon, { name: "search", size: 16 }),
        h("input", {
          type: "text",
          value: query,
          placeholder: "Ayar ara…",
          className: "ttml-set-search-input",
          onChange: (e) => setQuery(e.target.value),
          "aria-label": "Ayar ara",
          spellCheck: false,
        }),
        query
          ? h(
              "button",
              {
                className: "ttml-set-search-clear",
                onClick: () => setQuery(""),
                title: "Aramayı temizle",
                "aria-label": "Aramayı temizle",
              },
              h(Icon, { name: "close", size: 14 })
            )
          : null
      ),
      h(
        "div",
        { className: "ttml-set-body" },
        visibleCount ? rendered : h("div", { className: "ttml-set-empty" }, "Ayar bulunamadı")
      ),
      h(
        "div",
        { className: "ttml-set-foot" },
        h("span", { className: "ttml-set-hint" }, "Değişiklikler hemen kaydedilir.")
      )
    )
  );
}

function App() {
  const [track, setTrack] = useState(getTrack);
  const [status, setStatus] = useState("idle");
  const [lines, setLines] = useState([]);
  const [source, setSource] = useState("");
  const [error, setError] = useState("");
  const [pos, setPos] = useState(0);
  const [isManual, setIsManual] = useState(false);
  const [autoScroll, setAutoScroll] = useState(true);
  const [reload, setReload] = useState(0);
  const [side, setSide] = useState(() => {
    try {
      return localStorage.getItem(SIDE_KEY) === "right" ? "right" : "left";
    } catch {
      return "left";
    }
  });
  const [fullscreen, setFullscreen] = useState(false);
  const [uiVisible, setUiVisible] = useState(true);
  const [heartHover, setHeartHover] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [liked, setLiked] = useState(false);
  const [volume, setVolumeState] = useState(1);
  const [shuffle, setShuffle] = useState(false);
  const [repeat, setRepeat] = useState(0);
  const [settings, setSettings] = useState(loadSettings);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [credits, setCredits] = useState({ source: "", writers: [], provider: "" });
  const [candidates, setCandidates] = useState([]);
  const [activeId, setActiveId] = useState("");
  const [choiceMissing, setChoiceMissing] = useState(false);
  const [media, setMedia] = useState({ image: null, video: null });
  const [artistImg, setArtistImg] = useState("");
  const inputRef = useRef(null);
  const fsRef = useRef(false);
  const pickedRef = useRef(false); // kullanıcı bu şarkıda elle kaynak seçti mi
  const activeRef = useRef(""); // o an gösterilen aday id'si

  const updateSettings = (patch) =>
    setSettings((s) => {
      const next = { ...s, ...patch };
      saveSettings(next);
      return next;
    });

  // Kayıtlı arka plan medyasını IndexedDB'den yükle.
  useEffect(() => {
    let urls = [];
    (async () => {
      try {
        const [img, vid] = await Promise.all([idbGet("image"), idbGet("video")]);
        const next = {};
        if (img) {
          const u = URL.createObjectURL(img);
          urls.push(u);
          next.image = u;
        }
        if (vid) {
          const u = URL.createObjectURL(vid);
          urls.push(u);
          next.video = u;
        }
        setMedia(next);
      } catch {}
    })();
    return () => urls.forEach((u) => URL.revokeObjectURL(u));
  }, []);

  useEffect(() => {
    let cancelled = false;
    setArtistImg("");
    if (!track || settings.bg !== "artist") return;
    fetchArtistImage(track).then((url) => {
      if (!cancelled && url) setArtistImg(url);
    });
    return () => {
      cancelled = true;
    };
  }, [track?.uri, settings.bg, reload]);

  const pickMedia = async (kind, file) => {
    if (!file) return;
    try {
      await idbSet(kind, file);
      setMedia((m) => {
        if (m[kind]) URL.revokeObjectURL(m[kind]);
        return { ...m, [kind]: URL.createObjectURL(file) };
      });
    } catch (e) {
      Spicetify.showNotification?.("Dosya kaydedilemedi: " + (e?.message || e), true);
    }
  };

  const clearMedia = async (kind) => {
    try {
      await idbSet(kind, null);
    } catch {}
    setMedia((m) => {
      if (m[kind]) URL.revokeObjectURL(m[kind]);
      return { ...m, [kind]: null };
    });
  };

  const call = (fn, ...args) => {
    try {
      return Spicetify.Player?.[fn]?.(...args);
    } catch {
      return undefined;
    }
  };

  // Spotify penceresini F11 gibi gerçek tam ekrana al (fullAppDisplay da bunu kullanır).
  const nativeFs = (on) => {
    try {
      const doc = document;
      if (on) {
        const el = doc.documentElement;
        if (!doc.fullscreenElement && el.requestFullscreen) el.requestFullscreen().catch(() => {});
      } else {
        const exit = doc.exitFullscreen || doc.webkitExitFullscreen;
        if ((doc.fullscreenElement || doc.webkitFullscreenElement) && exit) exit.call(doc);
      }
    } catch {}
  };
  const closeFs = () => {
    setFullscreen(false);
    nativeFs(false);
  };

  useEffect(() => {
    const onChange = () => setTrack(getTrack());
    Spicetify.Player.addEventListener("songchange", onChange);
    let raf = 0;
    const tick = () => {
      try {
        const p = Spicetify.Player.getProgress();
        if (typeof p === "number") setPos((prev) => (Math.abs(prev - p) > 0.25 ? p : prev));
      } catch {}
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      Spicetify.Player.removeEventListener("songchange", onChange);
      cancelAnimationFrame(raf);
    };
  }, []);

  useEffect(() => {
    const sync = () => {
      const nextPlaying = call("isPlaying");
      const nextLiked = call("getHeart");
      const nextVolume = call("getVolume");
      const nextShuffle = call("getShuffle");
      const nextRepeat = call("getRepeat");
      if (typeof nextPlaying === "boolean") setPlaying(nextPlaying);
      if (typeof nextLiked === "boolean") setLiked(nextLiked);
      if (typeof nextVolume === "number") setVolumeState(nextVolume);
      if (typeof nextShuffle === "boolean") setShuffle(nextShuffle);
      if (typeof nextRepeat === "number") setRepeat(nextRepeat);
    };
    sync();
    const timer = setInterval(sync, 500);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    fsRef.current = fullscreen;
  }, [fullscreen]);

  useEffect(() => {
    const onKey = (e) => {
      const el = e.target;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable)) return;
      if (e.key === "f" || e.key === "F") {
        e.preventDefault();
        if (fsRef.current) closeFs();
        else {
          setFullscreen(true);
          nativeFs(true);
        }
      } else if (e.key === "Escape" && fsRef.current) {
        closeFs();
      }
    };
    const onFsChange = () => {
      const active = !!(document.fullscreenElement || document.webkitFullscreenElement);
      if (!active && fsRef.current) setFullscreen(false);
    };
    window.addEventListener("keydown", onKey);
    document.addEventListener("fullscreenchange", onFsChange);
    document.addEventListener("webkitfullscreenchange", onFsChange);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("fullscreenchange", onFsChange);
      document.removeEventListener("webkitfullscreenchange", onFsChange);
    };
  }, []);

  useEffect(() => {
    if (!fullscreen) {
      setUiVisible(true);
      setHeartHover(false);
      return;
    }
    let timer = null;
    const show = () => {
      setUiVisible(true);
      clearTimeout(timer);
      timer = setTimeout(() => setUiVisible(false), 2600);
    };
    show();
    window.addEventListener("mousemove", show);
    window.addEventListener("mousedown", show);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("mousemove", show);
      window.removeEventListener("mousedown", show);
    };
  }, [fullscreen]);

  // Bir adayı ekrana uygular; kaynak atfını ve kredileri günceller.
  const applyCandidate = (c) => {
    if (!c) return;
    const list = c.lines || [];
    setLines(list);
    setActiveId(c.id);
    activeRef.current = c.id;
    const label = Lyrica.search.label(c);
    setSource(label);
    setCredits({
      source: label ? "Sözler · " + label : "",
      writers: c.credits?.writers || [],
      provider: c.credits?.provider || "",
    });
    setError("");
    setStatus(list.length ? "found" : "missing");
  };

  // Kullanıcı listeden başka bir kaynak seçtiğinde: seçimi şarkıya kaydet.
  const chooseSource = (c) => {
    if (!c || !track) return;
    if (!(c.lines || []).length) {
      setError("Seçilen kaynakta kullanılabilir lirik yok. Başka bir kaynak seçebilirsin.");
      return;
    }
    pickedRef.current = true;
    setChoiceMissing(false);
    Lyrica.cache.setChoice(track, c.id);
    applyCandidate(c);
  };

  useEffect(() => {
    if (!track?.uri) return;
    let cancelled = false;
    const controller = new AbortController();

    setError("");
    setIsManual(false);
    setLines([]);
    setSource("");
    setCredits({ source: "", writers: [], provider: "" });
    setCandidates([]);
    setActiveId("");
    setChoiceMissing(false);
    activeRef.current = "";
    pickedRef.current = false;

    const manual = readManual(track.uri);
    if (manual) {
      try {
        const parsed = parseTTML(manual);
        setLines(parsed.lines);
        setSource("Yüklenen TTML");
        setCredits({ source: "Yüklenen TTML", writers: parsed.credits?.writers || [], provider: parsed.credits?.provider || "" });
        setIsManual(true);
        setStatus(parsed.lines.length ? "found" : "missing");
      } catch (e) {
        setError(e.message);
        setStatus("error");
      }
      return () => controller.abort();
    }

    const savedChoice = Lyrica.cache.getChoice(track);
    setStatus("searching");
    (async () => {
      try {
        const res = await Lyrica.search.search(track, {
          signal: controller.signal,
          settings,
          onPartial: (list) => {
            if (cancelled || !list.length) return;
            setCandidates(list);
            // Kullanıcı henüz elle seçmediyse ilk gelen en iyi adayı hemen göster.
            if (!pickedRef.current) applyCandidate(list[0]);
          },
        });
        if (cancelled) return;
        setCandidates(res.candidates);

        if (!res.candidates.length) {
          setLines([]);
          setSource("");
          setStatus("missing");
          return;
        }

        const missing = Lyrica.search.choiceMissing(res.candidates, savedChoice);
        if (missing) {
          setChoiceMissing(true);
          Lyrica.cache.setChoice(track, "");
        }
        // Arama sürerken elle seçim yapıldıysa onu koru; yoksa kayıtlı/ en iyi aday.
        if (!pickedRef.current) {
          applyCandidate(Lyrica.search.pick(res.candidates, missing ? "" : savedChoice));
        }
      } catch (e) {
        if (cancelled || e.name === "AbortError") return;
        setError(e.message || String(e));
        setStatus("error");
      }
    })();

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [track?.uri, reload, settings.providers]);

  const onFile = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !track) return;
    try {
      const text = await file.text();
      const parsed = parseTTML(text);
      if (!parsed.lines.length) throw new Error("Dosyada okunabilir satır yok.");
      localStorage.setItem(
        STORE_PREFIX + track.uri,
        JSON.stringify({ ttml: text, name: file.name, savedAt: Date.now() })
      );
      setLines(parsed.lines);
      setSource("Yüklenen: " + file.name);
      setCandidates([]);
      setActiveId("");
      activeRef.current = "";
      setChoiceMissing(false);
      setCredits({
        source: "Yüklenen: " + file.name,
        writers: parsed.credits?.writers || [],
        provider: parsed.credits?.provider || "",
      });
      setIsManual(true);
      setStatus("found");
      setError("");
    } catch (err) {
      setError(err.message || String(err));
      setStatus("error");
    }
  };

  const removeManual = () => {
    if (!track) return;
    localStorage.removeItem(STORE_PREFIX + track.uri);
    setLines([]);
    setSource("");
    setIsManual(false);
    setStatus("idle");
    setReload((n) => n + 1);
  };

  const toggleSide = () =>
    setSide((s) => {
      const next = s === "left" ? "right" : "left";
      try {
        localStorage.setItem(SIDE_KEY, next);
      } catch {}
      return next;
    });

  const duration = track?.duration || (lines.length ? lines[lines.length - 1].end : 0) || 0;
  const metaLine = [track?.year, track?.artist].filter(Boolean).join(" · ");

  const fileInput = h("input", {
    ref: inputRef,
    type: "file",
    accept: ".ttml,.xml,text/xml,application/xml",
    style: { display: "none" },
    onChange: onFile,
  });

  const playPause = () => call("togglePlay");
  const seekTo = (ms) => {
    call("seek", ms);
    setPos(ms);
  };
  const changeVolume = (v) => {
    setVolumeState(v);
    call("setVolume", v);
  };
  const toggleLike = () => {
    call("toggleHeart");
    setLiked((v) => !v);
  };

  const statusBlock = (fs) =>
    h(
      "div",
      { className: "ttml-status" + (fs ? " ttml-status-fs" : "") },
      status === "searching"
        ? "Lirikler aranıyor..."
        : status === "missing"
        ? h(
            React.Fragment,
            null,
            h("p", null, "Bu şarkı için lirik bulunamadı."),
            h("p", { className: "ttml-hint" }, "Tüm açık kaynaklar denendi. Sağlayıcıları ayarlardan açabilir veya elindeki .ttml dosyasını yükleyebilirsin."),
            !fs
              ? h(
                  "a",
                  {
                    className: "ttml-btn",
                    href: "https://amlldb.bikonoo.com/search.html",
                    target: "_blank",
                    rel: "noreferrer",
                  },
                  "AMLL DB'de ara"
                )
              : null
          )
        : status === "error"
        ? h(
            React.Fragment,
            null,
            h("p", null, "Bir sorun oluştu."),
            h(
              "button",
              {
                className: "ttml-btn",
                onClick: () => {
                  try {
                    Lyrica.cache.clear(track);
                    Lyrica.cache.setChoice(track, "");
                  } catch {}
                  setTrack(getTrack());
                  setReload((n) => n + 1);
                },
              },
              "Tekrar dene"
            )
          )
        : h("div", null, "Şarkı bekleniyor...")
    );

  const sourcePicker = (fs) => {
    if (isManual) {
      return source ? h("div", { className: "ttml-source" + (fs ? " ttml-source-fs" : "") }, "Kaynak: " + source) : null;
    }
    if (!candidates.length) return null;
    return h(
      "div",
      { className: "ttml-sources" + (fs ? " ttml-sources-fs" : "") },
      h(
        "div",
        { className: "ttml-sources-head" },
        h("span", { className: "ttml-sources-current" }, "Söz kaynağı: " + (source || "—")),
        h("span", { className: "ttml-sources-count" }, candidates.length + " kaynak")
      ),
      h(
        "div",
        { className: "ttml-source-list" },
        candidates.map((c) =>
          h(
            "button",
            {
              key: c.id,
              className: "ttml-source-chip" + (c.id === activeId ? " ttml-source-active" : ""),
              title:
                (c.providerName || "") +
                " · " +
                (SYNC_LABELS[c.syncLevel] || c.syncLevel) +
                " senkron · " +
                (c.score || 0) +
                " puan",
              onClick: () => chooseSource(c),
            },
            h("span", { className: "ttml-source-name" }, Lyrica.search.label(c)),
            h("span", { className: "ttml-source-sync" }, SYNC_LABELS[c.syncLevel] || c.syncLevel)
          )
        )
      ),
      choiceMissing
        ? h("div", { className: "ttml-source-warn" }, "Kayıtlı kaynak artık yok; en iyi kaynak gösteriliyor.")
        : null
    );
  };

  const bodyContent = (fs) =>
    status === "found"
      ? h(LyricsView, {
          lines,
          pos,
          autoScroll,
          settings,
          credits,
          mode: fs ? "fs" : "normal",
          onSeek: seekTo,
          className: fs ? "ttml-lyrics-fs" : "",
        })
      : statusBlock(fs);

  const iconButton = (name, onClick, opts = {}) =>
    h(
      "button",
      {
        className:
          "ttml-glass-btn" + (opts.active ? " ttml-is-active" : "") + (opts.className ? " " + opts.className : ""),
        onClick: opts.onClick || onClick,
        title: opts.title,
        "aria-label": opts.title,
      },
      h(Icon, { name, size: opts.size || 20 })
    );

  const bgImage =
    settings.bg === "photo"
      ? media.image
      : settings.bg === "artist"
      ? artistImg || track?.cover
      : track?.cover;
  const bgVideo = settings.bg === "video" ? media.video : null;
  const blurPx = settings.blur;

  const fullscreenEl = !fullscreen
    ? null
    : h(
        "div",
        { className: "ttml-fs" + (uiVisible || settingsOpen ? " ttml-fs-ui" : "") },
        bgVideo
          ? h("video", {
              className: "ttml-fs-bg-video",
              src: bgVideo,
              autoPlay: true,
              loop: true,
              muted: true,
              playsInline: true,
              style: { filter: `blur(${blurPx}px) saturate(140%)` },
            })
          : bgImage
          ? h("div", {
              className: "ttml-fs-bg",
              style: { backgroundImage: `url("${bgImage}")`, filter: `blur(${blurPx}px) saturate(150%) brightness(0.65)` },
            })
          : h("div", { className: "ttml-fs-bg ttml-fs-bg-empty" }),
        h("div", {
          className: "ttml-fs-scrim",
          style: {
            background: `linear-gradient(to bottom, rgba(0,0,0,${(settings.dim * 0.6).toFixed(2)}), rgba(0,0,0,${(
              settings.dim * 0.85
            ).toFixed(2)}) 45%, rgba(0,0,0,${settings.dim.toFixed(2)}))`,
          },
        }),
        h(
          "div",
          { className: "ttml-fs-content" + (side === "right" ? " ttml-fs-side-right" : "") },
          h(
            "div",
            { className: "ttml-fs-cover" },
            h(
              "div",
              {
                className: "ttml-fs-art-wrap",
                onMouseEnter: () => setHeartHover(true),
                onMouseLeave: () => setHeartHover(false),
              },
              h(Artwork, { track, className: "ttml-fs-art" }),
              heartHover ? h("div", { className: "ttml-bigheart" }, h(Icon, { name: "heartFilled", size: 220 })) : null
            ),
            h("div", { className: "ttml-fs-cover-title" }, track?.title || "Şarkı çalmıyor"),
            h("div", { className: "ttml-fs-cover-meta" }, metaLine)
          ),
          h("div", { className: "ttml-fs-lyrics" }, bodyContent(true))
        ),
        h(
          "div",
          { className: "ttml-fs-top" },
          sourcePicker(true),
          h(
            "div",
            { className: "ttml-glass ttml-fs-pill" },
            iconButton("swap", null, { title: "Kapağı " + (side === "left" ? "sağa" : "sola") + " al", onClick: toggleSide }),
            h(
              "button",
              {
                className: "ttml-glass-btn ttml-heart-btn" + (liked ? " ttml-is-active" : ""),
                onClick: toggleLike,
                onMouseEnter: () => setHeartHover(true),
                onMouseLeave: () => setHeartHover(false),
                title: liked ? "Beğeniyi kaldır" : "Beğen",
                "aria-label": "Beğen",
              },
              h(Icon, { name: liked ? "heartFilled" : "heart", size: 22 })
            ),
            iconButton("scroll", null, {
              title: "Otomatik kaydır",
              active: autoScroll,
              onClick: () => setAutoScroll((v) => !v),
            }),
            iconButton("settings", null, {
              title: "Ayarlar",
              onClick: () => setSettingsOpen(true),
            }),
            iconButton("collapse", null, {
              title: "Tam ekrandan çık (Esc)",
              onClick: closeFs,
            })
          )
        ),
        h(
          "div",
          { className: "ttml-fs-bottom" },
          h(
            "div",
            { className: "ttml-fs-progress-row" },
            h("span", { className: "ttml-time" }, fmt(pos)),
            h(Progress, { pos, duration, onSeek: seekTo }),
            h("span", { className: "ttml-time" }, fmt(duration))
          ),
          h(
            "div",
            { className: "ttml-glass ttml-fs-controls" },
            iconButton("shuffle", null, {
              title: "Karıştır",
              active: shuffle,
              onClick: () => {
                call("toggleShuffle");
                setShuffle((v) => !v);
              },
            }),
            iconButton("prev", null, { title: "Önceki", size: 24, onClick: () => call("back") }),
            h(
              "button",
              {
                className: "ttml-glass-btn ttml-play-btn",
                onClick: playPause,
                title: playing ? "Duraklat" : "Çal",
                "aria-label": playing ? "Duraklat" : "Çal",
              },
              h(Icon, { name: playing ? "pause" : "play", size: 28 })
            ),
            iconButton("next", null, { title: "Sonraki", size: 24, onClick: () => call("next") }),
            iconButton(repeat === 2 ? "repeat1" : "repeat", null, {
              title: "Tekrar",
              active: repeat > 0,
              onClick: () => {
                call("toggleRepeat");
                setRepeat((r) => (r + 1) % 3);
              },
            })
          )
        ),
        h(
          "div",
          { className: "ttml-glass ttml-fs-volume" },
          h(Icon, { name: volume > 0 ? "volume" : "volumeMute", size: 18 }),
          h("input", {
            type: "range",
            min: 0,
            max: 1,
            step: 0.01,
            value: volume,
            onChange: (e) => changeVolume(Number(e.target.value)),
            className: "ttml-volume",
            "aria-label": "Ses",
          })
        )
      );

  const settingsEl = !settingsOpen
    ? null
    : h(SettingsPanel, {
        settings,
        onChange: updateSettings,
        onClose: () => setSettingsOpen(false),
        media,
        onPick: pickMedia,
        onClearMedia: clearMedia,
      });
  const portal = (el) =>
    el ? (Spicetify.ReactDOM?.createPortal ? Spicetify.ReactDOM.createPortal(el, document.body) : el) : null;

  return h(
    "div",
    { className: "ttml-app" },
    h(
      "header",
      { className: "ttml-header" },
      h(
        "div",
        { className: "ttml-actions" },
        h(
          "label",
          { className: "ttml-btn ttml-btn-primary", title: "TTML dosyası yükle" },
          "TTML Yükle",
          fileInput
        ),
        isManual ? h("button", { className: "ttml-btn", onClick: removeManual }, "Yükleneni kaldır") : null,
        h(
          "label",
          { className: "ttml-toggle", title: "Otomatik kaydır" },
          h("input", {
            type: "checkbox",
            checked: autoScroll,
            onChange: (e) => setAutoScroll(e.target.checked),
          }),
          "Oto kaydır"
        ),
        h(
          "button",
          {
            className: "ttml-btn ttml-btn-icon",
            onClick: toggleSide,
            title: "Kapağı " + (side === "left" ? "sağa" : "sola") + " al",
            "aria-label": "Kapak tarafını değiştir",
          },
          h(Icon, { name: "swap", size: 18 })
        ),
        h(
          "button",
          {
            className: "ttml-btn ttml-btn-icon",
            onClick: () => setSettingsOpen(true),
            title: "Ayarlar",
            "aria-label": "Ayarlar",
          },
          h(Icon, { name: "settings", size: 18 })
        ),
        h(
          "button",
          {
            className: "ttml-btn ttml-btn-icon",
            onClick: () => {
              setFullscreen(true);
              nativeFs(true);
            },
            title: "Tam ekran (F)",
            "aria-label": "Tam ekran",
          },
          h(Icon, { name: "expand", size: 18 })
        )
      )
    ),
    sourcePicker(false),
    error ? h("div", { className: "ttml-error" }, error) : null,
    h(
      "main",
      { className: "ttml-body" },
      h(
        "div",
        { className: "ttml-normal" },
        h(
          "div",
          { className: "ttml-now" },
          h("div", { className: "ttml-cover-wrap" }, h(Artwork, { track, className: "ttml-cover" })),
          h(
            "div",
            { className: "ttml-cover-progress" },
            h(Progress, { pos, duration, onSeek: seekTo }),
            h(
              "div",
              { className: "ttml-cover-times" },
              h("span", { className: "ttml-time" }, fmt(pos)),
              h("span", { className: "ttml-time" }, fmt(duration))
            )
          ),
          h("h2", { className: "ttml-cover-title" }, track?.title || "Şarkı çalmıyor"),
          h("div", { className: "ttml-cover-meta" }, metaLine)
        ),
        h("section", { className: "ttml-lyrics-panel" }, bodyContent(false))
      )
    ),
    portal(fullscreenEl),
    portal(settingsEl)
  );
}

function render() {
  return h(App);
}
