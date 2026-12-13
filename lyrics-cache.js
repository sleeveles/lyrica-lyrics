/* Lyrica lyrics cache: şarkı bazlı aday listesi + manuel kaynak seçimi.
 * localStorage kullanır (projede mevcut saklama yöntemi). */
(function () {
  const Lyrica = (window.Lyrica = window.Lyrica || {});

  const CACHE_KEY = "ttml-lyrics:cache:v1";
  const CHOICE_PREFIX = "ttml-lyrics:source:";
  const TTL = 30 * 24 * 60 * 60 * 1000; // 30 gün
  const MAX_ENTRIES = 20;

  function readAll() {
    try {
      const raw = JSON.parse(localStorage.getItem(CACHE_KEY) || "{}");
      return raw && typeof raw === "object" ? raw : {};
    } catch {
      return {};
    }
  }

  function writeAll(map) {
    let entries = Object.entries(map).sort((a, b) => (b[1].ts || 0) - (a[1].ts || 0));
    // Kota dolduysa en eskileri atarak sığana kadar dene.
    while (entries.length) {
      try {
        localStorage.setItem(CACHE_KEY, JSON.stringify(Object.fromEntries(entries)));
        return;
      } catch {
        entries = entries.slice(0, Math.floor(entries.length / 2));
      }
    }
    try {
      localStorage.removeItem(CACHE_KEY);
    } catch {}
  }

  function prune(map) {
    const now = Date.now();
    const entries = Object.entries(map).filter(([, v]) => v && now - (v.ts || 0) < TTL);
    entries.sort((a, b) => (b[1].ts || 0) - (a[1].ts || 0));
    return Object.fromEntries(entries.slice(0, MAX_ENTRIES));
  }

  function keyOf(track) {
    if (!track) return "";
    const dur = track.duration ? Math.round(track.duration / 1000) : 0;
    return track.id || [track.title, track.artist, dur].filter(Boolean).join("|").toLowerCase();
  }

  function get(track) {
    const key = keyOf(track);
    if (!key) return null;
    const map = readAll();
    const entry = map[key];
    if (!entry || !Array.isArray(entry.candidates) || !entry.candidates.length) return null;
    if (Date.now() - (entry.ts || 0) > TTL) return null;
    return entry.candidates;
  }

  function set(track, candidates) {
    const key = keyOf(track);
    if (!key || !candidates || !candidates.length) return;
    const map = prune(readAll());
    map[key] = { ts: Date.now(), candidates };
    writeAll(map);
  }

  function clear(track) {
    const key = keyOf(track);
    const map = readAll();
    delete map[key];
    writeAll(map);
  }

  function getChoice(track) {
    const key = keyOf(track);
    if (!key) return "";
    try {
      return localStorage.getItem(CHOICE_PREFIX + key) || "";
    } catch {
      return "";
    }
  }

  function setChoice(track, id) {
    const key = keyOf(track);
    if (!key) return;
    try {
      if (id) localStorage.setItem(CHOICE_PREFIX + key, id);
      else localStorage.removeItem(CHOICE_PREFIX + key);
    } catch {}
  }

  Lyrica.cache = { get, set, clear, getChoice, setChoice, keyOf };
})();
