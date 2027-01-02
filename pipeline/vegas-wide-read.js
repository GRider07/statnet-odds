#!/usr/bin/env node
// vegas-wide-read.js — a recorder: vegas.hu's basketball prices for every league we follow, hourly, day and night. No bet reads its files.
// Read like vegas-intl-read.js (headless Chrome opens vegas.hu, the page itself calls the feed; nothing disguised): our leagues' list and
// Vegas's own menu (which other leagues it has), then the handicap ladders of the nearest games. In the hours the betting table is read,
// vegas-intl-read.js runs right before it in the same job: the ladders it has just read are taken over (snap.taken), not asked for again.
//   node pipeline/vegas-wide-read.js [--r2]     without --r2 the snapshot goes to pipeline-cache/ only
//   node pipeline/vegas-wide-read.js --now      BetHub's EU button (vegas-now.yml): the prices of this moment to vegas/now.json.gz only, nothing recorded
//   node pipeline/vegas-wide-read.js --blocked  exit 0 = Vegas refused an earlier read (the NBA step of prices.yml then stays out), 1 = it did not
//   node pipeline/vegas-wide-read.js --list     every 10 minutes from 09:00 to 22:00 in Hungary: our leagues' list alone (two calls less, no ladders), folded into vegas/games.json.gz,
//                                               so a first price has its minute. The hourly reads and status.json stay the full reading's
//   node pipeline/vegas-wide-read.js --menu     every basketball league on Vegas's menu now, with its number and ours marked: a new league is looked for here first. Stores nothing
//   node pipeline/vegas-wide-read.js --self-test
// R2, only under odds/wide/ (never intl-latest: a change there starts a scoring run):
//   vegas/reads/<UTC day>.json.gz   every read as it came
//   vegas/games.json.gz             one record a game: first sight, the read before it, every change, last sight; can be made again from the reads
//   vegas/done-<YYYY-MM>.json.gz    the same records two days after tip-off
//   status.json                     rewritten by every good read, also with 0 games; other competitions on the menu listed in it
// The page itself answers 403 to GitHub's machines while the feed answers: read on like the live readers do (owner 2026-12-25), the page's answer is noted.
//   blocked.json                    written when the FEED refuses; while it exists nobody reads (the Worker looks too). Only a person removes it
'use strict';
const fs = require('fs'), path = require('path'), zlib = require('zlib'), os = require('os'), assert = require('assert');
const { rows, ladder } = require('./vegas-nba-read.js');
const CHROME = process.env.CHROME_PATH || (process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : '/usr/bin/google-chrome');
// LEBL, ITA2, ABAL: recorded, never compared. Not on the menu on 2 January 2027: MKSL, KKI, KOSL, HUN, WHUN. `seen` in status.json keeps every other league ever on it
const CHAMPS = { ACB: 3009, GEOB: 4480, DBBF: 3017, CBFFE: 3068, ITA1: 8053, BNXT: 33680, FIN: 3005, OEBL: 3008, FPDB: 3073, ISR: 2987, KOK: 3550, ABAL: 7197, KLS: 3048, TBL: 3127, BSL: 3014,
  PLK: 2985, LEBL: 2994, FRB: 3410, GBL: 2982, BBL: 3004, FRA1: 3007, FRA2: 3698, SBBF: 3097, LKL: 2978, HKS: 3534, SLB: 49867, ITA2: 3000, CZE2: 3348, PL1L: 3408, FUBB: 3320, WITA: 2999, SUI: 3418, KZS: 3417, NBB: 3001 };
const CODE = new Map(Object.entries(CHAMPS).map(([c, id]) => [id, c]));
const API = 'https://hu-sb2frontend-altenar2.biahosted.com/api/widget/', Q = 'culture=hu-HU&timezoneOffset=-60&integration=vegashu2&deviceType=1&numFormat=hu-HU&countryCode=HU';
// the leagues by name: Vegas's list of all basketball leaves games out (4 of our 29 on 31 December 2026)
// At most 25 leagues a question: Vegas answers for the first 30 and drops the rest without a word (2 January 2027: WITA was lost that way from its first day)
const groups = (ids) => Array.from({ length: Math.ceil(ids.length / 25) }, (_, i) => ids.slice(i * 25, i * 25 + 25));
const OURS = groups(Object.values(CHAMPS)).map((g) => `${API}GetEvents?${Q}&eventCount=0&sportId=0&champIds=${g.join()}`), MENU = `${API}GetSportMenu?${Q}&period=0`, DETAIL = `${API}GetEventDetails?${Q}&eventId=`;
const REFUSED = new Set([401, 403, 429, 451]), LADDERS = 45, GAP = 1500, LADDER_H = 36, BASE = 'odds/wide/', DAY = 864e5;

// pure: the answers to several questions as one
function joined(js) { if (js.some((j) => !['events', 'markets', 'odds'].every((k) => Array.isArray(j[k])))) throw new Error('the feed has no events/markets/odds list: its shape changed'); return Object.fromEntries(['events', 'markets', 'odds'].map((k) => [k, js.flatMap((j) => j[k])])); }
// pure: feed JSON -> { leagues: { code: rows }, starts: { event id: full tip-off time } }
function snapshot(j) {
  if (!Array.isArray(j.events) || !Array.isArray(j.markets) || !Array.isArray(j.odds)) throw new Error('the feed has no events/markets/odds list: its shape changed');
  const ev = new Map(j.events.map((e) => [e.id, e])), leagues = {}, starts = {};
  let other = 0;
  for (const r of rows(j)) {
    const e = ev.get(r[6]), code = CODE.get(e.champId);
    if (code) { (leagues[code] ||= []).push(r); starts[e.id] = e.startDate; } else other++;
  }
  if (j.events.some((e) => e.status === 0) && !Object.keys(leagues).length && !other) throw new Error(`0 games parsed from ${j.events.length} events: the feed's shape changed`);
  return { leagues, starts };
}
// pure: Vegas's own menu -> [[champ id, 'country: league', games]] of basketball. Its list of all basketball events (read here until 2 January 2027) leaves leagues out: Switzerland, Slovenia and Brazil were never seen in it
function menuOf(m) {
  const s = (m.sports || []).find((x) => x.id === 67), C = new Map((m.champs || []).map((c) => [c.id, c])); if (!s || !C.size) throw new Error("the menu has no basketball: its shape changed");
  return (m.categories || []).filter((c) => s.catIds.includes(c.id)).flatMap((c) => c.champIds.map((id) => C.get(id)).filter(Boolean).map((x) => [x.id, `${c.name}: ${x.name}`, x.eventsCount]));
}

// pure: one read into the records. A market = { prev: the league's read before the first sight (null = none), ch: [[at, line, home, away], ...] every change
// (at only = it was gone), last: last read that showed it }; the winner's line is null. first sight = ch[0][0]
function fold(st, snap) {
  st.read ||= {}; st.games ||= {};
  for (const [code, list] of Object.entries(snap.leagues)) for (const r of list) {
    const id = r[6], start = snap.starts[id], g = (st.games[id] ||= { lg: code, start, home: r[1], away: r[2], m: {} });
    if (g.start !== start) { (g.moved ||= []).push([snap.at, g.start]); g.start = start; }
    g.last = snap.at;
    for (const [k, v] of [['ml', r[3] && [null, ...r[3]]], ['hc', r[4]]]) {
      const m = g.m[k]; if (!v && !m) continue;
      if (!m) { g.m[k] = { prev: st.read[code] || null, ch: [[snap.at, ...v]], last: snap.at }; continue; }
      const old = m.ch[m.ch.length - 1].slice(1); if (JSON.stringify(old) !== JSON.stringify(v || [])) m.ch.push([snap.at, ...(v || [])]);
      if (v) m.last = snap.at;
    }
  }
  for (const code of Object.keys(CHAMPS)) st.read[code] = snap.at;   // a league without games was read too
  return st;
}

// quick = somebody is waiting: no wait for the page's pictures, shorter gaps, no ladders of the leagues nobody compares
const UNCOMPARED = new Set(['LEBL', 'ITA2', 'ABAL', 'CZE2']);
// pure: the betting table's own read, if it is from this run -> Map(event id -> ladder)
const FRESH = 10 * 6e4;
const justRead = (s, now) => new Map(s && now - Date.parse(s.at) < FRESH ? Object.values(s.leagues).flat().filter((r) => r[5] && r[6]).map((r) => [r[6], r[5]]) : []);
async function read(quick = false, ladders = true, table = null, menuOnly = false) {
  const browser = await require('puppeteer-core').launch({ executablePath: CHROME, headless: true, timeout: 90000, args: process.platform === 'linux' ? ['--no-sandbox'] : [] });
  const refuse = (where, status) => Object.assign(new Error(`${where}: HTTP ${status}`), REFUSED.has(status) ? { refused: { where, status } } : {});
  try {
    const page = await browser.newPage(), get = (u) => page.evaluate(async (x) => { const r = await fetch(x); return { status: r.status, body: r.status === 200 ? await r.text() : '' }; }, u);
    const p = await page.goto('https://vegas.hu/sports', { waitUntil: quick ? 'domcontentloaded' : 'networkidle2', timeout: 60000 });
    if (menuOnly) { const m = await get(MENU); if (m.status !== 200) throw refuse('menu', m.status); return menuOf(JSON.parse(m.body)); }
    const js = []; for (const u of OURS) { const r = await get(u); if (r.status !== 200) throw refuse('list', r.status); js.push(JSON.parse(r.body)); }
    const at = new Date().toISOString(), all = quick ? null : await get(MENU); if (all && all.status !== 200) throw refuse('menu', all.status);
    const snap = { at, page: p ? p.status() : null, ...snapshot(joined(js)), menu: all ? menuOf(JSON.parse(all.body)).filter(([id]) => !CODE.has(id)) : [] }, now = Date.parse(at);
    const had = justRead(table, now), all_ = Object.values(snap.leagues).flat(); for (const x of all_) if (had.has(x[6])) x[5] = had.get(x[6]);
    const near = Object.entries(snap.leagues).filter(([c]) => !quick || !UNCOMPARED.has(c)).flatMap(([, l]) => l).filter((x) => !x[5]).map((x) => [Date.parse(snap.starts[x[6]]), x]).filter(([t]) => t > now && t - now < LADDER_H * 36e5).sort((a, b) => a[0] - b[0]).slice(0, ladders ? LADDERS : 0);
    snap.ladders = 0; snap.taken = all_.filter((x) => x[5]).length;
    for (const [, x] of near) {
      await new Promise((ok) => setTimeout(ok, quick ? 250 : GAP));
      const d = await get(DETAIL + x[6]).catch(() => ({ status: 0 }));
      if (d.status !== 200) { snap.stopped = d.status; break; }   // the list read is kept, no further call
      x[5] = ladder(JSON.parse(d.body)); snap.ladders++;
    }
    return snap;
  } finally { await browser.close(); }
}

function store() {
  const R2 = require('./r2-put.js'), tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'wide-')), 'x.gz');
  return {
    async put(key, obj) {
      if (!/^odds\/wide\/[\w./-]+$/.test(key) || key.includes('..')) throw new Error(`${key}: this reader writes under ${BASE} only`);
      fs.writeFileSync(tmp, zlib.gzipSync(JSON.stringify(obj))); const r = await R2.putObject('statnet-games', key, tmp); if (!r.ok) throw new Error(`R2 put ${key} failed`);
    },
    async get(key) {   // null = not there; any other trouble stops the run, so nothing is written over a file we could not read
      const r = await R2.getObject('statnet-games', key, tmp);
      if (!r.ok) { if (/404/.test(r.msg || '')) return null; throw new Error(`R2 get ${key} failed`); }
      const b = fs.readFileSync(tmp); return JSON.parse((b[0] === 0x1f && b[1] === 0x8b ? zlib.gunzipSync(b) : b).toString());
    },
  };
}

// games that started over two days ago go to their month's file: first that file, then out of the open list
async function retire(S, st, book, at) {
  const done = {}; for (const [id, g] of Object.entries(st.games)) if (Date.parse(g.start) < Date.parse(at) - 2 * DAY) (done[g.start.slice(0, 7)] ||= {})[id] = g;
  for (const [mon, gs] of Object.entries(done)) { const k = `${BASE}${book}/done-${mon}.json.gz`; await S.put(k, { ...((await S.get(k)) || {}), ...gs }); for (const id in gs) delete st.games[id]; }
}

async function save(S, snap) {
  const day = `${BASE}vegas/reads/${snap.at.slice(0, 10)}.json.gz`, gk = `${BASE}vegas/games.json.gz`, h = (await S.get(day)) || { date: snap.at.slice(0, 10), reads: [] }, st = (await S.get(gk)) || {};
  const { menu, ...raw } = snap; h.reads.push(raw); await S.put(day, h);
  fold(st, snap);
  await retire(S, st, 'vegas', snap.at);
  await S.put(gk, st);
  const leagues = Object.fromEntries(Object.entries(snap.leagues).map(([c, l]) => [c, l.length]));
  await S.put(`${BASE}status.json`, { at: snap.at, games: Object.values(leagues).reduce((a, b) => a + b, 0), leagues, ladders: snap.ladders, stopped: snap.stopped || null, page: snap.page, menu,
    seen: { ...((await S.get(`${BASE}status.json`)) || {}).seen, ...Object.fromEntries(menu.map(([id, name]) => [id, name])) } });
}

async function saveList(S, snap) { const k = `${BASE}vegas/games.json.gz`, st = await S.get(k); if (!st) throw new Error('no games.json.gz yet: the full reading makes it'); await S.put(k, fold(st, snap)); }

async function selfTest() {
  const e = (id, champId, startDate) => ({ id, champId, status: 0, startDate, name: `H${id} vs. A${id}`, marketIds: [id * 10, id * 10 + 1] });
  const j = { events: [e(1, 3009, '2026-12-31T19:00:00Z'), e(2, 2980, '2027-01-01T01:00:00Z')], champs: [{ id: 2980, name: 'NBA' }],
    markets: [1, 2].flatMap((i) => [{ id: i * 10, typeId: 219, oddIds: [i * 100, i * 100 + 1] }, { id: i * 10 + 1, typeId: 223, sv: '-4.5', oddIds: [i * 100 + 2, i * 100 + 3] }]),
    odds: [1, 2].flatMap((i) => [1.5, 2.5, 1.85, 1.86].map((price, k) => ({ id: i * 100 + k, price }))) };
  const s = snapshot(j); assert.deepStrictEqual(s, { leagues: { ACB: [['12-31T19:00', 'H1', 'A1', [1.5, 2.5], [-4.5, 1.85, 1.86], null, 1]] }, starts: { 1: '2026-12-31T19:00:00Z' } });
  assert.deepStrictEqual(snapshot(joined([{ events: [], markets: [], odds: [] }, j])), s); assert.throws(() => joined([j, {}]), /shape/);
  assert.ok(groups([...Array(60).keys()]).every((g) => g.length <= 25) && groups([...Array(60).keys()]).flat().length === 60);
  assert.deepStrictEqual(menuOf({ sports: [{ id: 67, catIds: [5] }], categories: [{ id: 5, name: 'Svájc', champIds: [3418] }, { id: 6, name: 'Svájc', champIds: [3059] }], champs: [{ id: 3418, name: 'SB Liga', eventsCount: 4 }, { id: 3059, name: 'foci', eventsCount: 7 }] }), [[3418, 'Svájc: SB Liga', 4]]); assert.throws(() => menuOf({}), /menu/);
  assert.throws(() => snapshot({ events: [] }), /shape/); assert.throws(() => snapshot({ events: [{ status: 0, name: 'A - B' }], markets: [], odds: [] }), /shape/);
  const at = (h) => `2026-12-30T0${h}:00:00.000Z`, none = { leagues: {}, starts: {} }, st = fold({}, { at: at(1), ...none }), v = JSON.parse(JSON.stringify(s));
  fold(st, { at: at(2), ...s }); fold(st, { at: at(3), ...s }); v.leagues.ACB[0][4] = [-5.5, 1.85, 1.85]; fold(st, { at: at(4), ...v }); v.leagues.ACB[0][4] = null; fold(st, { at: at(5), ...v });
  assert.deepStrictEqual(st.games[1].m.hc, { prev: at(1), ch: [[at(2), -4.5, 1.85, 1.86], [at(4), -5.5, 1.85, 1.85], [at(5)]], last: at(4) }); assert.deepStrictEqual(st.games[1].m.ml, { prev: at(1), ch: [[at(2), null, 1.5, 2.5]], last: at(5) });
  assert.strictEqual(st.read.GEOB, at(5));
  { const F = { 'odds/wide/vegas/games.json.gz': { games: {}, read: {} } }, T = { get: async (k) => F[k] || null, put: async (k, v) => { F[k] = v; } }; await saveList(T, { at: at(6), ...s }); assert.deepStrictEqual(Object.keys(F), ['odds/wide/vegas/games.json.gz']); assert.strictEqual(F['odds/wide/vegas/games.json.gz'].games[1].m.ml.ch[0][0], at(6)); }
  { const s = { at: at(1), leagues: { ACB: [['x', 'H', 'A', null, null, [[-1, 2, 2]], 7], ['x', 'H', 'A', null, null, null, 8]] } }, t = Date.parse(at(1)); assert.deepStrictEqual([[...justRead(s, t + 5 * 6e4)], justRead(s, t + 11 * 6e4).size, justRead(null, t).size], [[[7, [[-1, 2, 2]]]], 0, 0]); }
  Object.assign(process.env, { R2_ACCOUNT_ID: 'x', R2_ACCESS_KEY_ID: 'x', R2_SECRET_ACCESS_KEY: 'x' });
  return Promise.all(['odds/vegas/intl-latest.json.gz', 'odds/wide/../vegas/x'].map((k) => assert.rejects(store().put(k, {}), /only/))).then(() => console.log('vegas-wide-read self-test passed'));
}

module.exports = { snapshot, fold, read, store, retire, REFUSED };
if (require.main === module) (async () => {
  if (process.argv.includes('--self-test')) return selfTest();
  if (process.argv.includes('--menu')) return console.log((await read(true, false, null, true)).map(([id, name, n]) => `${String(id).padStart(6)}  ${name}, ${n} listed${CODE.has(id) ? `  = ${CODE.get(id)}, read` : ''}`).join('\n'));
  if (process.argv.includes('--blocked')) { if (!(await store().get(`${BASE}blocked.json`))) process.exit(1); return console.log('::warning::Vegas refused an earlier read: the NBA is not read there either until a person removes odds/wide/blocked.json'); }
  const now = process.argv.includes('--now'), list = process.argv.includes('--list'), quick = now || list, S = quick || process.argv.includes('--r2') ? store() : null;
  if (S && await S.get(`${BASE}blocked.json`)) { console.log('::warning::odds/wide/blocked.json exists: Vegas refused an earlier read, nothing is read until a person removes it'); return; }
  let snap; try { snap = await read(quick, !list, S && !quick ? await S.get('odds/vegas/intl-latest.json.gz') : null); } catch (e) { if (S && e.refused) { await S.put(`${BASE}blocked.json`, { at: new Date().toISOString(), ...e.refused }); } throw e; }
  if (S) { if (list) await saveList(S, snap); else if (quick) await S.put(`${BASE}vegas/now.json.gz`, snap); else await save(S, snap); if (REFUSED.has(snap.stopped)) await S.put(`${BASE}blocked.json`, { at: snap.at, where: 'detail', status: snap.stopped }); }
  else { const f = path.join(__dirname, '..', 'pipeline-cache', 'vegas-wide'); fs.mkdirSync(f, { recursive: true }); fs.writeFileSync(path.join(f, snap.at.replace(/[:.]/g, '-') + '.json'), JSON.stringify(snap)); }
  console.log(`${snap.at}: ${Object.entries(snap.leagues).map(([c, l]) => `${c} ${l.length}`).join(', ') || 'no game'} | page HTTP ${snap.page} | ladders ${snap.ladders}, from the betting table's read ${snap.taken}${snap.stopped != null ? `, stopped at HTTP ${snap.stopped}` : ''}`);
})().catch((e) => { console.error('FAILED: ' + e.message); process.exit(1); });
