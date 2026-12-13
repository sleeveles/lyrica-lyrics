/* Lyrica lyrics search engine: tüm sağlayıcıları paralel toplar, sıralar, önbelleğe alır.
 * - Şarkı anahtarı değişirse eski istek iptal edilir (çağıran AbortController verir).
 * - Önbellekte sonuç varsa ağa hiç çıkılmaz.
 * - Her sağlayıcı kendi hatasını yutar; biri başarısız olursa diğerleri devam eder.
 */
(function () {
  const Lyrica = (window.Lyrica = window.Lyrica || {});

  const PROVIDER_LABELS = {
    amll: "AMLL TTML DB",
    lrclib: "LRCLIB",
  };

  function label(candidate) {
    if (!candidate) return "";
    return candidate.providerName || PROVIDER_LABELS[candidate.providerKey] || candidate.providerKey || "Bilinmeyen";
  }

  // Ayarda kapatılmamış sağlayıcılar etkindir.
  function enabledMap(settings) {
    const map = {};
    const src = (settings && settings.providers) || {};
    for (const key of Object.keys(src)) if (src[key] === false) map[key] = false;
    return map;
  }

  function abortError() {
    return Object.assign(new Error("aborted"), { name: "AbortError" });
  }

  // Aday listesinden seçim: kayıtlı id varsa o, yoksa en iyi aday.
  function pick(candidates, choiceId) {
    const list = candidates || [];
    if (!list.length) return null;
    if (choiceId) {
      const hit = list.find((c) => c.id === choiceId);
      if (hit) return hit;
    }
    return list[0];
  }

  // Kayıtlı seçim artık listede yoksa true (bozuk kaynak uyarısı için).
  function choiceMissing(candidates, choiceId) {
    if (!choiceId) return false;
    return !(candidates || []).some((c) => c.id === choiceId);
  }

  // Sağlayıcıları paralel başlatır; her biri bittiğinde kısmi sıralı liste bildirir.
  function combine(track, enabled, signal, onPartial) {
    const collected = [];
    const tasks = [];

    const add = (promise) => {
      const p = promise
        .then((list) => {
          if (signal && signal.aborted) return [];
          if (Array.isArray(list)) {
            for (const c of list) collected.push(c);
            if (onPartial && list.length) {
              try {
                onPartial(Lyrica.rank.sort(collected.slice(), track));
              } catch {}
            }
          }
          return list || [];
        })
        .catch((e) => {
          if (e && e.name === "AbortError") throw e;
          return [];
        });
      tasks.push(p);
      return p;
    };

    const s = Lyrica.sources;
    add(s.liriqo(track, enabled, signal)); // LiriQo kendi içinde sağlayıcı filtresi uygular
    if (enabled.amll !== false) add(s.amll(track, signal));
    if (enabled.lrclib !== false) add(s.lrclib(track, signal));

    return Promise.allSettled(tasks).then((results) => {
      for (const r of results) {
        if (r.status === "rejected" && r.reason && r.reason.name === "AbortError") throw r.reason;
      }
      return collected;
    });
  }

  async function search(track, opts = {}) {
    const { signal, settings, force = false, onPartial } = opts;
    if (!track) return { candidates: [], cached: false, key: "" };
    if (signal && signal.aborted) throw abortError();

    const enabled = enabledMap(settings);
    const isEnabled = (c) =>
      enabled[c.providerKey] !== false && !(c.platform === "amll" && enabled.amll === false);

    const key = Lyrica.cache.keyOf(track);
    if (!force) {
      const cached = Lyrica.cache.get(track);
      if (cached && cached.length) {
        const allowed = cached.filter(isEnabled);
        if (allowed.length) return { candidates: allowed, cached: true, key };
      }
    }

    const ctrl = signal || new AbortController().signal;
    const raw = await combine(track, enabled, ctrl, onPartial);
    if (signal && signal.aborted) throw abortError();

    const candidates = Lyrica.rank.sort(raw, track).filter(isEnabled);
    if (candidates.length) Lyrica.cache.set(track, candidates);
    return { candidates, cached: false, key };
  }

  Lyrica.search = { search, pick, label, choiceMissing, enabledMap, abortError };
})();
