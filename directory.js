/* Complete records are sorted together; exports use the same filtered order. */
const Directory = (() => {
  const columns = {
    alliances: [['name', 'Alliance Name'], ['abbr', 'Alliance Tag'], ['server', 'Server Number'], ['members', 'Members'], ['power', 'Power']],
    players: [['name', 'Player Name'], ['alliance', 'Alliance Name'], ['abbr', 'Alliance Tag'], ['server', 'Server Number'], ['power', 'Power']]
  };
  // CSV-only extra column; the on-screen table keeps `columns` as-is.
  const csvExtra = {alliances: [['updated', 'Last Updated (UTC)']], players: [['updated', 'Last Updated (UTC)']]};
  // Game rich-text tags (<#0ff>name</color>, <color=#f00>, <b>, <i>, <size=20>) are dropped for display on every tab.
  const RICH = /<\/?(?:#[0-9a-f]{3,8}|color(?:=[^>]*)?|b|i|size(?:=[^>]*)?)>/gi;
  const clean = v => v == null ? v : String(v).replace(RICH, '').replace(/\s{2,}/g, ' ').trim();
  const utc = ms => ms ? new Date(ms).toISOString().slice(0, 19).replace('T', ' ') : null;
  const power = v => v == null || String(v).trim() === '' || !(Number(v) >= 0) ? null : Number(v);
  /* Highest power seen per uid: exported roster peaks plus every season-leaderboard capture. */
  function peaks(playerPeaks, leaderboard) {
    const out = new Map();
    const see = (uid, v) => { const p = power(v); if (p != null && !(out.get(String(uid)) >= p)) out.set(String(uid), p); };
    Object.entries(playerPeaks || {}).forEach(([uid, v]) => see(uid, v));
    Object.entries(leaderboard?.players?.history || {}).forEach(([uid, points]) => (points || []).forEach(([, v]) => see(uid, v)));
    return out;
  }
  /* One member count everywhere: a complete, verified roster minus anyone seen in another alliance since
     (the same number the alliance page shows); otherwise the game's own summary count. */
  const memberCount = a => a.rosterComplete === true && Array.isArray(a.members)
    ? a.members.filter(m => !m.movedToAllianceId).length : a.curMember ?? null;
  /* Origin server -> Homeworld number. Only servers confirmed in-game are listed; add more as they are checked. */
  const HOMEWORLDS = {46: '010', 68: '007'};
  const homeworld = server => HOMEWORLDS[Number(server)] ?? null;
  /* An alliance not captured for this many days is "inactive": hidden from the overview by default. The game gives no
     disband signal, so inactive only means "not seen"; `movedTo` is set when most of its last-known members have since
     been seen in one other alliance (merge.js marks them movedToAllianceId). */
  const INACTIVE_DAYS = 30;
  function status(alliances, now = Date.now(), days = INACTIVE_DAYS) {
    const out = new Map();
    for (const a of alliances) {
      const t = Date.parse(a.updatedAtUtc || a.capturedAtUtc);
      const ageDays = Number.isFinite(t) ? Math.floor((now - t) / 86400000) : null;
      const inactive = ageDays != null && ageDays >= days;
      let movedTo = null;
      if (inactive) {
        const members = a.members || [], counts = new Map();
        members.forEach(m => m.movedToAllianceId && counts.set(m.movedToAllianceId, (counts.get(m.movedToAllianceId) || 0) + 1));
        const top = [...counts.entries()].sort((x, y) => y[1] - x[1])[0];
        if (top && top[1] >= 3 && top[1] >= members.length * 0.6) movedTo = {allianceId: top[0], count: top[1], total: members.length};
      }
      out.set(a.allianceId, {ageDays, inactive, movedTo});
    }
    return out;
  }
  function records(alliances, kind, peakMap = new Map()) {
    if (kind === 'alliances') return alliances.map(a => ({name: a.name || a.abbr || 'Unknown', abbr: a.abbr || null, server: a.originServerId ?? null, power: a.fightPower ?? null, members: memberCount(a), id: a.allianceId,
      updated: utc(Date.parse(a.updatedAtUtc || a.capturedAtUtc))}));
    const players = new Map();
    alliances.forEach(a => (a.members || []).forEach((m, i) => {
      if (m.movedToAllianceId) return;
      const key = m.uid ? String(m.uid) : `${a.allianceId}/${i}`;
      const row = {name: m.name || 'Unknown', alliance: a.name || a.abbr || 'Unknown', abbr: a.abbr || null, power: m.power ?? null,
        server: m.originServerId ?? a.originServerId ?? null, id: a.allianceId, uid: m.uid != null && m.uid !== '' ? String(m.uid) : null, captured: Date.parse(m.capturedAtUtc || a.capturedAtUtc) || 0};
      if (!players.has(key) || row.captured > players.get(key).captured) players.set(key, row);
    }));
    return [...players.entries()].map(([key, r]) => {
      const seen = [peakMap.get(key), power(r.power)].filter(v => v != null);
      return {...r, peak: seen.length ? Math.max(...seen) : null, updated: utc(r.captured)};
    });
  }
  /* Names use blank-looking characters (Hangul filler U+3164, Unicode spaces, zero-width and control chars)
     to fake spaces the game forbids, so search ignores them on both sides: "물망초" finds "물ㅤ망ㅤ초". */
  const blank = /[\s\p{Cc}\p{Cf}\u115F\u1160\u3164\uFFA0\u2800]/gu;
  const fold = v => String(v ?? '').replace(blank, '').toLocaleLowerCase();
  const has = (r, k, q) => fold(r[k]).includes(q);
  /* `query` matches any text field; `fields` ({name, alliance, abbr}) must each match their own column. */
  function sorted(rows, key, asc, query = '', fields = {}) {
    const q = fold(query);
    const only = Object.entries(fields).map(([k, v]) => [k, fold(v)]).filter(([, v]) => v);
    return rows.filter(r => (!q || ['name', 'alliance', 'abbr', 'server'].some(k => has(r, k, q))) && only.every(([k, v]) => has(r, k, v))).sort((a,b) => {
      if (a[key] == null) return b[key] == null ? 0 : 1;
      if (b[key] == null) return -1;
      const comparison = ['power','members','server'].includes(key) ? Number(a[key]) - Number(b[key]) : String(a[key]).localeCompare(String(b[key]));
      return asc ? comparison : -comparison;
    });
  }
  function csv(rows, kind) {
    const cell = value => {
      let s = String(value ?? '');
      if (/^[\s]*[=+@-]/.test(s)) s = "'" + s;
      return '"' + s.replace(/"/g, '""') + '"';
    };
    const cols = [...columns[kind], ...csvExtra[kind]];
    // Player power reads like the table: "current (max seen)".
    const value = (r, key) => kind === 'players' && key === 'power' && r.peak != null ? `${r.power ?? ''} (${r.peak})`.trim() : r[key];
    return '\uFEFF' + [cols.map(c => c[1]), ...rows.map(r => cols.map(c => value(r, c[0])))].map(r => r.map(cell).join(',')).join('\r\n');
  }
  return {columns, peaks, records, sorted, csv, clean, fold, homeworld, status, INACTIVE_DAYS};
})();
if (typeof module !== 'undefined') module.exports = Directory;
