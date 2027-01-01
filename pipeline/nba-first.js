// nba-first.js: every NBA game's pre-game prices with their minutes, one small record a game, for a page that must know what could be bet when.
// Made by toR2 (vegas-nba-read.js) after each read of a book -> R2 odds/nba/games-{vegas,tippmix}.json (a name the store's own check knows); the day files keep everything, so it can be made again from them.
//   { read, games: { the book's id: { start, home, away, last, ml: [[at, home, away]], hc: [[at, home line, home, away]], no: { ml, hc } } } }
//   ml, hc = the first price and every change ([at] alone = it was gone); hc = the line nearest to even, a half line if there is one; no = the last read before the first price (missing = not known: the price was there when we first looked)
//   node pipeline/nba-first.js     self-check
'use strict';
const assert = require('assert');
const KEEP = 3 * 864e5;
// Vegas writes the start without a year: the one that puts it nearest to the reading
const full = (s, at) => { const y = +at.slice(0, 4); return [y - 1, y, y + 1].map((v) => `${v}-${s}:00.000Z`).sort((a, b) => Math.abs(Date.parse(a) - Date.parse(at)) - Math.abs(Date.parse(b) - Date.parse(at)))[0]; };
const good = (x) => x && x[x.length - 2] > 1 && x[x.length - 1] > 1;
function even(ladder) {
  const q = (x) => Math.abs(x[2] / (x[1] + x[2]) - 0.5), L = ladder.filter(good), half = L.filter((x) => Math.abs(x[0] % 1) === 0.5);
  return (half.length ? half : L).reduce((b, x) => (!b || q(x) < q(b) ? x : b), null);
}
// one form for both books: [id, start, home, away, winner, handicap]; a game under way is left out
const games = (snap) => snap.games.map((g) => (Array.isArray(g) ? [g[6], full(g[0], snap.at), g[1], g[2], g[3], even(g[5] || (g[4] ? [g[4]] : []))] : [g.proId, g.start, g.home, g.away, g.ml, even(g.hc || []), g.live])).filter((g) => g[0] && !g[6] && Date.parse(g[1]) > Date.parse(snap.at));

function fold(st, snap) {
  const before = st.read || null, all = (st.games ||= {});
  for (const [id, start, home, away, ml, hc] of games(snap)) {
    const isNew = !all[id], r = (all[id] ||= { no: {} }); Object.assign(r, { start, home, away, last: snap.at });
    for (const [k, v] of [['ml', good(ml) ? ml : null], ['hc', hc]]) {
      if (!r[k]) { if (!v) { r.no[k] = snap.at; continue; } if (isNew && before) r.no[k] = before; r[k] = [[snap.at, ...v]]; continue; }
      if (JSON.stringify(r[k][r[k].length - 1].slice(1)) !== JSON.stringify(v || [])) r[k].push([snap.at, ...(v || [])]);
    }
  }
  for (const id in all) if (Date.parse(all[id].start) < Date.parse(snap.at) - KEEP) delete all[id];
  st.read = snap.at; return st;
}
module.exports = { fold };

if (require.main === module) {
  const at = (h) => `2026-12-31T${String(h).padStart(2, '0')}:00:00.000Z`, T = (h, ml, hc, o) => ({ at: at(h), games: [{ proId: 'p', start: '2027-01-01T01:00:00.000Z', live: false, home: 'H', away: 'A', ml, hc, ...o }] });
  const st = fold({}, { at: at(1), games: [] }); fold(st, T(2, null, [])); fold(st, T(3, [1.5, 2.6], [])); fold(st, T(4, [1.5, 2.6], [[-5, 1.9, 1.9], [-4.5, 1.8, 2], [-9.5, 3, 1.3]])); fold(st, T(5, [1.4, 2.9], [])); fold(st, T(6, [9, 1.01], [], { live: true }));
  assert.deepStrictEqual(st.games.p, { start: '2027-01-01T01:00:00.000Z', home: 'H', away: 'A', last: at(5), no: { ml: at(2), hc: at(3) }, ml: [[at(3), 1.5, 2.6], [at(5), 1.4, 2.9]], hc: [[at(4), -4.5, 1.8, 2], [at(5)]] });
  const v = fold({ read: at(1) }, { at: at(2), games: [['01-01T01:00', 'H', 'A', [1.5, 2.6], [-4, 1.9, 1.9], null, 7], ['12-31T01:00', 'H', 'A', [1.5, 2.6], null, null, 8]] });
  assert.deepStrictEqual(v.games, { 7: { start: '2027-01-01T01:00:00.000Z', home: 'H', away: 'A', last: at(2), no: { ml: at(1), hc: at(1) }, ml: [[at(2), 1.5, 2.6]], hc: [[at(2), -4, 1.9, 1.9]] } });   // the year is found; a game already begun stays out
  assert.deepStrictEqual(fold({}, T(2, [1.5, 2.6], [])).games.p.no, { hc: at(2) });   // there at our first look ever: when it came is not known
  assert.deepStrictEqual(Object.keys(fold(st, { at: '2027-01-05T02:00:00.000Z', games: [] }).games), []);
  console.log('nba-first self-check passed');
}
