#!/usr/bin/env node
// vegas-intl-read.js — vegas.hu prices for the four watch leagues (ACB, GEOB, DBBF, CBFFE), read the same way as
// vegas-nba-read.js (headless Chrome opens vegas.hu, the page itself calls the Altenar feed; no header faking).
//   node pipeline/vegas-intl-read.js [--r2]
// Snapshot { at, leagues: { ACB: [rows], ... } } with rows exactly as vegas-nba-read.js rows() makes them. --r2 writes
// R2 odds/vegas/intl-latest.json.gz and appends to odds/vegas/intl/<UTC date>.json.gz. Read only, nothing is bet.
'use strict';
const fs = require('fs'), path = require('path'), zlib = require('zlib'), os = require('os');
const puppeteer = require('puppeteer-core');
const { rows, ladders } = require('./vegas-nba-read.js');
const CHROME = process.env.CHROME_PATH || (process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : '/usr/bin/google-chrome');
const CHAMPS = { ACB: 3009, GEOB: 4480, DBBF: 3017, CBFFE: 3068 };   // GEOB = Georgian Superleague (Batumi, Kutaisi...), NOT Greece (2982)
const feed = (id) => `https://hu-sb2frontend-altenar2.biahosted.com/api/widget/GetEvents?culture=hu-HU&timezoneOffset=-60&integration=vegashu2&deviceType=1&numFormat=hu-HU&countryCode=HU&eventCount=0&sportId=0&champIds=${id}`;
const OUT = path.join(__dirname, '..', 'pipeline-cache', 'winprob', 'vegas-intl');

async function read() {
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, timeout: 90000, args: process.platform === 'linux' ? ['--no-sandbox'] : [] });   // a cold runner's Chrome took >30 s (the default) 4x in Nov-Dec
  try {
    const page = await browser.newPage();
    await page.goto('https://vegas.hu/sports', { waitUntil: 'networkidle2', timeout: 60000 });
    const out = {};
    for (const [code, id] of Object.entries(CHAMPS)) {
      const r = await page.evaluate(async (u) => { const x = await fetch(u); return { status: x.status, body: await x.text() }; }, feed(id));
      if (r.status !== 200) throw new Error(`${code}: Vegas feed answered HTTP ${r.status}: ${r.body.slice(0, 200)}`);
      const j = JSON.parse(r.body);
      out[code] = rows(j, await ladders(page, j));
    }
    // games in play: one basketball live feed; the list feed above no longer carries them. score [home, away], ls = "1. negyed"
    const lr = await page.evaluate(async (u) => { const x = await fetch(u); return { status: x.status, body: await x.text() }; }, feed(0).replace('GetEvents', 'GetLiveEvents').replace(/&eventCount=0&sportId=0&champIds=0/, '&sportId=67'));
    const live = {};
    if (lr.status === 200) for (const e of JSON.parse(lr.body).events || []) {
      const code = Object.keys(CHAMPS).find((c) => CHAMPS[c] === e.champId), [home, away] = String(e.name).split(' vs. ');
      if (code && away && Array.isArray(e.score)) (live[code] = live[code] || []).push({ start: e.startDate, home, away, sc: e.score.length === 2 ? e.score : null, st: (/^(\d)\./.exec(e.liveTime || '') || [])[1] ? `${/^(\d)\./.exec(e.liveTime)[1]}q` : e.liveTime || null });
    }
    return { out, live };
  } finally { await browser.close(); }
}

// 0 games in all four leagues: a break, or a changed feed? Games the last good read of either book listed for later (over an hour from
// now) cannot have been played, so with 2 or more of them the read is broken (owner 2026-12-26). Used by tippmix-intl-read.mjs too.
const due = (snap, now) => Object.values((snap || {}).leagues || {}).flat().filter((g) => {
  const s = Array.isArray(g) ? g[0] : g.start, y = +snap.at.slice(0, 4) + (Array.isArray(g) && s.slice(0, 2) < snap.at.slice(5, 7) ? 1 : 0);   // Vegas rows: "01-03T17:00", UTC
  return Date.parse(Array.isArray(g) ? `${y}-${s}:00Z` : s) > now + 36e5;
}).length;
async function brokenIfDue() {
  const R2 = require('./r2-put.js'), f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'due-')), 'x.gz');
  for (const book of ['vegas', 'tippmix']) {
    const r = await R2.getObject('statnet-games', `odds/${book}/intl-latest.json.gz`, f);
    if (!r.ok) throw new Error(`0 games in all four leagues, and ${book}'s last read could not be checked: ${r.msg}`);
    const b = fs.readFileSync(f), snap = JSON.parse((b[0] === 0x1f && b[1] === 0x8b ? zlib.gunzipSync(b) : b).toString()), n = due(snap, Date.now());
    if (n >= 2) throw new Error(`0 games in all four leagues, but ${book} listed ${n} games still to come (read ${snap.at}): the feed changed`);
  }
}
{ // self-check
  const at = '2026-12-31T20:00:00Z', now = Date.parse(at), v = (s) => ({ at, leagues: { ACB: [[s, 'A', 'B']] } }), t = (s) => ({ at, leagues: { ACB: [], GEOB: [{ start: s }] } });
  require('assert').deepStrictEqual([v('01-03T17:00'), v('12-31T18:00'), v('12-31T20:30'), v('12-31T22:00'), t('2027-01-02T17:00:00Z'), t('2026-12-30T17:00:00Z'), null].map((s) => due(s, now)), [1, 0, 0, 1, 1, 0, 0]);
}

async function toR2(snap, base = 'odds/vegas/intl') {   // also used by tippmix-intl-read.mjs (base odds/tippmix/intl)
  const R2 = require('./r2-put.js'), tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vegas-')), day = snap.at.slice(0, 10);
  const put = async (key, obj) => { const f = path.join(tmp, 'x.gz'); fs.writeFileSync(f, zlib.gzipSync(JSON.stringify(obj))); const r = await R2.putObject('statnet-games', key, f); if (!r.ok) throw new Error(`R2 put ${key} failed: ${r.msg}`); };
  let hist = { date: day, reads: [] };
  const f = path.join(tmp, 'day.gz'), g = await R2.getObject('statnet-games', `${base}/${day}.json.gz`, f);
  if (g.ok) { const b = fs.readFileSync(f); hist = JSON.parse((b[0] === 0x1f && b[1] === 0x8b ? zlib.gunzipSync(b) : b).toString()); }
  else if (!/404|NoSuchKey|not found/i.test(g.msg || '')) throw new Error(`R2 get of today's history failed (${g.msg}): not overwriting it`);
  hist.reads.push(snap);
  await put(`${base}/${day}.json.gz`, hist);
  await put(`${base}-latest.json.gz`, snap);
  console.log(`R2: ${base}/${day}.json.gz now holds ${hist.reads.length} reads`);
}

module.exports = { toR2, brokenIfDue, due };

if (require.main === module) (async () => {
  const { out: leagues, live } = await read(), at = new Date().toISOString();
  const total = Object.values(leagues).reduce((s, l) => s + l.length, 0);
  console.log(Object.entries(leagues).map(([c, l]) => `${c} ${l.length}`).join(', '));
  // 0 games everywhere: nothing is written, so R2 keeps the last real read. With no game due it is a break (FIBA windows pause all four leagues)
  if (!total) { if (process.argv.includes('--r2')) await brokenIfDue(); console.log('::warning::0 games in all four leagues and none due: a league break, nothing written'); return; }
  const snap = { at, leagues, live };
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, at.replace(/[:.]/g, '-') + '.json'), JSON.stringify(snap));
  if (process.argv.includes('--r2')) await toR2(snap);
})().catch((e) => { console.error('FAILED: ' + e.message); process.exit(1); });
