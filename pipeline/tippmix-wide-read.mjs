// tippmix-wide-read.mjs: a recorder, the Tippmix Pro twin of vegas-wide-read.js: prices of every league we follow, hourly, day and night. No bet reads its files.
// One websocket session, 1.5 s between calls, our own name: the list of tournaments, one overview a tournament, then one market page a game (nearest first).
//   node pipeline/tippmix-wide-read.mjs [--r2]     without --r2 the read is only printed
//   node pipeline/tippmix-wide-read.mjs --list     every 10 minutes from 09:00 to 22:00 in Hungary: the lists, and the pages only of games without a price yet (the list shows none); into games.json.gz alone
//   node pipeline/tippmix-wide-read.mjs --self-test
// R2, only under odds/wide/ (never intl-latest: a change there starts a scoring run):
//   tippmix/reads/<UTC day>.json.gz   { date, reads: [{ at, tours: [{ name, venue, games }], pages, missed }] }
//   tippmix/games.json.gz             one record a game: its first winner price and first handicap ladder with the minute, and p = the last look before that found none (null = not known)
//   tippmix/done-<YYYY-MM>.json.gz    the same records two days after tip-off
//   tippmix/status.json               rewritten by every good read, also with 0 games; soft-fail.js looks at it
// In the hours the betting table is read, tippmix-intl-read.mjs runs a few minutes before it in the same job: its four leagues are taken over, not asked for again.
// A game: { proId, start, live, sc, st, home, away, ml, hc: [[home line, home, away]] }; ml null and hc [] = listed without a price yet.
import assert from 'node:assert';
import { createRequire } from 'node:module';
import { readProMarkets, readProLive } from '../odds-watcher/src/pro.js';
import { session, TOURS } from './tippmix-intl-read.mjs';

const GAP_MS = 1500, HC_H = 13, LIST_PAGES = 60, MAX_PAGES = 150, MAX_MISSED = 5, TOP = '/sports/2901/hu/';
// the countries (or cross-border leagues) of the leagues we follow, as Pro words them; second divisions included, no cups, of the women only the leagues in WOMEN. Not Hungary: the odds Worker reads its games every minute
const OURS = /spanyol|cseh|\bdán|georgi|grúz|német|bnxt|török|finn|portug|franci|román|uruguay|görög|horvát|izrael|olasz|izland|szerb|cipr|szlovén|litv|maced|osztrák|ausztria|lengyel|svéd|brit|\bangol(?!a)|anglia|svájc|szlovák|koszov|brazil|argent|bosny|albán|ukrán|norvég|észt/i;
const WOMEN = ['Olasz bajnokság, női'];
const wanted = (t) => {
  if (WOMEN.includes(t.templateName)) return true;
  const n = `${t.name || ''} ${t.templateName || ''}`;
  return OURS.test(`${t.venueName || ''} ${t.templateName || ''} `) && !/n[őo]i|women|kupa|cup|NCAA/i.test(n);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// pure: the betting table's own read, if it is from this run -> { tournament name: games }; a league it found empty is read here
const FRESH = 10 * 6e4;
const justRead = (s, now) => Object.fromEntries(!s || now - Date.parse(s.at) >= FRESH ? [] : Object.entries(TOURS).filter(([c]) => (s.leagues[c] || []).length)
  .map(([c, name]) => [name, s.leagues[c].map(({ ml1, tot, ...g }) => g)]));

export async function readWide(open = session, gap = GAP_MS, had = {}, want = () => true, max = MAX_PAGES) {
  const s = await open(), dump = async (topic) => { await sleep(gap); return s.dump(TOP + topic); };
  try {
    const list = await s.dump(TOP + 'tournaments/8'), tours = [], ask = [];
    if (!list.some((t) => t._type === 'TOURNAMENT')) throw new Error('no tournament in the list: its shape changed');
    for (const t of list.filter((x) => x._type === 'TOURNAMENT' && wanted(x))) {
      if (had[t.templateName]) { tours.push({ name: t.templateName, venue: t.venueName, games: had[t.templateName] }); continue; }
      const recs = await dump(`tournament-aggregator-groups-overview/${t.id}/default-event-info/BOTH/570`), games = [];
      for (const m of recs.filter((x) => x._type === 'MATCH' && (x.statusId === '1' || x.statusId === '2'))) {
        const live = m.statusId === '2', px = readProMarkets(recs, m), lv = live ? readProLive(recs, m) : null;
        const g = { proId: m.id, start: new Date(m.startTime).toISOString(), live, sc: lv && lv.sc, st: lv && lv.st, home: m.homeParticipantName, away: m.awayParticipantName, ml: px.ml, hc: px.hc };
        games.push(g); if (!live && want(g)) ask.push([m, g]);
      }
      tours.push({ name: t.templateName, venue: t.venueName, games });
    }
    // the overview carries few prices, a game's own page all of them. A page without a reply costs that game its ladder; after MAX_MISSED the rest is left for the next hour
    let pages = 0, missed = 0; const asked = new Set(Object.values(had).flat().map((g) => g.proId));
    for (const [m, g] of ask.sort((a, b) => a[0].startTime - b[0].startTime).slice(0, max)) {
      try { const px = readProMarkets(await dump(`${m.id}/match-odds/market-group/Nepszeru`), m); g.ml = px.ml || g.ml; g.hc = px.hc; pages++; asked.add(m.id); }
      catch (e) { if (!/^timeout /.test(e.message)) throw e; if (++missed >= MAX_MISSED) break; }
    }
    return { tours, pages, missed, asked };
  } finally { s.close(); }
}

// pure: one read into the records. asked = the games whose own page was seen in it; only such a look can say "no price yet"
export function fold(st, read, asked) {
  st.games ||= {};
  for (const t of read.tours) for (const g of t.games) {
    if (g.live) continue;
    const old = st.games[g.proId], r = (st.games[g.proId] ||= { name: t.name, venue: t.venue, no: {}, p: {} }); Object.assign(r, { start: g.start, home: g.home, away: g.away });
    if (!asked.has(g.proId)) continue;
    for (const [k, v] of [['ml', g.ml], ['hc', g.hc.length ? [g.hc] : null]]) if (!r[k]) { if (v) { r[k] = [read.at, ...v]; r.p[k] = r.no[k] || (old ? null : st.read) || null; } else r.no[k] = read.at; }
  }
  st.read = read.at; return st;
}
// pure: is a game's page worth a call between two hourly readings? No winner price yet, or no handicap and close enough for one
const due = (st, now) => (g) => { const r = (st.games || {})[g.proId] || {}; return !r.ml || (!r.hc && Date.parse(g.start) - now < HC_H * 36e5); };
// pure: the quick list stays out while the hourly reading does not get through, and after any failure until an hourly one has worked again
const rest = (st, status, now) => !st || !status || now - Date.parse(status.at) > 2.5 * 36e5 || (st.failed || '') > status.at;

async function selfTest() {
  const M = (id, statusId, h) => ({ _type: 'MATCH', id, statusId, startTime: Date.UTC(2027, 0, 2, h), homeParticipantId: 'H', awayParticipantId: 'A', homeParticipantName: 'H' + id, awayParticipantName: 'A' + id });
  const T = (id, venueName, templateName) => ({ _type: 'TOURNAMENT', id, venueName, templateName, name: templateName + ' 2026/2027' });
  const ml = (id, h, a) => [{ _type: 'MARKET', id: 'k', eventId: id, bettingTypeId: '466', eventPartId: '60' }, ...[['H', h], ['A', a]].flatMap(([p, odds]) => [{ _type: 'OUTCOME', id: p, paramParticipantId1: p }, { _type: 'MARKET_OUTCOME_RELATION', marketId: 'k', outcomeId: p }, { _type: 'BETTING_OFFER', outcomeId: p, odds }])];
  const calls = [], answers = { 'tournaments/8': [T('1', 'Lengyelország', 'Lengyel bajnokság'), T('2', 'Lengyelország', 'Lengyel bajnokság, női'), T('3', 'Magyarország', 'NB I, női'), T('4', 'Magyarország', 'NB I/B'), T('5', 'USA', 'NBA'), T('6', 'Európa', 'BNXT Liga'), T('7', 'Jordánia', 'Jordán bajnokság'), T('8', 'Olaszország', 'Olasz bajnokság, női'), T('9', 'Olaszország', 'Olasz 2., női')],
    'tournament-aggregator-groups-overview/1/default-event-info/BOTH/570': [M('late', '1', 20), M('soon', '1', 10), M('now', '2', 1), M('over', '3', 0)], 'late/match-odds/market-group/Nepszeru': ml('late', 1.5, 2.5) };
  const open = async () => ({ close() {}, dump: async (t) => { const k = t.replace(TOP, ''); calls.push(k); if (k.startsWith('soon/')) throw new Error('timeout ' + t); return answers[k] || []; } });
  const r = await readWide(open, 0);
  assert.deepStrictEqual(r.tours.map((t) => [t.name, t.games.length]), [['Lengyel bajnokság', 3], ['BNXT Liga', 0], ['Olasz bajnokság, női', 0]]);
  assert.deepStrictEqual(calls.slice(-2).map((c) => c.split('/')[0]), ['soon', 'late']);   // nearest first, a live game's page is not asked
  assert.deepStrictEqual([r.pages, r.missed, r.tours[0].games[0].ml, r.tours[0].games[1].ml, r.tours[0].games[2].live], [1, 1, [1.5, 2.5], null, true]);
  const g = { proId: 'p', ml: [1.5, 2.5], hc: [] }, t0 = Date.UTC(2027, 0, 2), snap = { at: new Date(t0).toISOString(), leagues: { ACB: [{ ...g, ml1: null, tot: [] }], GEOB: [] } };
  assert.deepStrictEqual([justRead(snap, t0 + 5 * 6e4), justRead(snap, t0 + 11 * 6e4), justRead(null, t0)], [{ 'Spanyol bajnokság': [g] }, {}, {}]);
  calls.length = 0; const k = await readWide(open, 0, { 'Lengyel bajnokság': [g] }); assert.deepStrictEqual([k.tours[0].games, k.pages, calls.length], [[g], 0, 3]);   // taken over: only the list and the other league are asked
  { const at = (h) => `2027-01-02T0${h}:00:00.000Z`, rd = (h, ...games) => ({ at: at(h), tours: [{ name: 'L', venue: 'V', games: games.map(([proId, ml, hc = []]) => ({ proId, start: '2027-01-03T10:00:00.000Z', live: false, home: 'H', away: 'A', ml, hc })) }] });
    const st = fold({}, rd(1, ['a', null], ['b', [2, 2]]), new Set(['a', 'b'])); fold(st, rd(2, ['a', null], ['c', [3, 2]], ['d', null]), new Set(['c'])); fold(st, rd(3, ['a', [1.5, 2.5], [[-1, 2, 2]]], ['b', [9, 9]], ['d', [4, 4]]), new Set(['a', 'b', 'd']));
    assert.deepStrictEqual(['a', 'b', 'c', 'd'].map((k) => [st.games[k].ml, st.games[k].p.ml]), [[[at(3), 1.5, 2.5], at(1)], [[at(1), 2, 2], null], [[at(2), 3, 2], at(1)], [[at(3), 4, 4], null]]); assert.deepStrictEqual(st.games.a.hc, [at(3), [[-1, 2, 2]]]);
    const soon = Date.parse('2027-01-03T00:00:00Z'); assert.deepStrictEqual(['a', 'b', 'x'].map((proId) => [0, 24 * 36e5].map((b) => due(st, soon - b)({ proId, start: '2027-01-03T10:00:00.000Z' }))), [[false, false], [true, false], [true, true]]);
    assert.deepStrictEqual([rest(null, { at: at(1) }, 0), rest({}, { at: at(1) }, Date.parse(at(2))), rest({}, { at: at(1) }, Date.parse(at(4))), rest({ failed: at(2) }, { at: at(1) }, Date.parse(at(2))), rest({ failed: at(1) }, { at: at(2) }, Date.parse(at(2)))], [true, false, true, true, false]); }
  calls.length = 0; await readWide(open, 0, {}, (g) => g.proId === 'late'); assert.deepStrictEqual(calls.filter((c) => c.includes('/match-odds/')).length, 1);
  await assert.rejects(readWide(async () => ({ close() {}, dump: async () => [] }), 0), /shape/);
  console.log('tippmix-wide-read self-test passed');
}

if (process.argv.includes('--self-test')) await selfTest();
else if (process.argv[1].endsWith('tippmix-wide-read.mjs')) {
  const W = createRequire(import.meta.url)('./vegas-wide-read.js'), list = process.argv.includes('--list'), S = list || process.argv.includes('--r2') ? W.store() : null, GK = 'odds/wide/tippmix/games.json.gz', SK = 'odds/wide/tippmix/status.json';
  let st = null;
  try {
    st = S && await S.get(GK);
    if (list && rest(st, await S.get(SK), Date.now())) { console.log('::warning::no hourly reading of Tippmix has worked since the last fault: the quick list stays out'); process.exit(0); }
    const had = list ? {} : justRead(S && await S.get('odds/tippmix/intl-latest.json.gz'), Date.now());
    const { asked, ...r } = await readWide(session, GAP_MS, had, list ? due(st, Date.now()) : undefined, list ? LIST_PAGES : undefined), read = { at: new Date().toISOString(), ...r }, n = Object.fromEntries(read.tours.map((t) => [`${t.venue}: ${t.name}`, t.games.length]));
    if (S) {
      if (!list) { const day = read.at.slice(0, 10), key = `odds/wide/tippmix/reads/${day}.json.gz`, h = (await S.get(key)) || { date: day, reads: [] }; h.reads.push(read); await S.put(key, h); }
      st = fold(st || {}, read, asked); await W.retire(S, st, 'tippmix', read.at); await S.put(GK, st);
      if (!list) await S.put(SK, { at: new Date().toISOString(), games: Object.values(n).reduce((a, b) => a + b, 0), tours: n, pages: read.pages, missed: read.missed });
    }
    const priced = read.tours.flatMap((t) => t.games).filter((g) => g.ml || g.hc.length).length;
    console.log(`${read.at}: ${Object.entries(n).map(([k, v]) => `${k} ${v}`).join(', ') || 'no game'} | priced ${priced} | from the betting table's read ${Object.keys(had).length} leagues, pages ${read.pages}, without a reply ${read.missed}`);
  } catch (e) {
    console.error('FAILED: ' + e.message + ' (a refusal means Pro does not want this client: stop, do not work around it)');
    if (st) await S.put(GK, { ...st, failed: new Date().toISOString() }).catch(() => {});
    process.exit(1);
  }
}
