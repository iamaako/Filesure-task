/*
 * FileSure company search engine. No dependencies, runs in the browser and in Node (for tests).
 *
 * How a query is matched, in plain words:
 *  1. Query and names are split into words and normalised: lower case, accents removed,
 *     "Pvt" = "Private", "Ltd" = "Limited".
 *  2. "Private", "Limited" and similar legal words are optional: nearly every company has them,
 *     so they must not decide the result.
 *  3. Every other query word has to match some word in the company's name (or former name):
 *     exactly, as the start of a word (typing in progress), or with a spelling mistake
 *     (1 to 2 edits depending on length, also comparing a "sounds-alike" spelling).
 *  4. If that fails, the words are glued together and compared with the glued name, which
 *     catches "blue peak" for "Bluepeak" and "bluepeakinfra" for "Bluepeak Infra".
 *  5. Anything that looks like a company number (CIN) is looked for inside the CIN,
 *     as a full number, a partial one, or a full one with a typo.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FSSearch = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const ALIAS = { pvt: 'private', pri: 'private', ltd: 'limited', lmt: 'limited' };
  const STOP = new Set(['private', 'limited', 'and', 'the', 'of', 'co', 'company']);
  const HAS_DIGIT = /\d/;
  const MAX_QUERY_TOKENS = 10;
  const NONE = [0, null];

  function stripMarks(s) {
    return s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
  }

  function normToken(t) {
    const x = stripMarks(t).toLowerCase();
    return ALIAS[x] || x;
  }

  // Splits a string into words and keeps their position, so matches can be highlighted later.
  function tokenize(str) {
    const out = [];
    const re = /[\p{L}\p{N}]+/gu;
    let m;
    while ((m = re.exec(str))) {
      out.push({ text: m[0], start: m.index, end: m.index + m[0].length, norm: normToken(m[0]) });
    }
    return out;
  }

  // A rough "how does it sound" spelling, so Kaveria = Kaveriya and Vasundra = Vasundhra.
  function fold(t) {
    return t
      .replace(/ph/g, 'f')
      .replace(/w/g, 'v')
      .replace(/y/g, 'i')
      .replace(/z/g, 'j')
      .replace(/([bcdgjkpt])h/g, '$1')
      .replace(/c(?![eiy])/g, 'k')
      .replace(/(.)\1+/g, '$1');
  }

  // Edit distance where swapping two neighbouring letters counts as one mistake.
  // Gives up early and returns max + 1 once the distance must exceed max.
  function distance(a, b, max) {
    const m = a.length, n = b.length;
    if (Math.abs(m - n) > max) return max + 1;
    let prev2 = null;
    let prev = Array.from({ length: n + 1 }, (_, j) => j);
    for (let i = 1; i <= m; i++) {
      const cur = [i];
      let rowMin = i;
      for (let j = 1; j <= n; j++) {
        const cost = a.charCodeAt(i - 1) === b.charCodeAt(j - 1) ? 0 : 1;
        let v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
        if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, prev2[j - 2] + 1);
        cur[j] = v;
        if (v < rowMin) rowMin = v;
      }
      if (rowMin > max) return max + 1;
      prev2 = prev;
      prev = cur;
    }
    return prev[n];
  }

  function maxEdits(len) {
    return len < 4 ? 0 : len <= 6 ? 1 : 2;
  }

  function makeTok(norm) {
    return { n: norm, f: fold(norm), stop: STOP.has(norm), digit: HAS_DIGIT.test(norm) };
  }

  // Compares one query word with one name word. Returns [score, kind].
  function matchToken(q, t) {
    if (q.n === t.n) return [1, 'exact'];
    if (q.n.length >= 2 && t.n.startsWith(q.n)) return [0.92, 'prefix'];
    if (q.digit || t.digit) return NONE;
    const L = q.n.length;
    if (L < 4) return NONE;
    const me = maxEdits(L);
    if (q.f === t.f) return [0.9, 'fuzzy'];
    const d = distance(q.n, t.n, me);
    if (d <= me) return [0.86 - 0.06 * (d - 1), 'fuzzy'];
    const df = distance(q.f, t.f, me);
    if (df <= me) return [0.8 - 0.06 * (df - 1), 'fuzzy'];
    if (L >= 6 && q.n[0] === t.n[0]) {
      // Half-typed word that also has a typo: compare with the start of the name word.
      // Needs 6+ letters and the same first letter, or "infra" would match "Indrayani" ("indra").
      for (const k of [L - 1, L, L + 1]) {
        if (k <= t.n.length && distance(q.n, t.n.slice(0, k), 1) <= 1) return [0.7, 'fuzzy'];
      }
    }
    return NONE;
  }

  // Every query word must match something in this name. Returns null when one does not.
  function evalWords(qtoks, doc) {
    let sum = 0;
    let fuzzy = false;
    const hits = new Map();
    const cinRanges = [];
    for (const q of qtoks) {
      let best = 0, kind = null, idx = -1;
      for (let i = 0; i < doc.toks.length; i++) {
        const [s, k] = matchToken(q, doc.toks[i]);
        if (s > best) { best = s; kind = k; idx = i; }
      }
      if (q.digit && q.n.length >= 3) {
        const at = doc.cinLower.indexOf(q.n);
        if (at >= 0 && best < 1) { best = 1; kind = 'cin'; cinRanges.push([at, at + q.n.length]); }
      }
      if (best === 0) return null;
      sum += best;
      if (kind === 'cin') continue;
      const mark = kind === 'fuzzy' ? 'fuzzy' : 'exact';
      if (hits.get(idx) !== 'exact') hits.set(idx, mark);
      if (mark === 'fuzzy') fuzzy = true;
    }
    const coverage = sum / qtoks.length;
    // Prefer names that have nothing extra: "Kaveriya Trading" beats "Kaveriya Trading India".
    const meaningful = doc.toks.filter((t) => !t.stop);
    let used = 0;
    hits.forEach((_, i) => { if (!doc.toks[i].stop) used++; });
    const precision = meaningful.length ? Math.min(1, used / meaningful.length) : 1;
    return { score: coverage * 0.85 + precision * 0.15, hits, fuzzy, cinRanges };
  }

  // Words glued together: "blue peak" -> "Bluepeak", "bluepeakinfra" -> "Bluepeak Infra".
  function evalGlued(qtoks, doc) {
    const cq = qtoks.map((q) => q.n).join('');
    if (cq.length < 5 || qtoks.some((q) => q.digit)) return null;
    const cd = doc.compact;
    let len = -1, fuzzy = false;
    if (cd.startsWith(cq)) len = cq.length;
    else if (cq.length >= 8 && cq[0] === cd[0]) {
      // Only long strings may have a typo here, or short words match unrelated prefixes.
      const me = cq.length >= 10 ? 2 : 1;
      for (const k of [cq.length, cq.length - 1, cq.length + 1]) {
        if (k <= cd.length && distance(cq, cd.slice(0, k), me) <= me) { len = k; fuzzy = true; break; }
      }
    }
    if (len < 0) return null;
    const hits = new Map();
    let offset = 0;
    doc.meaningful.forEach((i) => {
      if (offset < len) hits.set(i, fuzzy ? 'fuzzy' : 'exact');
      offset += doc.toks[i].n.length;
    });
    return { score: fuzzy ? 0.62 : 0.8, hits, fuzzy, cinRanges: [] };
  }

  // Company number typed whole or in part, e.g. "U16488TG1997PTC100685" or "100685".
  function evalCin(cq, doc) {
    if (cq.length < 4 || !HAS_DIGIT.test(cq)) return null;
    const at = doc.cin.indexOf(cq);
    if (at >= 0) {
      const score = cq.length === doc.cin.length ? 1 : at === 0 ? 0.95 : 0.9;
      return { score, hits: new Map(), fuzzy: false, cinRanges: [[at, at + cq.length]] };
    }
    if (cq.length >= 12) {
      for (const k of [cq.length, cq.length - 1, cq.length + 1]) {
        if (k <= doc.cin.length && distance(cq, doc.cin.slice(0, k), 2) <= 2) {
          return { score: 0.7, hits: new Map(), fuzzy: true, cinRanges: [[0, k]] };
        }
      }
    }
    return null;
  }

  function buildDoc(str, cin) {
    const toks = tokenize(str).map((t) => makeTok(t.norm));
    const meaningful = [];
    toks.forEach((t, i) => { if (!t.stop) meaningful.push(i); });
    return {
      toks,
      meaningful,
      compact: meaningful.map((i) => toks[i].n).join(''),
      cin,
      cinLower: cin.toLowerCase(),
    };
  }

  const STATUS_RANK = { Active: 0, 'Under Liquidation': 1, Amalgamated: 2, 'Strike Off': 3 };

  function createIndex(companies) {
    const vocab = new Set();
    const twins = new Map();
    const twinGroups = new Map(); // normalised name -> every company with that name
    const docs = companies.map((c) => {
      const cin = c.company_number.toUpperCase();
      const name = buildDoc(c.name, cin);
      const old = c.old_name ? buildDoc(c.old_name, cin) : null;
      for (const d of [name, old]) {
        if (d) d.toks.forEach((t) => { if (!t.stop && !t.digit) vocab.add(t.n); });
      }
      const key = name.toks.map((t) => t.n).join(' ');
      twins.set(key, (twins.get(key) || 0) + 1);
      if (!twinGroups.has(key)) twinGroups.set(key, []);
      twinGroups.get(key).push(c);
      return { company: c, name, old, cin, twinKey: key };
    });
    const vocabList = [...vocab];

    function parse(query) {
      const raw = String(query || '');
      const all = tokenize(raw);
      const toks = all.map((t) => makeTok(t.norm));
      let use = toks.filter((t) => !t.stop);
      if (!use.length) use = toks; // a query made only of "Private Limited" is searched literally
      const clipped = use.length > MAX_QUERY_TOKENS;
      return {
        raw,
        hasAny: all.length > 0,
        qtoks: use.slice(0, MAX_QUERY_TOKENS),
        compactCin: stripMarks(raw).toUpperCase().replace(/[^A-Z0-9]/g, ''),
        clipped,
      };
    }

    function evaluate(d, p) {
      const cands = [];
      const nameRes = evalWords(p.qtoks, d.name) || evalGlued(p.qtoks, d.name);
      if (nameRes) cands.push({ via: 'name', ...nameRes });
      if (d.old) {
        const o = evalWords(p.qtoks, d.old) || evalGlued(p.qtoks, d.old);
        if (o) cands.push({ via: 'old', ...o, score: o.score * 0.92 });
      }
      const cin = evalCin(p.compactCin, d.name);
      if (cin) cands.push({ via: 'cin', ...cin });
      if (!cands.length) return null;
      cands.sort((a, b) => b.score - a.score);
      const best = cands[0];
      const match = { name: null, old: null, cin: [] };
      for (const c of cands) {
        if (c.via === 'name') { match.name = c.hits; match.cin.push(...c.cinRanges); }
        else if (c.via === 'old') { match.old = c.hits; match.cin.push(...c.cinRanges); }
        else match.cin.push(...c.cinRanges);
      }
      return { company: d.company, score: best.score, via: best.via, fuzzy: best.fuzzy, match };
    }

    function byDefault(a, b) {
      return (
        b.score - a.score ||
        (STATUS_RANK[a.company.status] ?? 9) - (STATUS_RANK[b.company.status] ?? 9) ||
        a.company.name.localeCompare(b.company.name) ||
        b.company.incorporated.localeCompare(a.company.incorporated) ||
        a.company.company_number.localeCompare(b.company.company_number)
      );
    }

    function search(query) {
      const p = parse(query);
      if (!p.hasAny) return { valid: false, empty: !String(query || '').trim(), clipped: false, results: [] };
      const results = [];
      for (const d of docs) {
        const r = evaluate(d, p);
        if (r) results.push(r);
      }
      results.sort(byDefault);
      return { valid: true, empty: false, clipped: p.clipped, results };
    }

    function all() {
      return docs.map((d) => ({ company: d.company, score: 0, via: null, fuzzy: false, match: null }));
    }

    const docOf = new Map(docs.map((d) => [d.company, d]));
    function twinCount(company) {
      const d = docOf.get(company);
      return d ? twins.get(d.twinKey) : 1;
    }

    // Every company that has exactly the same name (including the company itself).
    function twinsOf(company) {
      const d = docOf.get(company);
      return d ? twinGroups.get(d.twinKey).slice() : [company];
    }

    // For queries with no result: fix unknown words using the words that exist in the data.
    function suggest(query) {
      const toks = tokenize(String(query || '')).slice(0, MAX_QUERY_TOKENS);
      if (!toks.length) return null;
      let changed = false;
      const out = [];
      for (const t of toks) {
        const n = t.norm;
        if (STOP.has(n) || HAS_DIGIT.test(n) || vocab.has(n)) { out.push(n); continue; }
        let best = null, bestD = Infinity;
        const limit = Math.max(1, Math.min(3, Math.floor(n.length * 0.35)));
        const f = fold(n);
        for (const w of vocabList) {
          const d = Math.min(distance(n, w, limit), distance(f, fold(w), limit));
          if (d < bestD) { bestD = d; best = w; }
        }
        if (best === null || bestD > limit) return null;
        out.push(best);
        changed = true;
      }
      if (!changed) return null;
      const q = out.join(' ');
      const r = search(q);
      return r.results.length ? { query: q, count: r.results.length } : null;
    }

    // For queries with no result: single words from the query that do find something.
    function partials(query) {
      const seen = new Set();
      const out = [];
      for (const t of tokenize(String(query || '')).slice(0, MAX_QUERY_TOKENS)) {
        if (STOP.has(t.norm) || seen.has(t.norm)) continue;
        seen.add(t.norm);
        const r = search(t.text);
        if (r.results.length) out.push({ query: t.text, count: r.results.length });
      }
      return out.sort((a, b) => a.count - b.count).slice(0, 3);
    }

    return { search, all, twinCount, twinsOf, suggest, partials, size: docs.length };
  }

  return { createIndex, tokenize, distance, fold, normToken };
});
