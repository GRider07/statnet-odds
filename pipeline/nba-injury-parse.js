// nba-injury-parse.js — one official NBA injury report (pdftotext -raw text) -> [{ date, matchup, team, player ("First Last"), status }]
// Shared by nba-injury-reports-pull.js (the 2025/26 archive) and nba-live-score.js (tonight's report).
'use strict';
const STATUS = 'Out|Questionable|Doubtful|Probable|Available';
const TEAMS = ['Atlanta Hawks', 'Boston Celtics', 'Brooklyn Nets', 'Charlotte Hornets', 'Chicago Bulls', 'Cleveland Cavaliers', 'Dallas Mavericks', 'Denver Nuggets', 'Detroit Pistons', 'Golden State Warriors', 'Houston Rockets', 'Indiana Pacers', 'LA Clippers', 'Los Angeles Lakers', 'Memphis Grizzlies', 'Miami Heat', 'Milwaukee Bucks', 'Minnesota Timberwolves', 'New Orleans Pelicans', 'New York Knicks', 'Oklahoma City Thunder', 'Orlando Magic', 'Philadelphia 76ers', 'Phoenix Suns', 'Portland Trail Blazers', 'Sacramento Kings', 'San Antonio Spurs', 'Toronto Raptors', 'Utah Jazz', 'Washington Wizards'];

// one report's text -> [{ date, matchup, team, player ("First Last"), status, reason }]; reason (injury study 12-13) = the Reason column,
// whose text pdftotext may put on the following line(s): those lines are joined onto the last row
function parse(txt) {
  const rows = [];
  let date = null, matchup = null, team = null, last = null;
  // surnames may start with lower-case particles ("da Silva, Tristan", "van der Plas"): before 12-11 those rows were dropped
  const re = new RegExp(`^(.*?)((?:[a-z][a-z'.]{0,3} )*[A-Z][A-Za-z'.\\- ]*(?:,? (?:Jr\\.|Sr\\.|II|III|IV))?, [A-Z][A-Za-z'.\\- ]*?) (${STATUS})\\b ?(.*)$`);
  for (let l of txt.split(/\r?\n/)) {
    if (/^Injury Report: |^Page \d+ of \d+|^Game Date Game Time/.test(l) || !l.trim()) continue;
    let st = false;
    const d = l.match(/^(\d\d\/\d\d\/\d{4}) /); if (d) { date = d[1]; l = l.slice(d[0].length); st = true; }
    const t = l.match(/^\d\d:\d\d \(ET\) /); if (t) { l = l.slice(t[0].length); st = true; }
    const m = l.match(/^([A-Z]{2,3}@[A-Z]{2,3}) /); if (m) { matchup = m[1]; team = null; last = null; l = l.slice(m[0].length); st = true; }
    const tm = TEAMS.find((n) => l.startsWith(n + ' ')); if (tm) { team = tm; last = null; l = l.slice(tm.length + 1); st = true; }
    const p = l.match(re);
    // 'Udeh, Jr., Ernest': the suffix may come with a comma (12-13: such rows were dropped before)
    if (p && !p[1] && matchup && team) { const i = p[2].lastIndexOf(', '), ln = p[2].slice(0, i).replace(/, (Jr\.|Sr\.|II|III|IV)$/, ' $1'), first = p[2].slice(i + 2); last = { date, matchup, team, player: `${first} ${ln}`, status: p[3], reason: p[4].trim() }; rows.push(last); }
    else if (!st && last && !new RegExp(`, .* (${STATUS})\\b`).test(l)) last.reason = (last.reason + ' ' + l.trim()).trim();   // the reason's text on its own line(s)
    else last = null;
  }
  return rows;
}
// self-check on a known line pattern
{ const r = parse('01/15/2026 07:00 (ET) PHX@DET Phoenix Suns Booker, Devin Out Injury/Illness - Left Ankle; Sprain\nPippen Jr., Scotty Out\nInjury/Illness - x\nda Silva, Tristan Questionable Injury/Illness - x\nUdeh, Jr., Ernest Out G League - Two-Way');
  if (r.length !== 4 || r[3].player !== 'Ernest Udeh Jr.' || r[3].reason !== 'G League - Two-Way' || r[0].player !== 'Devin Booker' || r[1].player !== 'Scotty Pippen Jr.' || r[1].team !== 'Phoenix Suns' || r[2].player !== 'Tristan da Silva' || r[0].reason !== 'Injury/Illness - Left Ankle; Sprain' || r[1].reason !== 'Injury/Illness - x') throw new Error('parser self-check failed: ' + JSON.stringify(r)); }

module.exports = { parse, TEAMS };
