/* Lyrica lyrics core: zaman aşımı, ağ istekleri ve biçim çözümleyicileri.
 * Tüm modüller window.Lyrica ad alanını paylaşır; sayfa sırası manifest'te belirlenir.
 */
(function () {
  const Lyrica = (window.Lyrica = window.Lyrica || {});

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // Kapanabilir, zaman aşımlı JSON isteği. 429/5xx için sınırlı geri çekilme.
  async function requestJSON(url, opts = {}) {
    const { signal, timeoutMs = 15000, headers = {}, retries = 1, method = "GET", body } = opts;
    const ctrl = new AbortController();
    const onAbort = () => ctrl.abort();
    if (signal) {
      if (signal.aborted) throw Object.assign(new Error("aborted"), { name: "AbortError" });
      signal.addEventListener("abort", onAbort, { once: true });
    }
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    let attempt = 0;
    try {
      for (;;) {
        try {
          const res = await fetch(url, {
            method,
            body,
            headers: {
              Accept: "application/json",
              ...(body ? { "Content-Type": "application/json" } : null),
              ...headers,
            },
            signal: ctrl.signal,
            cache: "no-store",
            credentials: "omit",
          });
          if (res.status === 429 && attempt < retries) {
            const retryAfter = parseFloat(res.headers.get("retry-after")) || 0;
            await sleep(Math.min(4000, Math.max(600, retryAfter * 1000)));
            attempt++;
            continue;
          }
          if (res.status >= 500 && attempt < retries) {
            await sleep(500 * (attempt + 1));
            attempt++;
            continue;
          }
          if (!res.ok) {
            const err = new Error("HTTP " + res.status);
            err.status = res.status;
            throw err;
          }
          return await res.json();
        } catch (e) {
          if (ctrl.signal.aborted || e.name === "AbortError" || (signal && signal.aborted)) throw e;
          if (attempt < retries && !e.status) {
            attempt++;
            await sleep(400 * attempt);
            continue;
          }
          throw e;
        }
      }
    } finally {
      clearTimeout(timer);
      if (signal) signal.removeEventListener("abort", onAbort);
    }
  }

  async function requestText(url, opts = {}) {
    const { signal, timeoutMs = 15000, headers = {}, retries = 1 } = opts;
    const ctrl = new AbortController();
    const onAbort = () => ctrl.abort();
    if (signal) {
      if (signal.aborted) throw Object.assign(new Error("aborted"), { name: "AbortError" });
      signal.addEventListener("abort", onAbort, { once: true });
    }
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      let attempt = 0;
      for (;;) {
        try {
          const res = await fetch(url, { signal: ctrl.signal, cache: "no-store", credentials: "omit" });
          if (res.status === 429 && attempt < retries) {
            await sleep(900);
            attempt++;
            continue;
          }
          if (!res.ok) return null;
          return await res.text();
        } catch (e) {
          if (ctrl.signal.aborted || e.name === "AbortError") throw e;
          if (attempt < retries) {
            attempt++;
            await sleep(400 * attempt);
            continue;
          }
          throw e;
        }
      }
    } finally {
      clearTimeout(timer);
      if (signal) signal.removeEventListener("abort", onAbort);
    }
  }

  function num(v) {
    const n = typeof v === "number" ? v : parseFloat(v);
    return Number.isFinite(n) ? n : null;
  }

  // Provider'lar kelimeleri "kelime " biçiminde (sonda boşluk) verebilir.
  // Renderer baştaki boşluk kuralını kullandığı için burada dönüştürülür.
  function normalizeWords(words) {
    const out = [];
    let pending = false;
    for (const w of words || []) {
      const raw = w && w.text != null ? String(w.text) : "";
      const text = raw.trim();
      if (!text) {
        if (/\s/.test(raw)) pending = true;
        continue;
      }
      out.push({
        text: (pending ? " " : "") + text,
        begin: w.begin != null ? num(w.begin) : num(w.start),
        end: num(w.end),
      });
      pending = /\s$/.test(raw);
    }
    return out;
  }

  const SYNC_RANK = { syllable: 5, word: 4, character: 3, line: 2, plain: 1 };

  function syncRank(level) {
    return SYNC_RANK[level] || 1;
  }

  // Kelime süreleri varsa granülerliği tahmin et: çoğu tek karakter ise hece.
  function detectSyncLevel(lines, declared) {
    if (declared && SYNC_RANK[declared]) return declared;
    let words = 0;
    let single = 0;
    let timed = 0;
    for (const line of lines || []) {
      for (const w of line.words || []) {
        const t = String(w.text || "").trim();
        if (!t) continue;
        words++;
        if (Array.from(t).length === 1) single++;
        if (w.begin != null && w.end != null) timed++;
      }
    }
    if (!timed) return "line";
    if (words >= 8 && single / words >= 0.6) return "syllable";
    return "word";
  }

  /* ---------------- Biçim çözümleyicileri ---------------- */

  const timeTag = /\[(\d{1,3}):(\d{1,2}(?:[.:]\d{1,3})?)\]/g;

  function lrcTime(m, s) {
    const sec = parseFloat(String(s).replace(":", "."));
    return Math.round(Number(m) * 60000 + sec * 1000);
  }

  // "mm:ss.xx" / "mm:ss:xx" etiketli LRC ve <word> etiketli gelişmiş LRC (LRCX).
  function parseLRC(text) {
    const lines = [];
    const raw = String(text).split(/\r?\n/);
    for (const row of raw) {
      const stamps = [];
      let lastEnd = 0;
      timeTag.lastIndex = 0;
      let m;
      while ((m = timeTag.exec(row))) {
        stamps.push(lrcTime(m[1], m[2]));
        lastEnd = m.index + m[0].length;
      }
      if (!stamps.length) continue;
      const body = row.slice(lastEnd);
      for (const start of stamps) {
        const words = [];
        let plain = "";
        let wordRe = /<(\d{1,3}):(\d{1,2}(?:[.:]\d{1,3})?)>([^<]*)/g;
        let wm;
        let hasWord = false;
        while ((wm = wordRe.exec(body))) {
          hasWord = true;
          const begin = lrcTime(wm[1], wm[2]);
          const t = wm[3];
          plain += t;
          if (t.trim()) words.push({ text: t, begin, end: null });
        }
        let textOnly = body;
        if (hasWord) {
          textOnly = plain;
          for (let i = 0; i < words.length - 1; i++) words[i].end = words[i + 1].begin;
        }
        textOnly = textOnly.replace(/<\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?>/g, "").trim();
        if (!textOnly) continue;
        const last = words[words.length - 1];
        if (last) last.end = last.begin != null ? Math.max(last.begin + 120, start + 400) : null;
        lines.push({
          text: textOnly,
          begin: start,
          end: null,
          words: words.length ? normalizeWords(words) : [],
          roman: "",
          translation: "",
          agent: "",
        });
      }
    }
    lines.sort((a, b) => (a.begin ?? Infinity) - (b.begin ?? Infinity));
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].end == null) lines[i].end = lines[i + 1]?.begin ?? lines[i].begin;
    }
    return { lines, syncLevel: detectSyncLevel(lines) };
  }

  // KRC / QRC / YRC / MRC / WSY: [başlangıç,süre] gövde
  function parseDenseSync(text) {
    const lines = [];
    const rows = String(text).split(/\r?\n/);
    for (const row of rows) {
      const head = row.match(/^\[(\d+),(\d+)\](.*)$/);
      if (!head) continue;
      const lineBegin = Number(head[1]);
      const lineDur = Number(head[2]);
      const body = head[3];
      const words = [];
      let plainText = "";

      // KRC: <offset,dur,0>kelime
      const angle = /<(-?\d+),(-?\d+)(?:,-?\d+)?>([^<]*)/g;
      // QRC/YRC/MRC: (başlangıç,süre)kelime
      const paren = /\((-?\d+),(-?\d+)(?:,-?\d+)?\)([^()]*)/g;

      let used = "none";
      let m;
      while ((m = angle.exec(body))) {
        if (used === "none") used = "angle";
        if (used !== "angle") break;
        const begin = Number(m[1]);
        const dur = Number(m[2]);
        plainText += m[3];
        if (m[3].trim()) words.push({ text: m[3], begin, end: begin + dur });
      }
      if (used === "none") {
        while ((m = paren.exec(body))) {
          used = "paren";
          let begin = Number(m[1]);
          const dur = Number(m[2]);
          // Bazı biçimler satır başına göreli konum verir.
          if (begin < lineBegin) begin += lineBegin;
          plainText += m[3];
          if (m[3].trim()) words.push({ text: m[3], begin, end: begin + dur });
        }
      }
      if (used === "none") {
        plainText = body.replace(/<[^>]*>|\([^)]*\)/g, "").trim();
        if (!plainText) continue;
        lines.push({
          text: plainText,
          begin: lineBegin,
          end: lineBegin + lineDur,
          words: [],
          roman: "",
          translation: "",
          agent: "",
        });
        continue;
      }
      const textOnly = plainText.replace(/\s+/g, " ").trim();
      if (!textOnly) continue;
      lines.push({
        text: textOnly,
        begin: lineBegin,
        end: lineBegin + lineDur,
        words: normalizeWords(words),
        roman: "",
        translation: "",
        agent: "",
      });
    }
    lines.sort((a, b) => (a.begin ?? Infinity) - (b.begin ?? Infinity));
    return { lines, syncLevel: detectSyncLevel(lines) };
  }

  function parsePlain(text) {
    const lines = String(text)
      .split(/\r?\n/)
      .map((t) => t.trim())
      .filter(Boolean)
      .map((t) => ({ text: t, begin: null, end: null, words: [], roman: "", translation: "", agent: "" }));
    return { lines, syncLevel: "plain" };
  }

  // Biçim belirtilmemişse içerikten anlar.
  function detectFormat(text) {
    const s = String(text || "").trim();
    if (/^<tt[\s>]/i.test(s) || s.includes("<tt ")) return "ttml";
    if (/^\[\d+\s*,\s*\d+\]/m.test(s)) return "dense";
    if (/\[\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?\]/.test(s)) return "lrc";
    return "plain";
  }

  const FORMATS = ["ttml", "lrc", "lrcx", "yrc", "krc", "qrc", "mrc", "wsy", "plain"];

  // Desteklenen biçimlerden normalleştirilmiş satır listesi üretir.
  function parseLyricText(text, format) {
    const fmt = (format || detectFormat(text)).toLowerCase();
    if (fmt === "ttml") {
      if (typeof parseTTML !== "function") throw new Error("TTML çözümleyici yüklü değil.");
      const parsed = parseTTML(text);
      const lines = (parsed.lines || []).map((l) => ({
        text: l.text,
        begin: l.begin,
        end: l.end,
        words: l.words || [],
        roman: l.roman || "",
        translation: l.translation || "",
        agent: l.agent || "",
      }));
      return { lines, syncLevel: detectSyncLevel(lines), credits: parsed.credits };
    }
    if (fmt === "plain") return parsePlain(text);
    if (fmt === "lrc" || fmt === "lrcx") return parseLRC(text);
    return parseDenseSync(text);
  }

  Lyrica.core = {
    sleep,
    requestJSON,
    requestText,
    num,
    normalizeWords,
    detectSyncLevel,
    parseLyricText,
    detectFormat,
    FORMATS,
    SYNC_RANK,
    syncRank,
  };
})();
