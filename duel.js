/* Alliance Duel tab. Loads data/duel.enc.json (written by scripts/duel.py, decrypted in the browser with the same
   master password as the rest of the site). Snapshot data only: nothing here is live or predicted.
   Routes: #duel (current week), #duel/history, #duel/history/<monday>. */
const Duel = (() => {
  const BUNDLE_URL = 'data/duel.enc.json';
  const state = {q: '', who: '', sort: 'week'};
  let data = null, loading = null;

  const esc = v => v == null ? '' : String(v).replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
  const num = v => Number.isFinite(v) ? v.toLocaleString('en-US') : '<span class="dl-faint">no data</span>';
  const at = s => new Date(s).toLocaleString('en-GB', {timeZone: 'UTC', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit'}) + ' UTC';
  const day = s => new Date(s).toLocaleDateString('en-GB', {timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short'});
  const fold = v => String(v ?? '').replace(/[\s\p{Cc}\p{Cf}]/gu, '').toLocaleLowerCase();

  const owns = hash => /^#?duel(\/|$)/.test(hash || '');
  const parse = hash => {
    const m = /^#?duel(?:\/(history)(?:\/(\d{4}-\d\d-\d\d))?)?/.exec(hash || '') || [];
    return {tab: m[1] ? 'history' : 'current', monday: m[2] || ''};
  };
  // The game day starts 02:00 UTC, so the week does too. "Current" comes from today's date, not from the newest
  // snapshot: an old week drops into History by itself, without a new deploy.
  const mondayOf = now => {
    const d = new Date(now - 2 * 3600e3);
    d.setUTCDate(d.getUTCDate() - (d.getUTCDay() + 6) % 7);
    return d.toISOString().slice(0, 10);
  };
  const split = (d, now) => {
    const monday = mondayOf(now);
    return {current: d.weeks.find(w => w.monday === monday) || null, past: d.weeks.filter(w => w.monday < monday)};
  };
  const seasonOver = (d, now) => !!(d.season && d.season.ends && now > Date.parse(d.season.ends));

  const card = (title, asof, body) => `<section class="dl-card"><h2>${esc(title)}</h2>${asof ? `<p class="dl-asof">${asof}</p>` : ''}${body}</section>`;
  const table = (head, rows) => `<div class="dl-scroll"><table class="dl-table"><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table></div>`;

  function matchHtml(w, isNow) {
    if (!w.snapshots) return card(isNow ? 'This week' : 'Week totals', '', '<p>No points snapshot for this week yet. The opponent appears once it is captured.</p>');
    const today = isNow && w.gameDay <= 6;                      // otherwise compare week totals, never one part day
    const key = today ? 'today' : 'week';
    const a = w.totals[w.own], b = w.opp ? w.totals[w.opp] : null;
    const side = (tag, t, cls) => !t ? `<div class="dl-side ${cls}"><b>Opponent not yet seen in a snapshot</b></div>` :
      `<div class="dl-side ${cls}"><b>#${esc(t.server)} [${esc(tag)}] ${esc(t.name)}</b>
        <div class="dl-big">${num(t[key])}</div><div class="dl-faint">${today ? `day ${w.gameDay} points when captured` : 'week points at last snapshot'}</div>
        ${today ? `<div>Week so far: ${num(t.week)}</div><div>Top scorer of the day: ${esc(t.mvp ?? 'no data')} (${num(t.mvpPoints)})</div>` : ''}</div>`;
    const sum = a && b ? a[key] + b[key] : 0, pct = sum ? Math.round(100 * a[key] / sum) : null;
    return card(isNow ? 'This week' : 'Week totals', `Snapshot ${at(w.asOf)}. Totals and top scorers are calculated from player rows.`,
      `<div class="dl-vs">${side(w.own, a, 'own')}${side(w.opp, b, 'opp')}</div>` +
      (pct == null ? '' : `<div class="dl-bar" role="img" aria-label="${pct}% to ${100 - pct}%"><i style="width:${pct}%"></i></div><div class="dl-asof">${pct}% / ${100 - pct}%</div>`));
  }

  function daysHtml(w) {
    const s = w.schedule;
    let won = 0;
    const rows = w.days.map((d, i) => {
      const g = s && s.days[i];
      if (g && g.result === 'Won') won += g.points;
      const basis = d.kind === 'calc' ? 'Calculated' : d.kind === 'seen' ? `Part day, ${at(d.asOf)}`
        : d.combinedTo ? `Only known combined to day ${d.combinedTo}` : 'Not captured';
      const result = !s || !g ? 'Not captured' : g.result ? `<span class="${g.result === 'Won' ? 'dl-good' : 'dl-bad'}">${esc(g.result)}</span>`
        : g.finished ? 'Not captured' : 'Not finished at snapshot';
      return `<tr><td>${i + 1}. ${day(d.date)}</td><td>${g && g.name ? esc(g.name) : '<span class="dl-faint">not captured</span>'}</td><td class="num">${g ? esc(g.points) : ''}</td>
        <td>${result}</td><td class="num">${num(w.totals[w.own]?.days[i])}</td><td class="num">${num(w.opp ? w.totals[w.opp]?.days[i] : null)}</td><td class="dl-faint">${basis}</td></tr>`;
    }).join('');
    return card('Day by day',
      (s ? `Schedule snapshot ${at(s.asOf)}. Our winning points recorded: ${won}. The opponent's winning points are not in the data.` : 'The schedule was not captured for this week.')
      + ' "Calculated" means weekly minus daily points; it can miss players who left the alliance.',
      table(`<th>Day</th><th>Competition</th><th class="num">Win pts</th><th>Our result</th><th class="num">[${esc(w.own)}]</th><th class="num">[${esc(w.opp ?? '?')}]</th><th>Basis</th>`, rows));
  }

  function playerRows(w, st) {
    const who = st.who === w.opp ? w.opp : w.own;
    const val = p => st.sort === 'week' ? p.week : st.sort === 'today' ? p.today : p.days[+st.sort];
    const needle = fold(st.q);
    return w.players.filter(p => p.a === who).sort((x, y) => (val(y) ?? -1) - (val(x) ?? -1))
      .map((p, i) => ({p, rank: i + 1})).filter(r => !needle || fold(r.p.n).includes(needle));
  }

  function playersTable(w, st) {
    const cols = w.days.map((d, i) => ({d, i})).filter(c => c.d.kind === 'calc');
    const th = (k, label) => `<th class="num" aria-sort="${st.sort === k ? 'descending' : 'none'}"><button type="button" class="dl-sort" data-sort="${k}">${label}${st.sort === k ? ' ▼' : ''}</button></th>`;
    const rows = playerRows(w, st).map(({p, rank}) => `<tr><td>${rank}</td><td><a class="dl-name" href="#p/${encodeURIComponent(p.u)}">${esc(p.n)}</a></td>
      <td class="num">${num(p.week)}</td><td class="num">${num(p.today)}</td>${cols.map(c => `<td class="num">${num(p.days[c.i])}</td>`).join('')}</tr>`).join('');
    return table(`<th>#</th><th>Commander</th>${th('week', 'Week')}${th('today', w.gameDay <= 6 ? `Day ${w.gameDay} when captured` : 'Last daily')}${cols.map(c => th(String(c.i), `Day ${c.i + 1}`)).join('')}`,
      rows || `<tr><td colspan="${4 + cols.length}">No matching commander.</td></tr>`);
  }

  function playersHtml(w, st) {
    if (!w.snapshots) return '';
    const who = st.who === w.opp ? w.opp : w.own;
    return card('Players', `Snapshot ${at(w.asOf)}. Day columns are calculated; days that cannot be worked out are not shown.`,
      `<div class="dl-btns">${[w.own, w.opp].filter(Boolean).map(t => `<button type="button" data-who="${esc(t)}" aria-pressed="${t === who}">[${esc(t)}]</button>`).join('')}</div>
       <div id="dlplayers">${playersTable(w, st)}</div>`);
  }

  // Victory reward thresholds shown on the game's Victory Reward screen.
  const WEEK_MIN = 120000, DAY_MIN = 3000;
  function thresholdsHtml(w, roster) {
    if (!roster || !w.snapshots) return '';
    const mine = new Map(w.players.filter(p => p.a === w.own).map(p => [p.u, p]));
    const low = roster.members.filter(m => (mine.get(m.u)?.week ?? 0) < WEEK_MIN)
      .sort((a, b) => (mine.get(a.u)?.week ?? 0) - (mine.get(b.u)?.week ?? 0));
    const daily = w.days.map((d, i) => {
      if (d.kind !== 'calc') return '';
      const names = roster.members.filter(m => (mine.get(m.u)?.days[i] ?? 0) < DAY_MIN).map(m => esc(m.n));
      return `<p><b>Day ${i + 1}, under 3,000 (${names.length}):</b> ${names.join(', ') || 'none'}</p>`;
    }).join('') || '<p class="dl-faint">No completed day can be calculated yet.</p>';
    return card('Below victory reward thresholds',
      `Our alliance only. Member list snapshot ${at(roster.asOf)}; points snapshot ${at(w.asOf)}. Members who joined or left since may be wrong.`,
      `<p><b>Under 120,000 for the week so far (${low.length} of ${roster.members.length}).</b> The week may not be over.</p>`
      + (low.length ? table('<th>Commander</th><th class="num">Week so far</th>', low.map(m => `<tr><td>${esc(m.n)}</td><td class="num">${mine.has(m.u) ? num(mine.get(m.u).week) : '<span class="dl-faint">not on ranking list</span>'}</td></tr>`).join('')) : '')
      + daily);
  }

  function standingsHtml(d) {
    const s = d.standings.at(-1);
    if (!s) return card('Strongest Alliance standings', '', '<p>No snapshot yet.</p>');
    return card('Strongest Alliance standings', `Our group only. Snapshot ${at(s.asOf)}${d.season ? `. Season ${esc(d.season.label)}` : ''}.`,
      table('<th class="num">Rank</th><th>Alliance</th><th class="num">Duel wins</th><th class="num">All-Out War wins</th><th class="num">Tier points</th>',
        s.rows.map(r => `<tr class="${r.a === d.own ? 'dl-own' : ''}"><td class="num">${esc(r.rank)}</td><td>#${esc(r.s)} [${esc(r.a)}] ${esc(r.name)}</td><td class="num">${esc(r.duel)}</td><td class="num">${esc(r.war)}</td><td class="num">${num(r.tier)}</td></tr>`).join('')));
  }

  function trendHtml(d) {
    const rows = d.standings.slice().reverse().map(s => {
      const r = s.rows.find(x => x.a === d.own);
      return r ? `<tr><td>${at(s.asOf)}</td><td class="num">${esc(r.rank)}</td><td class="num">${esc(r.duel)}</td><td class="num">${esc(r.war)}</td><td class="num">${num(r.tier)}</td></tr>` : '';
    }).join('');
    return card('Standings over time', 'Our alliance, one line per snapshot.',
      table('<th>Snapshot</th><th class="num">Rank</th><th class="num">Duel wins</th><th class="num">All-Out War wins</th><th class="num">Tier points</th>', rows));
  }

  function warHtml(d) {
    const w = d.war;
    if (!w) return card('All-Out War battle record', '', '<p>No snapshot yet.</p>');
    const side = x => `#${esc(x.s)} [${esc(x.a)}] ${esc(x.name)}`;
    return card('All-Out War battle record', `Latest snapshot ${at(w.asOf)}. War time shows only where the battle's "More info" was opened.`,
      table('<th>Round</th><th>Winner</th><th class="num">Tier pts</th><th>Loser</th><th class="num">Tier pts</th><th>War time</th><th>First captured</th>',
        w.rows.map(r => `<tr class="${[r.win, r.lose].some(x => x.a === d.own) ? 'dl-own' : ''}"><td>${esc(r.round)}</td><td>${side(r.win)}</td><td class="num dl-good">+${esc(r.win.change)}</td>
          <td>${side(r.lose)}</td><td class="num dl-bad">${esc(r.lose.change)}</td><td class="dl-faint">${r.start ? at(r.start) : 'not captured'}</td><td class="dl-faint">${at(r.seen)}</td></tr>`).join('')));
  }

  function latestSnapshot(d) {
    return [...d.weeks.map(w => w.asOf), d.standings.at(-1)?.asOf, d.war?.asOf].filter(Boolean).sort().at(-1) || null;
  }

  function pageHtml(d, route, st, now) {
    const {current, past} = split(d, now);
    const latest = latestSnapshot(d);
    const head = `<section class="database-heading"><p class="eyebrow">INTELLIGENCE / STRONGEST ALLIANCE</p><h1>ALLIANCE <span>DUEL</span><span class="database-dot">.</span></h1>
      <p>Alliance Duel, Strongest Alliance standings and All-Out War.</p></section>
      <div class="dl-note" role="note"><b>Snapshot data, not live.</b> Latest snapshot ${latest ? at(latest) : 'none'}. Each panel shows its own time.</div>
      <nav class="dl-btns" aria-label="Alliance Duel sections"><a href="#duel" ${route.tab === 'current' ? 'aria-current="true"' : ''}>Current</a><a href="#duel/history" ${route.tab === 'history' ? 'aria-current="true"' : ''}>History</a></nav>`;
    const over = seasonOver(d, now);
    if (route.tab === 'current') {
      return head
        + (current ? matchHtml(current, true) + daysHtml(current) + playersHtml(current, st) + thresholdsHtml(current, d.roster)
          : card('This week', '', '<p>No snapshot yet for this week.</p>'))
        + (over ? card('Strongest Alliance', '', '<p>The last captured season has ended. Its standings and war record are in History.</p>') : standingsHtml(d) + warHtml(d));
    }
    const w = past.find(x => x.monday === route.monday) || past[0];
    const weeks = past.map(p => `<a href="#duel/history/${esc(p.monday)}" ${p === w ? 'aria-current="true"' : ''}>Week of ${day(p.monday)}${p.opp ? ` vs [${esc(p.opp)}]` : ''}</a>`).join('');
    const got = w ? w.days.filter(x => x.kind !== 'none').length : 0;
    return head
      + (w ? `<nav class="dl-btns" aria-label="Past weeks">${weeks}</nav><p class="dl-asof">Coverage: ${got} of 6 days have data, ${esc(w.snapshots)} points snapshot(s).${w.note ? ` <span class="dl-bad">${esc(w.note)}</span>` : ''}</p>`
        + matchHtml(w, false) + daysHtml(w) + playersHtml(w, st)
        : card('Past weeks', '', '<p>No past weeks captured yet.</p>'))
      + trendHtml(d) + (over ? standingsHtml(d) + warHtml(d) : '');
  }

  const CSS = `
  .dl-note{background:var(--hazard-dim);border:1px solid var(--border-glow);border-radius:var(--radius);padding:.75rem 1rem;margin:1rem 0;font-size:.9rem}
  .dl-note b{color:var(--hazard-text)}
  .dl-btns{display:flex;flex-wrap:wrap;gap:.4rem;margin:.6rem 0}
  .dl-btns a,.dl-btns button{background:var(--bg-card);color:var(--text-dim);border:1px solid var(--border);border-radius:var(--radius-sm);padding:.4rem 1rem;font:600 .9rem var(--display);text-decoration:none;cursor:pointer}
  .dl-btns a[aria-current],.dl-btns button[aria-pressed=true]{border-color:var(--hazard);color:var(--text)}
  .dl-card{background:var(--bg-card);border:1px solid var(--border);border-radius:var(--radius);padding:1rem;margin:1rem 0}
  .dl-card h2{margin:0 0 .2rem;font-family:var(--display)}
  .dl-asof{color:var(--text-dim);font-size:.82rem;margin:0 0 .6rem}
  .dl-vs{display:grid;grid-template-columns:1fr 1fr;gap:1rem}
  .dl-side{background:var(--bg-card-elev);border-radius:var(--radius);padding:.8rem;overflow-wrap:anywhere}
  .dl-side.opp{text-align:right}
  .dl-big{font:600 1.7rem var(--mono)}
  .dl-bar{display:flex;height:.75rem;border-radius:var(--radius-sm);overflow:hidden;margin:.7rem 0 .3rem;background:var(--cyan)}
  .dl-bar i{background:var(--hazard)}
  .dl-scroll{overflow:auto;max-height:28rem}
  .dl-table{width:100%;table-layout:auto;border-collapse:collapse;border:0;border-radius:0;font-size:.88rem}
  .dl-table th,.dl-table td{padding:.35rem .6rem;border-bottom:1px solid var(--border-subtle);text-align:left;white-space:nowrap}
  .dl-table th{position:sticky;top:0;background:var(--bg-card);color:var(--text-dim)}
  .dl-table .num{text-align:right;font-family:var(--mono)}
  .dl-sort{background:none;border:0;padding:0;color:inherit;font:inherit;cursor:pointer}
  .dl-name{color:var(--text);text-decoration:none}.dl-name:hover{color:var(--hazard-text)}
  .dl-own td,.dl-own .dl-name{color:var(--hazard-text)}
  .dl-faint{color:var(--text-faint)}.dl-good{color:var(--good)}.dl-bad{color:var(--danger)}
  @media (max-width:640px){.dl-vs{grid-template-columns:1fr}.dl-side.opp{text-align:left}.dl-big{font-size:1.35rem}}
  `;
  function ensureStyle() {
    if (typeof document === 'undefined' || document.getElementById('dl-style')) return;
    const el = document.createElement('style');
    el.id = 'dl-style';
    el.textContent = CSS;
    document.head.appendChild(el);
  }

  // ---------------------------------------------------------------- data
  async function fetchBundle() {
    const res = await fetch(BUNDLE_URL, {cache: 'no-store'});
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const pw = SiteVault.saved();
    if (!pw) throw new Error('locked');
    return SiteVault.open(await res.json(), pw);
  }
  function load() {
    if (!loading) loading = fetchBundle().then(d => (data = d)).catch(e => { loading = null; throw e; });
    return loading;
  }

  // ---------------------------------------------------------------- DOM
  const view = () => document.getElementById('view');
  const locked = () => typeof SAMPLE_MODE !== 'undefined' && SAMPLE_MODE;
  const shownWeek = () => {
    const route = parse(location.hash), {current, past} = split(data, Date.now());
    return route.tab === 'current' ? current : past.find(w => w.monday === route.monday) || past[0] || null;
  };
  function drawPlayers() {
    if (!data || typeof document === 'undefined') return;
    const box = document.getElementById('dlplayers'), w = box && shownWeek();
    if (w) box.innerHTML = playersTable(w, state);
  }
  function draw() {
    view().innerHTML = `<div class="dl">${pageHtml(data, parse(location.hash), state, Date.now())}</div>`;
    view().querySelector('.dl').addEventListener('click', e => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.sort !== undefined) { state.sort = b.dataset.sort; drawPlayers(); }
      if (b.dataset.who) {
        state.who = b.dataset.who;
        view().querySelectorAll('[data-who]').forEach(x => x.setAttribute('aria-pressed', String(x.dataset.who === state.who)));
        drawPlayers();
      }
    });
  }
  // The header search box filters the players table on this tab.
  function search(value) {
    state.q = value;
    drawPlayers();
  }

  let lastHash = '';
  async function render() {
    ensureStyle();
    const hash = location.hash;
    if (hash !== lastHash) { lastHash = hash; state.who = ''; state.sort = 'week'; state.q = ''; }
    document.querySelectorAll('[data-nav]').forEach(l => l.dataset.nav === 'duel' ? l.setAttribute('aria-current', 'page') : l.removeAttribute('aria-current'));
    const label = document.getElementById('pageLabel');
    if (label) label.textContent = 'Alliance Duel';
    const box = (title, body) => `<section class="dl-card"><h2>${esc(title)}</h2>${body}</section>`;
    if (locked()) { view().innerHTML = box('Alliance Duel', '<p>Alliance Duel is part of the protected data. Log in to view it.</p><button type="button" class="primary-action" onclick="showLogin()">Log in</button>'); return; }
    if (!data) view().innerHTML = '<div class="empty" role="status">Loading Alliance Duel…</div>';
    try { await load(); } catch (e) {
      const msg = e.message === 'locked' ? 'Log in first.'
        : e.message === 'HTTP 404' ? 'No Alliance Duel snapshot has been published yet.'
        : `Could not load the Alliance Duel data (${e.message}). Refresh the page.`;
      if (location.hash === hash) view().innerHTML = box('Alliance Duel unavailable', `<p>${esc(msg)}</p>`);
      return;
    }
    if (location.hash !== hash) return;
    draw();
    const search = document.getElementById('searchInput');
    if (search) { search.value = state.q; search.placeholder = 'Search duel commanders...'; search.setAttribute('aria-label', 'Search duel commanders'); }
    if (window.lucide) lucide.createIcons();
    window.scrollTo(0, 0);
  }

  return {owns, parse, mondayOf, split, seasonOver, playerRows, pageHtml, render, search, state, _setData: d => { data = d; }};
})();
if (typeof module !== 'undefined') module.exports = Duel;
