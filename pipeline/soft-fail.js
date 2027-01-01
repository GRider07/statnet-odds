// soft-fail.js — run one price reader; a failure turns the run red only when the PREVIOUS run's read of the same book
// failed too. One-off blips (a market page or a Chrome start that timed out, a dropped socket) were most of this repo's
// failure emails (11-10..12-07); a real break (a 403, a changed feed) still goes red on the next run, ~15-60 min later.
// No extra request is sent to the book: this only reads R2 and the GitHub API.
//
//   node pipeline/soft-fail.js <R2 key of the book's -latest file> -- node pipeline/<reader> --r2
//
// The previous read succeeded <=> the book's R2 -latest file was written after the previous run of this workflow began.
// Anything this script cannot look up fails the step, as before.
'use strict';
const { spawnSync } = require('child_process');

// first = this book's read worked on the previous run (its R2 file is newer than that run's start)
function verdict(code, latestAt, prevStart) {
  if (code === 0) return 'ok';
  if (!latestAt || !prevStart) return 'fail';
  return latestAt >= prevStart ? 'first' : 'fail';
}

async function latestWritten(key) {
  const { AwsClient } = require('aws4fetch');
  const { R2_ACCOUNT_ID: id, R2_ACCESS_KEY_ID: ak, R2_SECRET_ACCESS_KEY: sk } = process.env;
  const r = await new AwsClient({ accessKeyId: ak, secretAccessKey: sk, service: 's3', region: 'auto' })
    .fetch(`https://${id}.r2.cloudflarestorage.com/statnet-games/${key}`, { method: 'HEAD' });
  return r.ok ? Date.parse(r.headers.get('last-modified')) : null;
}

async function previousRunStart() {
  const { GITHUB_REPOSITORY: repo, GITHUB_RUN_ID: runId, GH_TOKEN: token } = process.env;
  const api = async (p) => { const r = await fetch(`https://api.github.com/repos/${repo}/${p}`, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json' } }); if (!r.ok) throw new Error(`GitHub API ${p}: HTTP ${r.status}`); return r.json(); };
  const me = await api(`actions/runs/${runId}`);
  const { workflow_runs: runs } = await api(`actions/workflows/${me.workflow_id}/runs?per_page=10`);
  // the same kind of run: wide-watch.yml reads the betting table's leagues only in the daytime and says so in its title
  const prev = runs.filter((r) => r.id !== me.id && r.display_title === me.display_title && Date.parse(r.created_at) < Date.parse(me.created_at) && r.run_started_at)[0];
  return prev ? Date.parse(prev.run_started_at) : null;
}

if (process.argv[2] === '--self-test') {
  const assert = require('assert');
  assert.strictEqual(verdict(0, null, null), 'ok');
  assert.strictEqual(verdict(1, 2000, 1000), 'first');   // written during the previous run: a one-off
  assert.strictEqual(verdict(1, 500, 1000), 'fail');     // nothing written since before the previous run: twice in a row
  assert.strictEqual(verdict(1, null, 1000), 'fail');    // no file / lookups failed: loud
  assert.strictEqual(verdict(1, 2000, null), 'fail');
  console.log('soft-fail self-test passed');
  process.exit(0);
}

(async () => {
  const key = process.argv[2], cmd = process.argv.slice(process.argv.indexOf('--') + 1);
  if (!key || process.argv.indexOf('--') < 0 || !cmd.length) throw new Error('usage: soft-fail.js <R2 key> -- <command...>');
  const code = spawnSync(cmd[0], cmd.slice(1), { stdio: 'inherit' }).status ?? 1;
  if (code === 0) return;
  let latestAt = null, prevStart = null;
  try { [latestAt, prevStart] = await Promise.all([latestWritten(key), previousRunStart()]); }
  catch (e) { console.log(`soft-fail: could not check the previous read (${e.message}): failing as before`); }
  if (verdict(code, latestAt, prevStart) === 'first') {
    console.log(`::warning::${cmd.slice(1).join(' ')} failed (exit ${code}), but the previous run read this book (${key} written ${new Date(latestAt).toISOString()}): not failing the run for one miss. A second miss in a row fails it.`);
    return;
  }
  console.log(`::error::${cmd.slice(1).join(' ')} failed (exit ${code}) ` + (latestAt && prevStart
    ? `and the previous run's read of this book failed too (${key} last written ${new Date(latestAt).toISOString()})`
    : `and the previous read could not be checked (${key} ${latestAt ? 'found' : 'not found'}, previous run ${prevStart ? 'found' : 'not found'})`));
  process.exit(code);
})().catch((e) => { console.error('FAILED: ' + e.message); process.exit(1); });
