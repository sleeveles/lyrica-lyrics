/* Lyrica lyrics ranking: doğruluk önce, senkron granülerliği sonra. */
(function () {
  const Lyrica = (window.Lyrica = window.Lyrica || {});
  const { syncRank } = Lyrica.core;

  const VERSION_TAGS = /(remix|rmx|re-?mix|cover|live|karaoke|instrumental|acoustic|sped\s*up|slowed|nightcore|demo|reprise|8d|orchestral|piano version|edit)/i;

  function normText(s) {
    return String(s || "")
      .toLowerCase()
      .replace(/\([^)]*\)|\[[^\]]*\]/g, " ")
      .replace(/[^\p{L}\p{N}]+/gu, " ")
      .trim();
  }

  function tokens(s) {
    return normText(s).split(/\s+/).filter(Boolean);
  }

  // 1 = tam, 0.65 = içeriyor, 0.5 = token örtüşmesi, 0 = yok
  function textSim(a, b) {
    const na = normText(a);
    const nb = normText(b);
    if (!na || !nb) return 0;
    if (na === nb) return 1;
    if (na.includes(nb) || nb.includes(na)) return 0.65;
    const ta = new Set(tokens(a));
    const tb = new Set(tokens(b));
    if (!ta.size || !tb.size) return 0;
    let hit = 0;
    for (const t of ta) if (tb.has(t)) hit++;
    const ratio = hit / Math.max(ta.size, tb.size);
    if (ratio >= 0.6) return 0.5;
    if (ratio >= 0.34) return 0.25;
    return 0;
  }

  function versionPenalty(candidateTitle, trackTitle) {
    const cand = VERSION_TAGS.test(candidateTitle || "");
    const orig = VERSION_TAGS.test(trackTitle || "");
    if (cand && !orig) return -45;
    if (!cand && orig) return -10;
    return 0;
  }

  // Süreleri saniyeye çevirir: Spotify ms verir, sağlayıcılar genelde saniye.
  function toSeconds(value) {
    const n = Number(value) || 0;
    if (!n) return 0;
    return n > 3600 ? n / 1000 : n;
  }

  function durationPoints(candSec, trackSec) {
    if (!candSec || !trackSec) return 0;
    const diff = Math.abs(candSec - trackSec);
    if (diff <= 2) return 15;
    if (diff <= 5) return 10;
    if (diff <= 10) return 4;
    if (diff > 20) return -30;
    return -8;
  }

  function isrcEqual(a, b) {
    const na = String(a || "").toUpperCase().trim();
    const nb = String(b || "").toUpperCase().trim();
    return !!na && !!nb && na === nb;
  }

  // Adayın şarkıyla uyumunu puanlar. `ok` false ise aday elenir.
  function accuracy(candidate, track) {
    const meta = candidate.meta || {};
    const titleSim = textSim(meta.title || candidate.title, track.title);
    const artistSim = textSim(meta.artist || candidate.artist, track.artist);
    const albumSim = textSim(meta.album || candidate.album, track.album);
    const isrcMatch = isrcEqual(meta.isrc, track.isrc);
    const candSec = toSeconds(meta.duration);
    const trackSec = toSeconds(track.duration);

    let score = 0;
    score += titleSim * 40;
    score += artistSim * 25;
    score += albumSim * 6;
    if (isrcMatch) score += 30;
    score += durationPoints(candSec, trackSec);
    score += versionPenalty(meta.title || candidate.title, track.title);

    const sync = candidate.syncLevel || "plain";
    score += (syncRank(sync) - 1) * 9; // plain 0 ... syllable 36
    if (candidate.meta && candidate.meta.nativeWordTiming) score += 5;

    // Eleme kuralları: başlık hiç tutmuyorsa ve ISRC de yoksa reddet.
    const trustIsrc = isrcMatch;
    let ok = titleSim > 0 || trustIsrc;
    if (!ok) return { score: -Infinity, ok: false, reason: "title" };
    if (artistSim === 0 && !trustIsrc) return { score: -Infinity, ok: false, reason: "artist" };
    if (artistSim === 0 && titleSim < 0.65) return { score: -Infinity, ok: false, reason: "artist" };

    // ISRC çakışması + süre farkı: yanlış kayıt riski yüksek.
    const hasBothIsrc = !!(meta.isrc && track.isrc);
    if (hasBothIsrc && !isrcMatch && candSec && trackSec && Math.abs(candSec - trackSec) > 12) {
      return { score: -Infinity, ok: false, reason: "isrc" };
    }

    return { score: Math.round(score), ok: true };
  }

  function firstLine(candidate) {
    const line = (candidate.lines || []).find((l) => String(l.text || "").trim());
    return line ? normText(line.text) : "";
  }

  function candidateKey(c) {
    return [c.providerKey, c.syncLevel, (c.lines || []).length, firstLine(c)].join("|");
  }

  // Aynı kaynaktan gelen aynı içeriği tekilleştirir (yüksek puan kalır).
  function dedupe(list) {
    const map = new Map();
    for (const c of list || []) {
      if (!c || !c.lines || !c.lines.length) continue;
      const key = candidateKey(c);
      const prev = map.get(key);
      if (!prev || (c.score || 0) > (prev.score || 0)) map.set(key, c);
    }
    return [...map.values()];
  }

  // Puanları hesaplar, elenenleri atar, en iyiden en kötüye sıralar.
  function sort(candidates, track) {
    const scored = [];
    for (const c of candidates || []) {
      if (!c || !c.lines || !c.lines.length) continue;
      const acc = accuracy(c, track);
      if (!acc.ok) continue;
      c.score = acc.score;
      scored.push(c);
    }
    return dedupe(scored).sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      const s = syncRank(b.syncLevel) - syncRank(a.syncLevel);
      if (s) return s;
      return (a.providerName || "").localeCompare(b.providerName || "");
    });
  }

  Lyrica.rank = { sort, accuracy, textSim, candidateKey, dedupe, normText };
})();
