#!/usr/bin/env node
// polymarket-nba-read.js — the SHARP side of the same-moment price log (improvement 1, pipeline/league-betting/journey.md part 3):
// Polymarket's NBA game moneylines, read in the same GitHub run as Vegas and Tippmix (nba-watch.yml in the public repo statnet-odds), so each soft
// book price has a sharp fair price taken minutes apart. gamma-api answers from Hungary and GitHub; no login, no headers.
//
//   node pipeline/polymarket-nba-read.js [--r2]     --r2: odds/polymarket/nba-latest.json.gz + odds/polymarket/nba/<date>.json.gz
//   node pipeline/polymarket-nba-read.js --lines [--r2]   every spread/total line instead: odds/polymarket/nba-lines-latest.json.gz + nba-lines/<date>.json.gz
//
// Row per game: [startUTC, slug, outcomeA, outcomeB, pA mid, bestBid A, bestAsk A, last trade A, liquidity]. Read only.
'use strict';
const { toR2 } = require('./vegas-nba-read.js');
const HORIZON_H = 96;   // games tipping off within 4 days (Vegas lists 2-4 days ahead, Tippmix ~48 h)

async function get(url) {
  for (let k = 1; ; k++) {
    try { const r = await fetch(url); if (r.status === 200) return await r.json(); throw new Error('HTTP ' + r.status); }
    catch (e) { if (k >= 4) throw new Error(url + ': ' + e.message); await new Promise((r) => setTimeout(r, 1000 * 2 ** k)); }
  }
}

async function read() {
  const now = Date.now(), games = [];
  for (let off = 0; off < 1000; off += 100) {
    const page = await get(`https://gamma-api.polymarket.com/events?tag_slug=nba&closed=false&active=true&limit=100&offset=${off}`);
    for (const e of page) {
      if (!/^nba-[a-z]+-[a-z]+-\d{4}-\d\d-\d\d$/.test(e.slug)) continue;   // game events only (props and futures have longer slugs)
      const t = Date.parse(e.startTime || e.endDate), m = (e.markets || []).find((x) => x.slug === e.slug);
      if (!m || !(t > now) || t > now + HORIZON_H * 3600e3) continue;
      const out = JSON.parse(m.outcomes || '[]'), px = JSON.parse(m.outcomePrices || '[]').map(Number);
      if (out.length !== 2 || !(px[0] > 0 && px[0] < 1)) continue;
      games.push([new Date(t).toISOString().slice(0, 16), e.slug, out[0], out[1], px[0], m.bestBid ?? null, m.bestAsk ?? null, m.lastTradePrice ?? null, Math.round(+m.liquidity || 0)]);
    }
    if (page.length < 100) break;
  }
  return games.sort((a, b) => (a[0] < b[0] ? -1 : 1));
}

// Every full-game spread and total line of the upcoming games (the ladder runs about ±1.5..±34.5; days out only the
// moneyline is listed). Row: [slug, 'spreads'|'totals', outcome 0 (the team the line is on, or 'Over'), line,
// mid of outcome 0, bestBid, bestAsk, liquidity, volume]. Prices are for outcome 0.
const LINE_TYPES = new Set(['spreads', 'totals']);
async function readLines() {
  const now = Date.now(), rows = [];
  let soon = 0;
  for (let off = 0; off < 1000; off += 100) {
    const page = await get(`https://gamma-api.polymarket.com/events?tag_slug=nba&closed=false&active=true&limit=100&offset=${off}`);
    for (const e of page) {
      if (!/^nba-[a-z]+-[a-z]+-\d{4}-\d\d-\d\d$/.test(e.slug)) continue;
      const t = Date.parse(e.startTime || e.endDate);
      if (!(t > now) || t > now + HORIZON_H * 3600e3) continue;
      if (t < now + 30 * 3600e3) soon++;
      for (const m of e.markets || []) {
        if (!LINE_TYPES.has(m.sportsMarketType) || !Number.isFinite(+m.line)) continue;
        const out = JSON.parse(m.outcomes || '[]'), px = JSON.parse(m.outcomePrices || '[]').map(Number);
        if (out.length !== 2) continue;
        rows.push([e.slug, m.sportsMarketType, out[0], +m.line, px[0], m.bestBid ?? null, m.bestAsk ?? null, Math.round(+m.liquidity || 0), Math.round(+m.volume || 0)]);
      }
    }
    if (page.length < 100) break;
  }
  if (soon && !rows.length) throw new Error(`${soon} NBA games within 30 h but 0 spread/total lines: the feed or its shape changed`);
  return rows;
}

if (require.main === module) (async () => {
  if (process.argv.includes('--lines')) {   // own step in nba-watch, so a lines failure never costs the moneyline read
    const lines = await readLines(), at = new Date().toISOString(), n = new Set(lines.map((r) => r[0])).size;
    console.log(`${lines.length} spread/total lines in ${n} NBA games at ${at}`);
    if (process.argv.includes('--r2')) await toR2({ at, lines }, 'odds/polymarket/nba-lines');
    return;
  }
  const games = await read(), at = new Date().toISOString();
  if (!games.length) throw new Error('0 upcoming NBA games on Polymarket: the feed or its shape changed');   // parsers must scream on zero
  console.log(`${games.length} NBA games on Polymarket at ${at}`);
  for (const g of games.slice(0, 12)) console.log(`  ${g[0]}Z  ${g[2]} vs ${g[3]}  ${(100 * g[4]).toFixed(1)}%  bid ${g[5]} ask ${g[6]}  liq ${g[8]}`);
  if (process.argv.includes('--r2')) await toR2({ at, games }, 'odds/polymarket/nba');
})().catch((e) => { console.error('FAILED: ' + e.message); process.exit(1); });

module.exports = { read, readLines };
