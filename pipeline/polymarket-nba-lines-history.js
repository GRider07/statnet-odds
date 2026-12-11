#!/usr/bin/env node
// polymarket-nba-lines-history.js — hourly price path of every full-game spread, total and moneyline market of the NBA
// games on Polymarket, for the ladder study (how the ±1.5..±34.5 lines are priced and what they paid). The full ladder
// exists from 2026/27 (2025/26 games had ~4 spread lines). Polymarket's hosts refuse connections from Hungary, so this runs
// on GitHub Actions in the PUBLIC repo GRider07/statnet-odds (.github/workflows/polymarket-nba-lines-history.yml, a copy).
// prices-history is the traded/mid price, not bid/ask: the spread between them comes from the hourly nba-lines reads.
// Writes <out>: [{ slug, start, type, o: outcome 0, line, r: 1 if outcome 0 won / 0 / null, h: [[t, p of outcome 0], ...] }] gzip'd.
// Usage: node pipeline/polymarket-nba-lines-history.js --from=2026-10-01 --to=2026-12-11 --out=poly-nba-lines.json.gz
'use strict';
const fs = require('fs'), zlib = require('zlib');
const arg = (k, d) => { const a = process.argv.find((x) => x.startsWith(`--${k}=`)); return a ? a.split('=')[1] : d; };
const FROM = arg('from', '2026-10-01'), TO = arg('to', new Date().toISOString().slice(0, 10)), OUT = arg('out', 'poly-nba-lines.json.gz');
const HOURS = +arg('hours', '96');   // how far before tip-off the path starts
const TYPES = new Set(['moneyline', 'spreads', 'totals']);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function get(url) {
  for (let k = 1; ; k++) {
    let r;
    try { r = await fetch(url); if (r.status === 200) return await r.json(); throw new Error('HTTP ' + r.status); }
    // a 4xx (410 Gone: the preseason's expired markets) is final: retrying it cost ~1 min a market and ate the first 2 h run (12-11)
    catch (e) { if (k >= 6 || (r && r.status >= 400 && r.status < 500 && r.status !== 429)) throw new Error(url + ': ' + e.message); await sleep(1000 * 2 ** k); }
  }
}

// resolved outcome 0: 1 won, 0 lost, null not settled (a push cannot happen on half-point lines)
const result = (m) => { const p = JSON.parse(m.outcomePrices || '[]').map(Number); return p[0] === 1 ? 1 : p[0] === 0 && p[1] === 1 ? 0 : null; };

async function main() {
  const evs = [], made = new Date(Date.parse(FROM) - 30 * 864e5).toISOString().slice(0, 10);   // startDate is the event's creation (~2 weeks before the game), so start 30 days early; the game date is checked below
  for (let off = 0; ; off += 100) {
    const page = await get(`https://gamma-api.polymarket.com/events?tag_slug=nba&closed=true&limit=100&offset=${off}&order=id&ascending=true&start_date_min=${made}T00:00:00Z`);
    for (const e of page) { const d = (e.slug.match(/^nba-[a-z]+-[a-z]+-(\d{4}-\d\d-\d\d)$/) || [])[1]; if (d && d >= FROM && d <= TO) evs.push(e); }
    if (page.length < 100) break;
    await sleep(150);
  }
  const mkts = [];
  for (const e of evs) for (const m of e.markets || []) {
    if (!TYPES.has(m.sportsMarketType) || !m.clobTokenIds || !m.gameStartTime) continue;
    const start = Date.parse(m.gameStartTime.replace(' ', 'T').replace('+00', 'Z')) / 1000;
    mkts.push({ slug: e.slug, start, type: m.sportsMarketType, o: JSON.parse(m.outcomes)[0], line: Number.isFinite(+m.line) && m.line != null ? +m.line : null, r: result(m), tok: JSON.parse(m.clobTokenIds)[0] });
  }
  console.log(`${evs.length} game events, ${mkts.length} markets (${mkts.filter((m) => m.type === 'spreads').length} spread lines)`);
  const out = [], save = (o) => fs.writeFileSync(OUT, zlib.gzipSync(JSON.stringify(o)));
  let i = 0, fail = 0;
  const worker = async () => {
    for (let m; (m = mkts[i++]);) {
      try {
        // the CLOB's /prices-history answers 410 Gone since 12-11; its replacement is the data host's v2 route (30-min buckets: a grain the docs recommend, kept >= 90 days)
        const j = await get(`https://data-api.polymarket.com/v2/prices-history?token_id=${m.tok}&start=${m.start - HOURS * 3600}&end=${m.start}&bucket_seconds=1800`);
        if (j.pagination && j.pagination.has_more) throw new Error('more than one page');   // 192 points max per 96 h window, far under the 10000 page
        const { tok, ...rest } = m;
        out.push({ ...rest, h: (j.data || []).map((x) => [x.timestamp, x.price]) });
      } catch (err) { fail++; console.log('fail', m.slug, m.type, m.line, err.message); }
      if (i % 1000 === 0) { console.log(`  ${i}/${mkts.length}, ${fail} failed`); save(out); }   // saved as it goes: a run cut off at the job's time limit keeps what it pulled
      await sleep(250);   // 4 workers ~16/s, under the route's 200 per 10 s per address
    }
  };
  await Promise.all([1, 2, 3, 4].map(worker));
  save(out);
  const pts = out.reduce((a, g) => a + g.h.length, 0), withH = out.filter((g) => g.h.length).length;
  console.log(`${out.length} markets, ${withH} with a price path, ${pts} price points, ${fail} failed -> ${OUT}`);
  if (!mkts.length || out.length < mkts.length * 0.8 || withH < out.length * 0.3) throw new Error('too few markets or price paths: check the API');
}
main().catch((e) => { console.error(e); process.exit(1); });
