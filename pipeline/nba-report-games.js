#!/usr/bin/env node
// nba-report-games.js — which games the newest official NBA injury report lists, into R2 odds/nba/report-games.json:
// { at, date, name, games: ["LAL@NOP|2026-12-31", ...] }. The odds-watcher Worker starts an open NBA run for a waiting game only once
// it is here (owner 2026-12-31); it reads the same report the same way as nba-live-score.js --open: today's newest, or
// yesterday's last while today's has no player, never ESPN (no game dates). A report that cannot be read leaves the old file: the Worker sees its age and goes back
// to hourly tries, as on a day whose report lists no game (24 December). Lives in the private repo, a copy runs in GRider07/statnet-odds (nba-report.yml). Needs pdftotext.
//   node pipeline/nba-report-games.js [--r2]
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), { etDate, report } = require('./nba-injury-report.js');
const gamesOf = (rows) => [...new Set(rows.map((r) => `${r.matchup}|${r.date.slice(6)}-${r.date.slice(0, 2)}-${r.date.slice(3, 5)}`))].sort();

if (require.main === module) (async () => {
  const now = Date.now(), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rep-'));
  let date = etDate(now), rep = await report(date, dir);
  if (!rep) rep = await report(date = etDate(now - 864e5), dir);
  if (!rep) return console.log('::warning::no official injury report read; the old file stays');
  const o = { at: new Date(now).toISOString(), date, name: rep.name, games: gamesOf(rep.rows) };
  console.log(`report ${date} ${rep.name}: ${o.games.length} games: ${o.games.join(', ')}`);
  if (!process.argv.includes('--r2')) return;
  const f = path.join(dir, 'x.json'); fs.writeFileSync(f, require('zlib').gzipSync(JSON.stringify(o)));
  const r = await require('./r2-put.js').putObject('statnet-games', 'odds/nba/report-games.json', f);
  if (!r.ok) throw new Error('R2 put: ' + r.msg);
  // the whole report once, when a new one is out: odds/nba/injury-latest.json.gz and a file a day (until 2027-01-01 nba-injury-read.js, with every price read)
  const old = path.join(dir, 'old'), g = await require('./r2-put.js').getObject('statnet-games', 'odds/nba/injury-latest.json.gz', old), b = g.ok && fs.readFileSync(old);
  const was = b && JSON.parse((b[0] === 0x1f ? require('zlib').gunzipSync(b) : b).toString());
  if (!was || was.date !== date || (was.rep || {}).name !== rep.name) await require('./vegas-nba-read.js').toR2({ at: o.at, date, rep: { name: rep.name, rows: rep.rows } }, 'odds/nba/injury');
})().catch((e) => console.log(`::warning::${e.message}; the old file stays`));   // never red: every 10 min it would be an email each; the Worker tells the owner once

module.exports = { gamesOf };
