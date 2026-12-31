// tippmix-wide-read.mjs: a recorder, the Tippmix Pro twin of vegas-wide-read.js: prices of every league we follow, hourly, day and night. No bet reads its files.
// One websocket session, 1.5 s between calls, our own name: the list of tournaments, one overview a tournament, then one market page a game (nearest first).
//   node pipeline/tippmix-wide-read.mjs [--r2]     without --r2 the read is only printed
//   node pipeline/tippmix-wide-read.mjs --self-test
// R2, only under odds/wide/ (never intl-latest: a change there starts a scoring run):
//   tippmix/reads/<UTC day>.json.gz   { date, reads: [{ at, tours: [{ name, venue, games }], pages, missed }] }
//   tippmix/status.json               rewritten by every good read, also with 0 games; soft-fail.js looks at it
// A game: { proId, start, live, sc, st, home, away, ml, hc: [[home line, home, away]] }; ml null and hc [] = listed without a price yet.
import assert from 'node:assert';
import { createRequire } from 'node:module';
import { readProMarkets, readProLive } from '../odds-watcher/src/pro.js';
import { session } from './tippmix-intl-read.mjs';

const GAP_MS = 1500, MAX_PAGES = 150, MAX_MISSED = 5, TOP = '/sports/2901/hu/';
// the countries (or cross-border leagues) of the leagues we follow, as Pro words them; second divisions included, no cups, no women but Hungary's
const OURS = /spanyol|cseh|\bdán|georgi|grúz|német|bnxt|török|finn|portug|franci|román|uruguay|görög|horvát|izrael|olasz|izland|szerb|cipr|szlovén|litv|maced|osztrák|ausztria|lengyel|svéd|brit|\bangol(?!a)|anglia|svájc/i;
const wanted = (t) => {
  const n = `${t.name || ''} ${t.templateName || ''}`;
  if (/^magyar/i.test(t.venueName || '')) return /\bNB I\b(?!\s*\/?\s*B)/.test(n) && !/kupa|cup/i.test(n);
  return OURS.test(`${t.venueName || ''} ${t.templateName || ''} `) && !/n[őo]i|women|kupa|cup|NCAA/i.test(n);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function readWide(open = session, gap = GAP_MS) {
  const s = await open(), dump = async (topic) => { await sleep(gap); return s.dump(TOP + topic); };
  try {
    const list = await s.dump(TOP + 'tournaments/8'), tours = [], ask = [];
    if (!list.some((t) => t._type === 'TOURNAMENT')) throw new Error('no tournament in the list: its shape changed');
    for (const t of list.filter((x) => x._type === 'TOURNAMENT' && wanted(x))) {
      const recs = await dump(`tournament-aggregator-groups-overview/${t.id}/default-event-info/BOTH/570`), games = [];
      for (const m of recs.filter((x) => x._type === 'MATCH' && (x.statusId === '1' || x.statusId === '2'))) {
        const live = m.statusId === '2', px = readProMarkets(recs, m), lv = live ? readProLive(recs, m) : null;
        const g = { proId: m.id, start: new Date(m.startTime).toISOString(), live, sc: lv && lv.sc, st: lv && lv.st, home: m.homeParticipantName, away: m.awayParticipantName, ml: px.ml, hc: px.hc };
        games.push(g); if (!live) ask.push([m, g]);
      }
      tours.push({ name: t.templateName, venue: t.venueName, games });
    }
    // the overview carries few prices, a game's own page all of them. A page without a reply costs that game its ladder; after MAX_MISSED the rest is left for the next hour
    let pages = 0, missed = 0;
    for (const [m, g] of ask.sort((a, b) => a[0].startTime - b[0].startTime).slice(0, MAX_PAGES)) {
      try { const px = readProMarkets(await dump(`${m.id}/match-odds/market-group/Nepszeru`), m); g.ml = px.ml || g.ml; g.hc = px.hc; pages++; }
      catch (e) { if (!/^timeout /.test(e.message)) throw e; if (++missed >= MAX_MISSED) break; }
    }
    return { tours, pages, missed };
  } finally { s.close(); }
}

async function selfTest() {
  const M = (id, statusId, h) => ({ _type: 'MATCH', id, statusId, startTime: Date.UTC(2027, 0, 2, h), homeParticipantId: 'H', awayParticipantId: 'A', homeParticipantName: 'H' + id, awayParticipantName: 'A' + id });
  const T = (id, venueName, templateName) => ({ _type: 'TOURNAMENT', id, venueName, templateName, name: templateName + ' 2026/2027' });
  const ml = (id, h, a) => [{ _type: 'MARKET', id: 'k', eventId: id, bettingTypeId: '466', eventPartId: '60' }, ...[['H', h], ['A', a]].flatMap(([p, odds]) => [{ _type: 'OUTCOME', id: p, paramParticipantId1: p }, { _type: 'MARKET_OUTCOME_RELATION', marketId: 'k', outcomeId: p }, { _type: 'BETTING_OFFER', outcomeId: p, odds }])];
  const calls = [], answers = { 'tournaments/8': [T('1', 'Lengyelország', 'Lengyel bajnokság'), T('2', 'Lengyelország', 'Lengyel bajnokság, női'), T('3', 'Magyarország', 'NB I, női'), T('4', 'Magyarország', 'NB I/B'), T('5', 'USA', 'NBA'), T('6', 'Európa', 'BNXT Liga'), T('7', 'Jordánia', 'Jordán bajnokság')],
    'tournament-aggregator-groups-overview/1/default-event-info/BOTH/570': [M('late', '1', 20), M('soon', '1', 10), M('now', '2', 1), M('over', '3', 0)], 'late/match-odds/market-group/Nepszeru': ml('late', 1.5, 2.5) };
  const open = async () => ({ close() {}, dump: async (t) => { const k = t.replace(TOP, ''); calls.push(k); if (k.startsWith('soon/')) throw new Error('timeout ' + t); return answers[k] || []; } });
  const r = await readWide(open, 0);
  assert.deepStrictEqual(r.tours.map((t) => [t.name, t.games.length]), [['Lengyel bajnokság', 3], ['NB I, női', 0], ['BNXT Liga', 0]]);
  assert.deepStrictEqual(calls.slice(-2).map((c) => c.split('/')[0]), ['soon', 'late']);   // nearest first, a live game's page is not asked
  assert.deepStrictEqual([r.pages, r.missed, r.tours[0].games[0].ml, r.tours[0].games[1].ml, r.tours[0].games[2].live], [1, 1, [1.5, 2.5], null, true]);
  await assert.rejects(readWide(async () => ({ close() {}, dump: async () => [] }), 0), /shape/);
  console.log('tippmix-wide-read self-test passed');
}

if (process.argv.includes('--self-test')) await selfTest();
else if (process.argv[1].endsWith('tippmix-wide-read.mjs')) {
  try {
    const read = { at: new Date().toISOString(), ...await readWide() }, n = Object.fromEntries(read.tours.map((t) => [`${t.venue}: ${t.name}`, t.games.length]));
    if (process.argv.includes('--r2')) {
      const S = createRequire(import.meta.url)('./vegas-wide-read.js').store(), day = read.at.slice(0, 10), key = `odds/wide/tippmix/reads/${day}.json.gz`;
      const h = (await S.get(key)) || { date: day, reads: [] }; h.reads.push(read); await S.put(key, h);
      await S.put('odds/wide/tippmix/status.json', { at: read.at, games: Object.values(n).reduce((a, b) => a + b, 0), tours: n, pages: read.pages, missed: read.missed });
    }
    const priced = read.tours.flatMap((t) => t.games).filter((g) => g.ml || g.hc.length).length;
    console.log(`${read.at}: ${Object.entries(n).map(([k, v]) => `${k} ${v}`).join(', ') || 'no game'} | priced ${priced} | pages ${read.pages}, without a reply ${read.missed}`);
  } catch (e) { console.error('FAILED: ' + e.message + ' (a refusal means Pro does not want this client: stop, do not work around it)'); process.exit(1); }
}
