/* FileSure company search: page logic. The matching itself lives in search.js. */
(function () {
  'use strict';

  const { createIndex, tokenize } = window.FSSearch;
  const COMPANIES = window.FS_COMPANIES;
  const index = createIndex(COMPANIES);

  const PAGE_SIZE = 50;
  const MAX_QUERY = 120;
  const STATUSES = [
    { name: 'Active', cls: 'active' },
    { name: 'Under Liquidation', cls: 'liquidation' },
    { name: 'Amalgamated', cls: 'amalgamated' },
    { name: 'Strike Off', cls: 'strike' },
  ];
  const STATUS_CLASS = Object.fromEntries(STATUSES.map((s) => [s.name, s.cls]));
  const STATES = [...new Set(COMPANIES.map((c) => c.state))].sort((a, b) => a.localeCompare(b));
  const SORTS = [
    { id: 'relevance', label: 'Best match' },
    { id: 'name', label: 'Name, A to Z' },
    { id: 'newest', label: 'Newest first' },
    { id: 'oldest', label: 'Oldest first' },
    { id: 'capital', label: 'Paid-up capital, high to low' },
  ];
  const CSV_COLUMNS = ['company_number', 'name', 'old_name', 'state', 'incorporated', 'status', 'paid_up_capital_inr'];

  const $ = (id) => document.getElementById(id);
  const els = {
    form: $('search-form'), q: $('q'), clear: $('clear'), note: $('q-note'), examples: $('examples'),
    chips: $('status-chips'), state: $('state'), sort: $('sort'),
    summary: $('results-heading'), reset: $('reset'), csv: $('csv'), csvLabel: $('csv-label'),
    notice: $('notice'), panel: $('list-panel'), list: $('results'), empty: $('empty'),
    moreWrap: $('more-wrap'), more: $('more'), announce: $('announce'),
    landing: $('landing'), register: $('register'),
  };
  const reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const state = { q: '', statuses: new Set(), state: '', sort: null, shown: PAGE_SIZE };
  let current = { rows: [], total: 0 }; // rows currently matching (filtered and sorted)

  /* ---------- small helpers ---------- */

  function h(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  function plural(n, one, many) { return n === 1 ? one : many; }
  function num(n) { return n.toLocaleString('en-IN'); }

  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function fmtDate(iso) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
    return m ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}` : iso;
  }

  function trim2(n) { return String(Math.round(n * 100) / 100); }
  function fmtCapital(n) {
    if (n >= 1e7) return '₹' + trim2(n / 1e7) + ' crore';
    if (n >= 1e5) return '₹' + trim2(n / 1e5) + ' lakh';
    return '₹' + num(n);
  }

  /* ---------- text with highlighted matches ---------- */

  function highlightWords(text, hits) {
    const frag = document.createDocumentFragment();
    if (!hits || !hits.size) { frag.append(text); return frag; }
    let pos = 0;
    tokenize(text).forEach((t, i) => {
      const kind = hits.get(i);
      if (!kind) return;
      frag.append(text.slice(pos, t.start));
      const m = h('mark', kind === 'fuzzy' ? 'fuzzy' : '', t.text);
      if (kind === 'fuzzy') m.title = 'Close spelling match';
      frag.append(m);
      pos = t.end;
    });
    frag.append(text.slice(pos));
    return frag;
  }

  function highlightRanges(text, ranges) {
    const frag = document.createDocumentFragment();
    if (!ranges || !ranges.length) { frag.append(text); return frag; }
    const flags = new Array(text.length).fill(false);
    ranges.forEach(([s, e]) => { for (let i = s; i < e && i < flags.length; i++) flags[i] = true; });
    let i = 0;
    while (i < text.length) {
      let j = i;
      while (j < text.length && flags[j] === flags[i]) j++;
      const part = text.slice(i, j);
      frag.append(flags[i] ? h('mark', '', part) : part);
      i = j;
    }
    return frag;
  }

  /* ---------- icons ---------- */

  // Icons come from the sprite at the top of index.html.
  const SVG_NS = 'http://www.w3.org/2000/svg';
  function icon(name) {
    const s = document.createElementNS(SVG_NS, 'svg');
    s.setAttribute('class', 'icon');
    s.setAttribute('aria-hidden', 'true');
    const u = document.createElementNS(SVG_NS, 'use');
    u.setAttribute('href', '#i-' + name);
    s.append(u);
    return s;
  }

  /* ---------- querying ---------- */

  function runQuery() {
    const q = state.q;
    if (!q.trim()) return { kind: 'none', results: index.all(), search: null };
    const s = index.search(q);
    if (!s.valid) return { kind: 'invalid', results: [], search: s };
    return { kind: 'query', results: s.results, search: s };
  }

  const passStatus = (r) => !state.statuses.size || state.statuses.has(r.company.status);
  const passState = (r) => !state.state || r.company.state === state.state;

  function effectiveSort(hasQuery) {
    const wanted = state.sort || (hasQuery ? 'relevance' : 'name');
    return wanted === 'relevance' && !hasQuery ? 'name' : wanted;
  }

  function sortRows(rows, sortId) {
    if (sortId === 'relevance') return rows; // already ranked by the search engine
    const by = {
      name: (a, b) => a.company.name.localeCompare(b.company.name) || a.company.company_number.localeCompare(b.company.company_number),
      newest: (a, b) => b.company.incorporated.localeCompare(a.company.incorporated) || a.company.name.localeCompare(b.company.name),
      oldest: (a, b) => a.company.incorporated.localeCompare(b.company.incorporated) || a.company.name.localeCompare(b.company.name),
      capital: (a, b) => b.company.paid_up_capital_inr - a.company.paid_up_capital_inr || a.company.name.localeCompare(b.company.name),
    }[sortId];
    return rows.slice().sort(by);
  }

  /* ---------- rendering: controls ---------- */

  function renderChips(counts) {
    els.chips.textContent = '';
    STATUSES.forEach((s) => {
      const pressed = state.statuses.has(s.name);
      const b = h('button', 'chip');
      b.type = 'button';
      b.setAttribute('aria-pressed', String(pressed));
      b.dataset.status = s.name;
      if (!counts[s.name] && !pressed) b.classList.add('is-zero');
      const dot = h('span', 'chip-dot dot-' + s.cls);
      dot.setAttribute('aria-hidden', 'true');
      b.append(dot, h('span', 'label', s.name), h('span', 'count', num(counts[s.name] || 0)));
      els.chips.append(b);
    });
  }

  let lastStateKey = '';
  function renderStateSelect(counts, total) {
    const key = JSON.stringify([counts, total, state.state]);
    if (key === lastStateKey) return;
    lastStateKey = key;
    els.state.textContent = '';
    const all = h('option', '', `All states (${num(total)})`);
    all.value = '';
    els.state.append(all);
    STATES.forEach((name) => {
      const o = h('option', '', `${name} (${num(counts[name] || 0)})`);
      o.value = name;
      els.state.append(o);
    });
    els.state.value = state.state;
  }

  function renderSortSelect(hasQuery, effective) {
    if (!els.sort.options.length) {
      SORTS.forEach((s) => { const o = h('option', '', s.label); o.value = s.id; els.sort.append(o); });
    }
    els.sort.querySelector('option[value="relevance"]').disabled = !hasQuery;
    els.sort.value = effective;
  }

  /* ---------- rendering: results ---------- */

  function statusBadge(status) {
    return h('span', 'badge s-' + (STATUS_CLASS[status] || 'active'), status);
  }

  function copyCin(cin, btn) {
    const done = () => {
      btn.classList.add('done');
      btn.replaceChildren(icon('check'));
      els.announce.textContent = `Copied ${cin}`;
      setTimeout(() => { btn.classList.remove('done'); btn.replaceChildren(icon('copy')); }, 1600);
    };
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(cin).then(done, () => fallbackCopy(cin) && done());
    } else if (fallbackCopy(cin)) done();
  }
  function fallbackCopy(text) {
    const t = document.createElement('textarea');
    t.value = text; t.setAttribute('readonly', ''); t.style.position = 'fixed'; t.style.opacity = '0';
    document.body.append(t); t.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    t.remove();
    return ok;
  }

  function copyButton(cin) {
    const b = h('button', 'copy-btn');
    b.type = 'button';
    b.title = 'Copy company number';
    b.setAttribute('aria-label', 'Copy company number ' + cin);
    b.append(icon('copy'));
    b.addEventListener('click', () => copyCin(cin, b));
    return b;
  }

  // A labelled value, as used in result rows and in the look-alike cards.
  function factEl(cls, label, valueNode) {
    const d = h('div', 'fact ' + cls);
    d.append(h('dt', '', label));
    const dd = h('dd');
    dd.append(valueNode);
    d.append(dd);
    return d;
  }

  function capitalNode(n) {
    const s = h('span', '', fmtCapital(n));
    s.title = '₹' + num(n);
    return s;
  }

  function renderRow(r) {
    const c = r.company;
    const m = r.match || {};
    const li = h('li', 'company');
    li.tabIndex = -1;

    const main = h('div', 'c-main');
    const name = h('h3', 'c-name');
    name.append(highlightWords(c.name, m.name));
    main.append(name);

    if (c.old_name) {
      const p = h('p', 'c-former');
      p.append(h('span', 'lbl', 'Formerly'), highlightWords(c.old_name, m.old));
      main.append(p);
    }

    const cinRow = h('div', 'c-cin-row');
    const cin = h('code', 'cin');
    cin.append(highlightRanges(c.company_number, m.cin));
    cinRow.append(cin, copyButton(c.company_number));
    main.append(cinRow);

    const tags = h('div', 'c-tags');
    if (r.via === 'old') tags.append(h('span', 'tag', 'Matched former name'));
    const twins = index.twinCount(c);
    if (twins > 1) {
      const t = h('button', 'tag tag-btn');
      t.append(icon('twins'), `Same name as ${twins - 1} other ${plural(twins - 1, 'company', 'companies')}`);
      t.type = 'button';
      t.title = 'Compare all companies with this name';
      t.setAttribute('aria-haspopup', 'dialog');
      t.addEventListener('click', () => openTwins(c, true));
      tags.append(t);
    }
    if (tags.children.length) main.append(tags);

    const facts = h('dl', 'c-facts');
    facts.append(
      factEl('f-state', 'State', document.createTextNode(c.state)),
      factEl('f-inc', 'Incorporated', document.createTextNode(fmtDate(c.incorporated))),
      factEl('f-cap', 'Paid-up capital', capitalNode(c.paid_up_capital_inr)),
      factEl('f-status', 'Status', statusBadge(c.status))
    );

    li.append(main, facts);
    return li;
  }

  function renderList(appendFrom) {
    const rows = current.rows;
    const upto = Math.min(state.shown, rows.length);
    if (appendFrom == null) els.list.textContent = '';
    const start = appendFrom == null ? 0 : appendFrom;
    const frag = document.createDocumentFragment();
    for (let i = start; i < upto; i++) frag.append(renderRow(rows[i]));
    els.list.append(frag);

    const remaining = rows.length - upto;
    els.moreWrap.hidden = remaining <= 0;
    if (remaining > 0) {
      els.more.textContent = `Show ${Math.min(PAGE_SIZE, remaining)} more (${num(remaining)} left)`;
    }
    return upto;
  }

  /* ---------- rendering: summary, notices, empty states ---------- */

  function echo(q, truncate) {
    const s = h('span', 'q-echo' + (truncate ? ' truncate' : ''), '“' + q.trim() + '”');
    s.title = q.trim();
    return s;
  }

  function actionButton(label, onClick, cls) {
    const b = h('button', cls || 'btn', label);
    b.type = 'button';
    b.addEventListener('click', onClick);
    return b;
  }

  function filtersActive() { return state.statuses.size > 0 || state.state !== ''; }

  function renderSummary(kind, shownCount, baseCount) {
    const s = els.summary;
    s.textContent = '';
    const n = shownCount;
    if (kind === 'invalid') s.append('Nothing to search for yet');
    else if (kind === 'query') {
      if (n === 0) s.append('No companies found');
      else s.append(`${num(n)} ${plural(n, 'company matches', 'companies match')} `, echo(state.q, true));
    } else {
      s.append(`${num(n)} ${plural(n, 'company', 'companies')}`);
      if (filtersActive()) s.append(` of ${num(COMPANIES.length)}`);
    }
    return s.textContent;
  }

  function renderNotice(kind, searchRes, baseResults) {
    const n = els.notice;
    n.textContent = '';
    n.hidden = true;
    if (kind !== 'query') return;
    const parts = [];
    if (current.rows.length && baseResults.length && baseResults.every((r) => r.fuzzy)) {
      const box = h('p');
      box.append(h('strong', '', 'No exact spelling match. '), 'Showing close matches for ', echo(state.q, false), '.');
      const sg = index.suggest(state.q);
      if (sg && sg.query !== tokenize(state.q).map((t) => t.norm).join(' ')) {
        box.append(' Did you mean ');
        box.append(actionButton(sg.query, () => setQuery(sg.query, true), 'link-btn'));
        box.append('?');
      }
      parts.push(box);
    }
    if (searchRes.clipped) {
      parts.push(h('p', '', 'That is a long search. Only the first ten words were used.'));
    }
    if (parts.length) { n.append(...parts); n.hidden = false; }
  }

  function emptyShell(iconName, title) {
    const wrap = h('div', 'empty-inner');
    const badge = h('div', 'empty-icon');
    badge.append(icon(iconName));
    const t = h('h3');
    t.append(...[].concat(title));
    wrap.append(badge, t);
    return wrap;
  }

  function tipsList(items) {
    const ul = h('ul', 'tips');
    items.forEach((html) => { const li = h('li'); li.innerHTML = html; ul.append(li); });
    return ul;
  }

  function renderEmpty(kind, searchRes, unfilteredCount) {
    const e = els.empty;
    e.textContent = '';
    const showEmpty = current.rows.length === 0;
    e.hidden = !showEmpty;
    els.panel.hidden = showEmpty;
    els.examples.hidden = !(kind === 'none' || kind === 'invalid');
    if (!showEmpty) return;

    if (kind === 'invalid') {
      const w = emptyShell('alert', 'Type a name, a former name or a company number');
      w.append(h('p', '', 'Your search has no letters or numbers in it. Symbols like ! ? - are ignored.'));
      e.append(w);
      return;
    }

    if (kind === 'none') {
      const w = emptyShell('alert', 'No companies match these filters');
      w.append(h('p', '', 'Try a different status or state, or clear the filters to see all companies.'));
      const a = h('div', 'actions');
      a.append(actionButton('Clear filters', resetFilters, 'btn btn-primary'));
      w.append(a);
      e.append(w);
      return;
    }

    // A query with no results.
    const w = emptyShell('alert', ['No company matches ', echo(state.q, false)]);
    const actions = h('div', 'actions');

    if (unfilteredCount > 0) {
      w.append(h('p', '', `${num(unfilteredCount)} ${plural(unfilteredCount, 'company matches', 'companies match')} your search, but ${plural(unfilteredCount, 'it is', 'they are')} hidden by the filters you chose.`));
      actions.append(actionButton('Clear filters and show them', resetFilters, 'btn btn-primary'));
      w.append(actions);
      e.append(w);
      return;
    }

    const sg = index.suggest(state.q);
    if (sg) {
      const p = h('p');
      p.append('Did you mean ');
      p.append(actionButton(sg.query, () => setQuery(sg.query, true), 'link-btn'));
      p.append(`? That finds ${num(sg.count)} ${plural(sg.count, 'company', 'companies')}.`);
      w.append(p);
    } else {
      w.append(h('p', '', 'We looked at names, former names and company numbers, allowing for spelling mistakes.'));
    }

    const partials = index.partials(state.q);
    if (partials.length) {
      w.append(h('h4', '', 'Search for part of it'));
      const row = h('div', 'actions');
      partials.forEach((p) => row.append(actionButton(`${p.query} (${num(p.count)})`, () => setQuery(p.query, true), 'btn')));
      w.append(row);
    }

    w.append(h('h4', '', 'Things to try'));
    w.append(tipsList([
      '<b>Fewer words.</b> The first word of a company name is usually enough.',
      '<b>The old name.</b> Companies that were renamed can still be found by their earlier name.',
      '<b>The company number.</b> Paste a CIN, or just its last six digits.',
      '<b>Skip “Private Limited”.</b> It is added to nearly every name, so there is no need to type it.',
    ]));
    actions.append(actionButton('Clear search and show all companies', () => setQuery('', true), 'btn'));
    w.append(actions);
    e.append(w);
  }

  function renderNote(kind) {
    const len = state.q.length;
    els.note.className = 'q-note';
    if (kind === 'invalid') {
      els.note.classList.add('warn');
      els.note.textContent = 'Use letters or numbers. Symbols are ignored.';
    } else if (len >= MAX_QUERY) {
      els.note.classList.add('warn');
      els.note.textContent = `Search is limited to ${MAX_QUERY} characters.`;
    } else {
      els.note.classList.add('hint-only');
      els.note.textContent = '';
      els.note.append('Press ', Object.assign(document.createElement('kbd'), { textContent: '/' }), ' to search from anywhere.');
    }
  }

  /* ---------- main render ---------- */

  function render() {
    const { kind, results, search } = runQuery();
    const hasQuery = kind === 'query';

    // Counts for the filters: each facet ignores its own filter so users can see what a click would give.
    const statusCounts = {};
    const stateCounts = {};
    for (const r of results) {
      if (passState(r)) statusCounts[r.company.status] = (statusCounts[r.company.status] || 0) + 1;
      if (passStatus(r)) stateCounts[r.company.state] = (stateCounts[r.company.state] || 0) + 1;
    }
    const matched = results.filter((r) => passStatus(r) && passState(r));
    const unfilteredCount = results.length;

    const sortId = effectiveSort(hasQuery);
    current = { rows: sortRows(matched, sortId), total: results.length };

    renderChips(statusCounts);
    renderStateSelect(stateCounts, Object.values(stateCounts).reduce((a, b) => a + b, 0));
    renderSortSelect(hasQuery, sortId);

    els.clear.hidden = !state.q;
    els.landing.hidden = state.q.trim() !== ''; // the landing tiles make way for results while searching
    els.q.setAttribute('aria-invalid', String(kind === 'invalid'));
    renderNote(kind);

    const text = renderSummary(kind, matched.length, results.length);
    renderNotice(kind, search || {}, results);
    renderEmpty(kind, search, unfilteredCount);
    renderList();

    els.reset.hidden = !filtersActive();

    // CSV button: always says exactly what it will download.
    const n = current.rows.length;
    els.csv.disabled = n === 0;
    els.csvLabel.textContent = n === COMPANIES.length ? `Download all ${num(n)} (CSV)` : `Download ${num(n)} ${plural(n, 'result', 'results')} (CSV)`;
    els.csv.title = n === 0 ? 'Nothing to download' : 'Download exactly what is listed here as a CSV file';

    els.announce.textContent = text;
    syncUrl();
  }

  /* ---------- actions ---------- */

  function setQuery(q, focus) {
    state.q = q.slice(0, MAX_QUERY);
    state.shown = PAGE_SIZE;
    els.q.value = state.q;
    render();
    if (focus) { els.q.focus(); }
  }

  function resetFilters() {
    state.statuses.clear();
    state.state = '';
    state.shown = PAGE_SIZE;
    render();
  }

  function csvCell(v) {
    if (typeof v === 'number') return String(v);
    let s = String(v == null ? '' : v);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // stop spreadsheets from running text as a formula
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }

  function downloadCsv(rows) {
    if (!rows.length) return;
    const lines = [CSV_COLUMNS.join(',')];
    rows.forEach((r) => lines.push(CSV_COLUMNS.map((k) => csvCell(r.company[k])).join(',')));
    // BOM so Excel reads the file as UTF-8.
    const blob = new Blob(['\uFEFF' + lines.join('\r\n') + '\r\n'], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const stamp = new Date().toISOString().slice(0, 10);
    a.href = url;
    a.download = rows.length === COMPANIES.length ? `filesure-companies-${stamp}.csv` : `filesure-companies-filtered-${stamp}.csv`;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    els.announce.textContent = `Downloaded ${rows.length} ${plural(rows.length, 'company', 'companies')}`;
  }

  /* ---------- URL (shareable searches) ---------- */

  function syncUrl() {
    const p = new URLSearchParams();
    if (state.q.trim()) p.set('q', state.q);
    if (state.statuses.size) p.set('status', [...state.statuses].join('|'));
    if (state.state) p.set('state', state.state);
    if (state.sort) p.set('sort', state.sort);
    const qs = p.toString();
    try { history.replaceState(null, '', qs ? '?' + qs : location.pathname); } catch (e) { /* file:// or sandbox */ }
  }

  function readUrl() {
    let p;
    try { p = new URLSearchParams(location.search); } catch (e) { return; }
    state.q = (p.get('q') || '').slice(0, MAX_QUERY);
    (p.get('status') || '').split('|').forEach((s) => { if (STATUS_CLASS[s]) state.statuses.add(s); });
    const st = p.get('state');
    if (st && STATES.includes(st)) state.state = st;
    const so = p.get('sort');
    if (so && SORTS.some((x) => x.id === so)) state.sort = so;
  }

  /* ---------- events ---------- */

  els.form.addEventListener('submit', (e) => { e.preventDefault(); els.q.blur(); els.summary.focus({ preventScroll: false }); });
  els.q.addEventListener('input', () => { state.q = els.q.value; state.shown = PAGE_SIZE; render(); });
  els.q.addEventListener('keydown', (e) => { if (e.key === 'Escape' && state.q) { e.preventDefault(); setQuery('', false); } });
  els.clear.addEventListener('click', () => setQuery('', true));

  els.examples.addEventListener('click', (e) => {
    const b = e.target.closest('.example');
    if (b) setQuery(b.dataset.q, true);
  });

  els.chips.addEventListener('click', (e) => {
    const b = e.target.closest('.chip');
    if (!b) return;
    const s = b.dataset.status;
    if (state.statuses.has(s)) state.statuses.delete(s); else state.statuses.add(s);
    state.shown = PAGE_SIZE;
    render();
    els.chips.querySelector(`[data-status="${s}"]`).focus();
  });

  els.state.addEventListener('change', () => { state.state = els.state.value; state.shown = PAGE_SIZE; render(); });
  els.sort.addEventListener('change', () => { state.sort = els.sort.value; state.shown = PAGE_SIZE; render(); });
  els.reset.addEventListener('click', resetFilters);
  els.csv.addEventListener('click', () => downloadCsv(current.rows));
  const ALL_ROWS = index.all();
  $('csv-all').addEventListener('click', () => downloadCsv(ALL_ROWS));
  $('nav-csv').addEventListener('click', () => downloadCsv(current.rows));
  $('nav-landing').addEventListener('click', () => { if (els.landing.hidden) setQuery('', false); });

  els.more.addEventListener('click', () => {
    const before = Math.min(state.shown, current.rows.length);
    state.shown += PAGE_SIZE;
    const after = renderList(before);
    const first = els.list.children[before];
    if (first) first.focus({ preventScroll: false });
    els.announce.textContent = `Showing ${num(after)} of ${num(current.rows.length)}`;
  });

  document.addEventListener('keydown', (e) => {
    if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return;
    const t = e.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
    e.preventDefault();
    els.q.focus();
    els.q.select();
  });

  /* ---------- look-alikes dialog ---------- */

  const dlg = $('twins-dialog');
  let dialogName = '';

  function twinCard(c, selected) {
    const li = h('li', 'twin-card' + (selected ? ' is-selected' : ''));
    const top = h('div', 'tc-top');
    top.append(statusBadge(c.status));
    if (selected) top.append(h('span', 'tag', 'The one you clicked'));
    li.append(top);

    const cinRow = h('div', 'c-cin-row');
    cinRow.append(h('code', 'cin', c.company_number), copyButton(c.company_number));
    li.append(cinRow);

    if (c.old_name) {
      const p = h('p', 'c-former');
      p.append(h('span', 'lbl', 'Formerly'), c.old_name);
      li.append(p);
    }

    const facts = h('dl', 'tc-facts');
    facts.append(
      factEl('', 'State', document.createTextNode(c.state)),
      factEl('', 'Incorporated', document.createTextNode(fmtDate(c.incorporated))),
      factEl('', 'Paid-up capital', capitalNode(c.paid_up_capital_inr))
    );
    li.append(facts);
    return li;
  }

  // Opens over the page, so the list, filters and landing tiles behind it stay exactly as they were.
  function openTwins(company, markSelected) {
    const order = STATUSES.map((s) => s.name);
    const list = index.twinsOf(company).sort((a, b) =>
      (b === company) - (a === company) ||
      order.indexOf(a.status) - order.indexOf(b.status) ||
      b.incorporated.localeCompare(a.incorporated));
    dialogName = company.name;
    $('twins-title').textContent = company.name;
    $('twins-sub').textContent = `${list.length} separate companies share this exact name. Here is what tells them apart.`;
    const ul = $('twin-cards');
    ul.textContent = '';
    list.forEach((c) => ul.append(twinCard(c, markSelected && c === company)));
    ul.scrollTop = 0;
    if (!dlg.open) dlg.showModal();
  }

  $('twins-close').addEventListener('click', () => dlg.close());
  $('twins-done').addEventListener('click', () => dlg.close());
  $('twins-list').addEventListener('click', () => { dlg.close(); goTo({ q: dialogName }); });
  dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); }); // click on the dark backdrop

  /* ---------- landing page (bento tiles) ---------- */

  // Jump to a search or a filter from a tile, then bring the results into view.
  function goTo({ q = '', statuses = [], stateName = '' }) {
    state.q = q.slice(0, MAX_QUERY);
    state.statuses = new Set(statuses);
    state.state = stateName;
    state.shown = PAGE_SIZE;
    els.q.value = state.q;
    render();
    const target = state.q.trim() ? $('top') : els.register;
    target.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'start' });
    els.summary.focus({ preventScroll: true });
  }

  const STATUS_COLOR = { active: 'var(--green)', liquidation: 'var(--amber)', amalgamated: 'var(--blue)', strike: 'var(--red)' };

  function buildStats() {
    $('st-companies').textContent = num(COMPANIES.length);
    $('st-states').textContent = String(STATES.length);
    const years = COMPANIES.map((c) => Number(c.incorporated.slice(0, 4)));
    $('st-years').textContent = `${Math.min(...years)}–${Math.max(...years)}`;
  }

  function buildStatusTile() {
    const counts = {};
    COMPANIES.forEach((c) => { counts[c.status] = (counts[c.status] || 0) + 1; });
    const bar = $('statusbar');
    const legend = $('legend');
    STATUSES.forEach((s) => {
      const n = counts[s.name] || 0;
      const label = `${s.name}: ${num(n)} companies. Show them.`;

      const seg = h('button', 'seg', String(n));
      seg.type = 'button';
      seg.style.flexGrow = String(n);
      seg.style.background = STATUS_COLOR[s.cls];
      seg.title = label;
      seg.setAttribute('aria-label', label);
      seg.addEventListener('click', () => goTo({ statuses: [s.name] }));
      bar.append(seg);

      const li = h('li');
      const b = h('button');
      b.type = 'button';
      b.setAttribute('aria-label', label);
      b.append(statusBadge(s.name), h('span', 'num', num(n)), h('span', 'pct', Math.round((n / COMPANIES.length) * 100) + '%'));
      b.addEventListener('click', () => goTo({ statuses: [s.name] }));
      li.append(b);
      legend.append(li);
    });
  }

  function buildLedger() {
    const counts = {};
    COMPANIES.forEach((c) => { counts[c.state] = (counts[c.state] || 0) + 1; });
    const ul = $('ledger');
    Object.keys(counts)
      .sort((a, b) => counts[b] - counts[a] || a.localeCompare(b))
      .forEach((name) => {
        const li = h('li');
        const b = h('button');
        b.type = 'button';
        b.title = `Show the ${counts[name]} companies registered in ${name}`;
        b.append(h('span', 'name', name), h('span', 'leader'), h('span', 'num', String(counts[name])));
        b.addEventListener('click', () => goTo({ stateName: name }));
        li.append(b);
        ul.append(li);
      });
  }

  function buildTwins() {
    const groups = new Map();
    COMPANIES.forEach((c) => { (groups.get(c.name) || groups.set(c.name, []).get(c.name)).push(c); });
    let best = null;
    groups.forEach((list, name) => { if (!best || list.length > best.list.length) best = { name, list }; });
    if (!best) return;
    const distinct = new Set(best.list.map((c) => c.state)).size;
    $('twins-text').textContent = `“${best.name}” is registered ${best.list.length} times, in ${distinct} different states. Each one is a separate company.`;
    const ul = $('twin-stamps');
    best.list.forEach((c) => {
      const li = h('li', '', c.company_number.slice(6, 8));
      li.title = `${c.state}, ${c.status}`;
      ul.append(li);
    });
    $('twins-go').addEventListener('click', () => openTwins(best.list[0], false));
  }

  function buildCinAnatomy() {
    const sample = COMPANIES.find((c) => c.company_number === 'U16488TG1997PTC100685') || COMPANIES[0];
    const m = /^([LU])(\d{5})([A-Z]{2})(\d{4})([A-Z]{3})(\d{6})$/.exec(sample.company_number);
    if (!m) return;
    const labels = ['Listed?', 'Industry', 'State', 'Year', 'Type', 'Serial'];
    const box = $('cin-anatomy');
    m.slice(1).forEach((chars, i) => {
      const part = h('div', 'cin-part');
      part.append(h('span', 'cin-chars', chars), h('span', 'cin-label', labels[i]));
      box.append(part);
    });
    box.setAttribute('aria-label', `Company number ${sample.company_number}: ${m.slice(1).map((c, i) => labels[i] + ' ' + c).join(', ')}`);
  }

  // The "spelling desk" tile types real searches and shows what the engine really returns.
  function buildTypewriter() {
    const textEl = $('tw-text');
    const resEl = $('tw-result');
    const samples = ['Kaveria Tradng', 'Vasundra Chemicls', 'blue peak infra', 'Harbourly Electrcals'];
    const outcomes = samples.map((q) => {
      const r = index.search(q).results;
      return { top: r[0] ? r[0].company.name : '', more: Math.max(0, r.length - 1), via: r[0] ? r[0].via : null };
    });
    let current = samples[0];
    $('tw-try').addEventListener('click', () => goTo({ q: current }));

    function showResult(i) {
      const o = outcomes[i];
      resEl.textContent = '';
      resEl.append(o.top);
      const note = o.via === 'old' ? 'Found by a former name' : o.more > 0 ? `and ${o.more} more with a similar name` : '';
      if (note) resEl.append(h('small', '', note));
    }

    if (reduceMotion) { textEl.textContent = samples[0]; showResult(0); return; }

    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    (async function loop() {
      for (let i = 0; ; i = (i + 1) % samples.length) {
        while (document.hidden || els.landing.hidden) await sleep(700);
        const s = samples[i];
        current = s;
        resEl.textContent = '';
        for (let k = 1; k <= s.length; k++) { textEl.textContent = s.slice(0, k); await sleep(60 + Math.random() * 60); }
        await sleep(450);
        showResult(i);
        await sleep(2800);
        for (let k = s.length - 1; k >= 0; k--) { textEl.textContent = s.slice(0, k); await sleep(20); }
        resEl.textContent = '';
        await sleep(350);
      }
    })();
  }

  document.querySelectorAll('[data-go-q]').forEach((b) => b.addEventListener('click', () => goTo({ q: b.dataset.goQ })));

  (function setDate() {
    const d = new Date();
    const t = $('today');
    t.textContent = d.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    t.dateTime = d.toISOString().slice(0, 10);
  })();

  buildStats();
  buildStatusTile();
  buildLedger();
  buildTwins();
  buildCinAnatomy();
  buildTypewriter();

  readUrl();
  els.q.value = state.q;
  render();
})();
