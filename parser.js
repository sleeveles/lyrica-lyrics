/* TTML -> satır/kelime çözümleyici. Bağımsız test edilebilir (test.html). */
const TTM_NS = "http://www.w3.org/ns/ttml#metadata";

function parseTime(value, frameRate, tickRate) {
  if (value == null) return null;
  const v = String(value).trim();
  if (!v) return null;
  if (v.includes(":")) {
    const p = v.split(":");
    let h = 0, m = 0, s = 0;
    if (p.length === 3) [h, m, s] = p.map(Number);
    else [m, s] = p.map(Number);
    const ms = (h * 3600 + m * 60 + s) * 1000;
    return Number.isFinite(ms) ? ms : null;
  }
  const m = v.match(/^([\d.]+)(ms|s|f|t)?$/);
  if (!m) return null;
  const n = parseFloat(m[1]);
  if (!Number.isFinite(n)) return null;
  switch (m[2]) {
    case "ms": return n;
    case "f": return (n / (frameRate || 30)) * 1000;
    case "t": return (n / (tickRate || 1)) * 1000;
    default: return n * 1000; // TTML'de yalın zaman ifadesi saniyedir
  }
}

function roleOf(el) {
  return el.getAttribute("ttm:role") || el.getAttributeNS(TTM_NS, "role") || "";
}

function agentOf(el) {
  return el.getAttribute("ttm:agent") || el.getAttributeNS(TTM_NS, "agent") || "";
}

// Şarkı sözü yazarı / sağlayıcı bilgisi (varsa) TTML başlığından okunur.
function parseCredits(doc) {
  const credits = { writers: [], provider: "" };
  const addWriter = (value) => {
    const text = String(value || "").trim();
    if (text && !credits.writers.includes(text)) credits.writers.push(text);
  };
  for (const el of Array.from(doc.getElementsByTagName("*"))) {
    const name = el.localName;
    if (name === "songwriter") {
      addWriter(el.textContent);
      continue;
    }
    if (name !== "meta") continue;
    const key = (el.getAttribute("key") || "").toLowerCase();
    const value = el.getAttribute("value") || "";
    if (/^(songwriter|songwriters|writer|writers|lyricist|composer)s?$/.test(key)) {
      String(value)
        .split(/\s*(?:;|,|&|\/)\s*/)
        .forEach(addWriter);
    }
    if (key === "ttmlauthorgithublogin" && value) credits.provider = value;
  }
  return credits;
}

function parseTTML(text) {
  let xml = String(text).replace(/^\uFEFF/, "").trim();
  const addNs = (ns, decl) => {
    if (!xml.includes("xmlns:" + ns + "=")) {
      xml = xml.replace(/<tt\b/, `<tt xmlns:${ns}="${decl}"`);
    }
  };
  addNs("ttm", TTM_NS);
  addNs("itunes", "http://music.apple.com/lyric-ttml-internal");
  addNs("amll", "http://www.example.com/ns/amll");

  const doc = new DOMParser().parseFromString(xml, "application/xml");
  if (doc.querySelector("parsererror")) throw new Error("TTML çözümlenemedi (geçersiz XML).");

  const tt = doc.getElementsByTagName("tt")[0];
  const frameRate = parseFloat(tt?.getAttribute("ttp:frameRate") || tt?.getAttribute("frameRate")) || 30;
  const tickRate = parseFloat(tt?.getAttribute("ttp:tickRate") || tt?.getAttribute("tickRate")) || 1;

  const lines = [];
  let romanPending = "";
  for (const p of Array.from(doc.getElementsByTagName("p"))) {
    const pRole = roleOf(p);
    if (pRole === "x-translation" || pRole === "x-bg") continue;
    if (pRole === "x-roman") {
      const roman = (p.textContent || "").replace(/\s+/g, " ").trim();
      if (roman) {
        const prev = lines[lines.length - 1];
        if (prev && !prev.roman) prev.roman = roman;
        else romanPending = roman;
      }
      continue;
    }

    let lineBegin = parseTime(p.getAttribute("begin"), frameRate, tickRate);
    let lineEnd = parseTime(p.getAttribute("end"), frameRate, tickRate);
    const lineDur = parseTime(p.getAttribute("dur"), frameRate, tickRate);
    if (lineEnd == null && lineBegin != null && lineDur != null) lineEnd = lineBegin + lineDur;

    const words = [];
    const romans = [];
    let out = "";
    let pendingSpace = false;
    const walk = (node) => {
      for (const child of Array.from(node.childNodes)) {
        if (child.nodeType === 3) {
          out += child.nodeValue;
          if (/\s/.test(child.nodeValue) && words.length) pendingSpace = true;
          continue;
        }
        if (child.nodeType !== 1) continue;
        const tag = child.localName;
        const role = roleOf(child);
        if (role === "x-translation" || role === "x-bg" || role.startsWith("x-spreaker")) continue;
        if (role === "x-roman") {
          const text = (child.textContent || "").replace(/\s+/g, " ").trim();
          if (text) romans.push(text);
          continue;
        }
        if (tag === "br") {
          out += " ";
          pendingSpace = true;
          continue;
        }
        if (tag === "span" && !Array.from(child.children).some((c) => c.localName === "span")) {
          const raw = child.textContent || "";
          if (!raw) continue;
          words.push({
            text: (pendingSpace ? " " : "") + raw,
            begin: parseTime(child.getAttribute("begin"), frameRate, tickRate),
            end: parseTime(child.getAttribute("end"), frameRate, tickRate),
          });
          pendingSpace = false;
          out += raw;
        } else {
          walk(child);
        }
      }
    };
    walk(p);

    const lineText = out.replace(/\s+/g, " ").trim();
    if (!lineText) continue;

    if (lineBegin == null) {
      const w = words.find((x) => x.begin != null);
      lineBegin = w ? w.begin : null;
    }
    if (lineEnd == null) {
      const w = [...words].reverse().find((x) => x.end != null);
      lineEnd = w ? w.end : null;
    }
    lines.push({
      text: lineText,
      begin: lineBegin,
      end: lineEnd,
      words,
      agent: agentOf(p),
      roman: romans.join(" ") || romanPending,
    });
    romanPending = "";
  }

  lines.sort((a, b) => (a.begin ?? Infinity) - (b.begin ?? Infinity));
  lines.forEach((line, i) => {
    if (line.end == null && lines[i + 1]?.begin != null) line.end = lines[i + 1].begin;
  });
  return { lines, credits: parseCredits(doc) };
}
