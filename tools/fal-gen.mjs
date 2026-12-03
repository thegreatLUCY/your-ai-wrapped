#!/usr/bin/env node
// Maintainer-only: generate bundled assets (music, SFX, art) on fal.
// The key is read from the macOS Keychain at run time; it is never printed or written to disk.
//   node tools/fal-gen.mjs tools/jobs/<file>.json
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

const KEY = (() => {
  if (process.env.FAL_KEY) return process.env.FAL_KEY;
  try { return execFileSync('security', ['find-generic-password', '-s', 'fal-your-ai-wrapped', '-w'], { encoding: 'utf8' }).trim(); }
  catch { console.error('No fal key: add it with  security add-generic-password -a "$USER" -s fal-your-ai-wrapped -w'); process.exit(1); }
})();

const jobsFile = resolve(process.argv[2] || '');
const { outDir, jobs } = JSON.parse(readFileSync(jobsFile, 'utf8'));
const root = resolve(dirname(jobsFile), '..', '..');
const H = { Authorization: `Key ${KEY}`, 'Content-Type': 'application/json' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function run(job) {
  const dest = join(root, outDir, job.name);
  if (existsSync(dest)) return console.log(`skip  ${job.name} (exists)`);
  const sub = await fetch(`https://queue.fal.run/${job.model}`, { method: 'POST', headers: H, body: JSON.stringify(job.input) });
  if (!sub.ok) throw new Error(`${job.name}: submit ${sub.status} ${(await sub.text()).slice(0, 300)}`);
  const { status_url, response_url } = await sub.json();
  for (let i = 0; i < 180; i++) {
    await sleep(2000);
    const s = await (await fetch(status_url, { headers: H })).json();
    if (s.status === 'COMPLETED') break;
    if (s.status === 'FAILED' || s.error) throw new Error(`${job.name}: ${JSON.stringify(s).slice(0, 300)}`);
  }
  const res = await (await fetch(response_url, { headers: H })).json();
  const file = res.audio || res.audio_file || (res.images && res.images[0]) || res.image || res.video;
  const url = file?.url || (typeof file === 'string' ? file : null);
  if (!url) throw new Error(`${job.name}: no output url in ${JSON.stringify(res).slice(0, 300)}`);
  const bin = Buffer.from(await (await fetch(url)).arrayBuffer());
  mkdirSync(dirname(dest), { recursive: true });
  writeFileSync(dest, bin);
  console.log(`done  ${job.name}  ${(bin.length / 1024).toFixed(0)} KB`);
}

const limit = 4; let i = 0; const errors = [];
await Promise.all(Array.from({ length: limit }, async () => {
  while (i < jobs.length) { const job = jobs[i++]; try { await run(job); } catch (e) { errors.push(e.message); console.error('FAIL ', e.message); } }
}));
if (errors.length) process.exitCode = 1;
