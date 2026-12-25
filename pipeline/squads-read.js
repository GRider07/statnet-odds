#!/usr/bin/env node
// squads-read.js — a recorder: today's squad lists of three leagues from their own public pages, once a night. Nothing live reads its files.
// The pages show no join date, so a day that is not saved is lost. Raw dated copies, R2 odds/wide/squads/<CODE>/<UTC day>.json.gz
// (never rosters/<season>/intl-<CODE>.json: the live build looks there).
//   ACB  the squad data inside each club's page; `players` and `playerAbsences` kept apart (the second list is not part of the squad)
//   DBBF the league's own squad feed, one answer a club · GEOB the federation's Genius Sports pages, competition 50115 (names in Georgian script)
// This repo's log is public: league, counts, status and key only. No names, no page text, no error text.
// A refusal stops the league and leaves blocked-<CODE>.json, which only a person removes; one request at a time, 2 s apart.
//   node pipeline/squads-read.js --r2 | --self-test
'use strict';
const assert = require('assert');
const { store, REFUSED } = require('./vegas-wide-read.js');
const SEASON = '2026-27', BASE = 'odds/wide/squads/', UA = { 'User-Agent': 'squad-list-reader/1.0 (nightly, one request at a time)' };   // DK's club ids and Georgia's competition id are this season's: renew both each autumn
const DK = { bak: 'ktcu9aaala', bcc: 'ka7lusvmtn', bac: 'swr1d65lew', bkv: 'wv1lcxg0u2', bms: 'kgejfzwwbd', glx: 'nuzzapynfd', hol: 'rfo82vr830', hic: 'hip2m60a45', ran: 'gvvuxe9ysw', sve: 'kgmhwo9l5d', tfn: 'iutrlqp3ef', vbh: 'ozojzoejir' };
const GEO = 'https://hosted.dcd.shared.geniussports.com/GEO/en/competition/50115/', ACB = 'https://acb.com/es/liga/equipos';
const stop = (what) => Object.assign(new Error(what), { what });   // `what` is written by us, so it may be logged

// pure: the JSON object that follows "currentRoster": inside the page (quotes escaped there)
function acbRoster(html) {
  const s = html.replace(/\\"/g, '"'), i = s.indexOf('"currentRoster":{'); if (i < 0) throw stop('no squad data in the page');
  let d = 0, q = false, j = i + 16;
  for (; j < s.length; j++) { const c = s[j]; if (c === '\\') { j++; continue; } if (c === '"') q = !q; else if (!q && c === '{') d++; else if (!q && c === '}' && --d === 0) break; }
  let o; try { o = JSON.parse(s.slice(i + 16, j + 1)); } catch (e) { throw stop('the squad data does not parse'); }
  if (!Array.isArray(o.players) || !Array.isArray(o.playerAbsences)) throw stop('the squad data changed its shape');
  return { players: o.players, playerAbsences: o.playerAbsences };
}
const uniq = (html, re) => [...new Set([...html.matchAll(re)].map((m) => m[1]))];
const geoMen = (html) => uniq(html, /\/person\/(\d+)/g).length;

// each league: clubs() -> [[club, url]], read(body) -> { raw, men }
const LEAGUES = {
  ACB: { clubs: async (get) => uniq(await get(ACB), /\/es\/liga\/equipos\/([a-z0-9-]+-\d+)(?=["\\/])/g).map((c) => [c, `${ACB}/${c}/plantilla`]), n: 18, read: (b) => { const r = acbRoster(b); return { raw: r, men: r.players.length, out: r.playerAbsences.length }; } },
  DBBF: { clubs: async () => Object.entries(DK).map(([c, u]) => [c, `https://www.basketligaen.dk/api/sports-v2/athletes/by-team-uuid/${u}`]), n: 12, read: (b) => { const j = JSON.parse(b); return { raw: j, men: j.flatMap((g) => g.players).length }; } },
  GEOB: { clubs: async (get) => uniq(await get(GEO + 'teams'), /\/team\/(\d+)/g).map((c) => [c, `${GEO}team/${c}/roster`]), n: 11, read: (b) => ({ raw: b, men: geoMen(b) }) },
};

async function one(code, S, at) {
  const L = LEAGUES[code], block = `${BASE}blocked-${code}.json`;
  if (await S.get(block)) return { at, blocked: true };
  const get = async (u) => {
    await new Promise((ok) => setTimeout(ok, 2000));
    const r = await fetch(u, { headers: UA, signal: AbortSignal.timeout(30000) });
    if (r.status !== 200) { if (REFUSED.has(r.status)) await S.put(block, { at, status: r.status }); throw stop(`HTTP ${r.status}`); }
    return r.text();
  };
  const clubs = await L.clubs(get); if (clubs.length !== L.n) throw stop(`${clubs.length} clubs instead of ${L.n}`);
  const out = {}; let men = 0, absent = 0;
  for (const [c, u] of clubs) { const r = L.read(await get(u)); if (!r.men) throw stop('a club without a single man'); out[c] = r.raw; men += r.men; absent += r.out || 0; }
  const key = `${BASE}${code}/${at.slice(0, 10)}.json.gz`; await S.put(key, { at, season: SEASON, clubs: out });
  return { at, ok: true, clubs: clubs.length, men, ...(absent ? { absent } : {}), key };
}

function selfTest() {
  const page = 'x{\\"currentRoster\\":{\\"players\\":[{\\"n\\":\\"a}b\\"}],\\"staff\\":[],\\"playerAbsences\\":[{\\"n\\":\\"c\\"}]},\\"z\\":1}';
  assert.deepStrictEqual(acbRoster(page), { players: [{ n: 'a}b' }], playerAbsences: [{ n: 'c' }] });
  assert.throws(() => acbRoster('<html>'), /no squad data/); assert.throws(() => acbRoster('"currentRoster":{"players":[]}'), /shape/);
  assert.strictEqual(geoMen('<a href="x/person/12?"><a href="x/person/12?"><a href="x/person/7?">'), 2);
  console.log('squads-read self-test passed');
}

if (require.main === module) (async () => {
  if (process.argv.includes('--self-test')) return selfTest();
  const S = store(), at = new Date().toISOString(), st = (await S.get(`${BASE}status.json`)) || {}; let bad = 0;
  for (const code of Object.keys(LEAGUES)) {
    let r; try { r = await one(code, S, at); } catch (e) { r = { at, error: e.what || 'read failed' }; }
    st[code] = { ...r, good: r.ok ? at : (st[code] || {}).good || null }; if (!r.ok) bad++;
    console.log(`${code}: ${JSON.stringify(st[code])}`);
  }
  await S.put(`${BASE}status.json`, st);
  if (bad) process.exitCode = 1;
})().catch(() => { console.error('FAILED: storage'); process.exit(1); });
module.exports = { acbRoster, geoMen, LEAGUES };
