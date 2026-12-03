#!/usr/bin/env node
// your-ai-wrapped: read local AI-agent logs and write one aggregated stats.json.
import { spawn } from 'node:child_process';
import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import { homedir, platform } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { aggregate } from './aggregate.mjs';

process.removeAllListeners('warning');
process.on('warning', (w) => { if (!(w.name === 'ExperimentalWarning' && /sqlite/i.test(w.message))) process.stderr.write(`${w.name}: ${w.message}\n`); });
import { encodePayload } from './payload.mjs';
import { startServer } from './serve.mjs';
import { renderMp4 } from './render.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const PACKAGE_ROOT = path.resolve(here, '..');
// Show the command the user actually ran: npx from the npm package, node from a clone.
const BIN = /node_modules|[\\/]_npx[\\/]/.test(PACKAGE_ROOT) ? 'npx your-ai-wrapped' : 'node collector/cli.mjs';
const ADAPTER_IDS = ['claude-code', 'codex', 'opencode'];
const KNOWN_NAMES = { 'claude-code': 'Claude Code', codex: 'Codex', opencode: 'OpenCode' };
const VALUE_FLAGS = new Set([
  'agents', 'exclude', 'since', 'allow', 'out',
  'data', 'story', 'tone', 'look', 'music', 'fps', 'persona', 'render', 'song',
]);

const USAGE = `your-ai-wrapped: build a stats.json recap from local AI-agent logs

Usage:
  ${BIN} detect
      List supported agents and whether their logs were found (JSON on stdout).
  ${BIN} collect [options]
      Read the logs and write the aggregated stats.json. This is the default command.
  ${BIN} open [options]
      Serve the recap on 127.0.0.1, open it in your browser, and keep serving until Ctrl+C.
  ${BIN} render [options]
      Render the recap to an MP4 (1080x1920, H.264 + AAC) with a headless Chromium-based browser.
  ${BIN} check --story story.json [--data stats.json]
      Check captions and theme-song lyrics before opening. Prints each problem; exit 1 if any.
  ${BIN} demo [--persona night-owl] [--render FILE.mp4]
      Open, or render, a built-in demo recap. Personas: night-owl, early-bird, speedrunner, shipper.

Options for collect:
  --agents a,b        Only these agents (claude-code, codex, opencode). Default: all found.
  --exclude p1,p2     Skip sessions in these project folder names (case-insensitive).
  --since YYYY-MM-DD  Ignore activity before this local date.
  --allow w1,w2       Approve words from review.words so they are counted.
  --out FILE          Output path. Default: ./stats.json
  -h, --help          Show this help.

Options for open and render:
  --data FILE         Stats JSON from collect. Default: ./stats.json
  --story FILE        Optional story JSON: { tone, look, music, personality, captions, songMood, lyrics, remix }.
  --tone NAME         Sets story.tone.
  --look NAME         Sets story.look.
  --music NAME        Sets story.music.
  --out FILE          render only: output MP4. Default: ./my-ai-wrapped.mp4
  --fps N             render only: frames per second, 1-60. Default: 30
  --song vocals       render only: add a sung theme song (sends only the lyrics to the capped song
                      proxy; ~2 min). Saved next to the MP4 and reused on re-renders. Default: none

Options for demo:
  --persona NAME      Built-in persona: night-owl, early-bird, speedrunner or shipper. Default: night-owl
  --render FILE       Render the persona to an MP4 instead of opening it.

render needs Google Chrome, Chromium, Edge or Brave. Set CHROME_PATH to use another binary.

Nothing is uploaded. Raw prompt text is never written out.
`;

function parseArgs(argv) {
  const args = { command: null, flags: {}, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') {
      args.help = true;
      continue;
    }
    if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      const key = eq > 0 ? a.slice(2, eq) : a.slice(2);
      if (!VALUE_FLAGS.has(key)) throw new Error(`Unknown option --${key}`);
      let value = eq > 0 ? a.slice(eq + 1) : undefined;
      if (value === undefined) {
        value = argv[++i];
        if (value === undefined || value.startsWith('--')) throw new Error(`--${key} needs a value`);
      }
      args.flags[key] = value;
      continue;
    }
    // `demo night-owl` is a natural way to write it: take the word as the persona
    if (args.command === 'demo' && !args.flags.persona) { args.flags.persona = a; continue; }
    if (args.command) throw new Error(`Unexpected argument "${a}"`);
    args.command = a;
  }
  return args;
}

const splitList = (s) =>
  String(s ?? '')
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);

function parseSince(s) {
  if (s === undefined) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) throw new Error('--since must be YYYY-MM-DD');
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (Number.isNaN(d.getTime())) throw new Error('--since is not a valid date');
  return d;
}

const errorMessage = (err) => String(err?.message ?? err).split(homedir()).join('~');

// Loads an adapter module, or returns null if the file is missing or throws on import.
async function loadAdapter(id) {
  const file = path.join(here, 'adapters', `${id}.mjs`);
  try {
    await access(file);
  } catch {
    return null;
  }
  try {
    const mod = await import(pathToFileURL(file).href);
    if (typeof mod.detect !== 'function' || typeof mod.collect !== 'function') return null;
    return mod;
  } catch {
    return null;
  }
}

async function detectAll() {
  const out = [];
  for (const id of ADAPTER_IDS) {
    const mod = await loadAdapter(id);
    if (!mod) {
      out.push({ id, name: KNOWN_NAMES[id], found: false, sessions: 0, where: null });
      continue;
    }
    try {
      const r = (await mod.detect()) ?? {};
      out.push({
        id,
        name: mod.name ?? KNOWN_NAMES[id] ?? id,
        found: Boolean(r.found),
        sessions: Number(r.sessions) || 0,
        where: r.where ?? null,
      });
    } catch {
      out.push({ id, name: mod.name ?? KNOWN_NAMES[id], found: false, sessions: 0, where: null });
    }
  }
  return out;
}

async function runDetect() {
  process.stdout.write(`${JSON.stringify(await detectAll(), null, 2)}\n`);
  return 0;
}

async function runCollect(flags) {
  const since = parseSince(flags.since);
  const exclude = new Set(splitList(flags.exclude).map((s) => s.toLowerCase()));
  const allow = splitList(flags.allow).map((s) => s.toLowerCase());
  const outPath = path.resolve(flags.out ?? 'stats.json');
  const requested = flags.agents ? splitList(flags.agents) : null;
  const ids = requested ?? ADAPTER_IDS;

  const sessions = [];
  const events = [];
  const notes = [];
  const scanned = [];

  for (const id of ids) {
    const mod = await loadAdapter(id);
    if (!mod) {
      notes.push(`${id}: adapter not available, skipped`);
      continue;
    }
    if (!requested) {
      let found = false;
      try {
        found = Boolean((await mod.detect())?.found);
      } catch {
        found = false;
      }
      if (!found) continue;
    }
    try {
      const r = (await mod.collect({ since, exclude })) ?? {};
      sessions.push(...(r.sessions ?? []));
      events.push(...(r.events ?? []));
      for (const n of r.notes ?? []) notes.push(`${id}: ${String(n).split(homedir()).join('~')}`);
      scanned.push(id);
    } catch (err) {
      notes.push(`${id}: collect failed (${errorMessage(err)})`);
    }
  }

  const stats = aggregate({
    sessions,
    events,
    notes,
    agentsScanned: scanned,
    excludedCount: exclude.size,
    allow,
  });

  await mkdir(path.dirname(outPath), { recursive: true });
  await writeFile(outPath, `${JSON.stringify(stats, null, 2)}\n`, 'utf8');
  printSummary(stats, outPath);
  return 0;
}

function printSummary(stats, outPath) {
  const err = (s) => process.stderr.write(`${s}\n`);
  const found = stats.agents.filter((a) => a.sessions || a.prompts);
  err('your-ai-wrapped: collected');
  err(
    `  agents:   ${
      found.length
        ? found.map((a) => `${a.name} (${a.sessions} sessions, ${a.prompts} prompts)`).join(', ')
        : 'none found'
    }`,
  );
  err(`  sessions: ${stats.totals.sessions} (${stats.meta.sessionsSkippedAutomated} automated skipped)`);
  err(`  prompts:  ${stats.totals.prompts}`);
  err(`  range:    ${stats.range.start} to ${stats.range.end} (${stats.range.days} days)`);
  if (stats.review.words.length) {
    err(`  review:   ${stats.review.words.join(', ')} (names? rerun with --allow to count them)`);
  }
  if (stats.meta.notes.length) err(`  notes:    ${stats.meta.notes.length} (see meta.notes in the output)`);
  err(`  wrote:    ${outPath}`);
  return undefined;
}

async function readJson(file, label) {
  let text;
  try {
    text = await readFile(file, 'utf8');
  } catch (err) {
    if (err?.code === 'ENOENT') {
      throw new Error(`${label} not found: ${file}. Run "your-ai-wrapped collect" first, or pass --data.`);
    }
    throw err;
  }
  try {
    return JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch (err) {
    // point at the line, since these files are often edited by hand (a trailing comma, a missing quote)
    const pos = Number(/position (\d+)/.exec(err.message)?.[1]);
    const line = Number(/line (\d+)/.exec(err.message)?.[1]) || (Number.isFinite(pos) ? text.slice(0, pos).split('\n').length : null);
    const hint = line ? ` (near line ${line}: ${JSON.stringify(text.split('\n')[line - 1]?.trim().slice(0, 80))})` : '';
    throw new Error(`${label} is not valid JSON: ${file}${hint}. Common causes: a trailing comma, a missing comma or quote, or curly quotes.`);
  }
}

// Builds { stats, story? } from --data / --story and the --tone / --look / --music flags.
async function buildPayload(flags, stats) {
  const story = flags.story ? await readJson(path.resolve(flags.story), 'story file') : { ...(flags._story || {}) };
  for (const key of ['tone', 'look', 'music']) if (flags[key] !== undefined) story[key] = flags[key];
  const payload = { stats };
  if (Object.keys(story).length) payload.story = story;
  return payload;
}

async function loadPayload(flags) {
  const stats = await readJson(path.resolve(flags.data ?? 'stats.json'), 'stats file');
  return buildPayload(flags, stats);
}

function openInBrowser(url) {
  const os = platform();
  let child;
  try {
    if (os === 'darwin') child = spawn('open', [url], { stdio: 'ignore', detached: true });
    else if (os === 'win32') {
      child = spawn('cmd.exe', ['/d', '/s', '/c', `start "" "${url}"`], {
        stdio: 'ignore',
        detached: true,
        windowsVerbatimArguments: true,
      });
    } else child = spawn('xdg-open', [url], { stdio: 'ignore', detached: true });
    child.on('error', () => {});
    child.unref();
  } catch {
    /* the URL is printed below, so the user can open it by hand */
  }
}

async function serveAndOpen(payload) {
  const server = await startServer(PACKAGE_ROOT);
  const url = `${server.url}/player/index.html#d=${encodePayload(payload)}`;
  process.stdout.write(`${url}\n`);
  process.stderr.write(`your-ai-wrapped: serving on ${server.url} (press Ctrl+C to stop)\n`);
  openInBrowser(url);
  await new Promise((resolve) => {
    process.once('SIGINT', () => resolve());
  });
  await server.close();
  return 0;
}

async function runOpen(flags) {
  return serveAndOpen(await loadPayload(flags));
}

function parseFps(s) {
  if (s === undefined) return 30;
  const n = Number(s);
  if (!Number.isInteger(n) || n < 1 || n > 60) throw new Error('--fps must be a whole number from 1 to 60');
  return n;
}

// --song vocals: the theme song is saved next to the MP4 (NAME.song.mp3 + NAME.song.json) and reused
// on later renders while the stats, lyrics and mood are unchanged, so fixing a caption costs nothing.
async function songCache(out, payload, dirs = []) {
  const base = out.replace(/\.mp4$/i, '');
  const { createHash } = await import('node:crypto');
  const { cleanOpts } = await import('../player/js/story.js');
  const st = cleanOpts(payload.story); // same view of the story as the player, so "Night Drive" == "night-drive"
  // Written lyrics fully decide the song (with the mood), so caption or stats fixes reuse it. Template
  // lyrics are built from the stats, so then the stats are part of the key too.
  const mood = st.songMood ?? `look:${st.look ?? ''}:${st.remix ?? 0}`; // no mood set: the look picks it
  const basis = st.lyrics ? [st.lyrics, mood] : [payload.stats, mood];
  const key = createHash('sha256').update(JSON.stringify(basis)).digest('hex').slice(0, 16);
  const mp3 = `${base}.song.mp3`, meta = `${base}.song.json`;
  return {
    async load() {
      // this output's own saved song first, then any saved song in the folder with the same lyrics
      // (so rendering a change to a new file name, e.g. my-ai-wrapped-v2.mp4, still reuses it)
      const { readdir } = await import('node:fs/promises');
      // (also next to story.json and in the current folder, for a video written somewhere else, e.g. the Desktop)
      let others = [];
      for (const dir of new Set([path.dirname(meta), ...dirs])) {
        try { others.push(...(await readdir(dir)).filter((f) => f.endsWith('.song.json')).map((f) => path.join(dir, f))); } catch {}
      }
      for (const m0 of [meta, ...others.filter((f) => f !== meta)]) {
        try {
          const m = JSON.parse(await readFile(m0, 'utf8'));
          if (m.key !== key) continue;
          const file = m0.replace(/\.song\.json$/, '.song.mp3');
          const bytes = await readFile(file);
          if (bytes.length < 10000) continue; // a broken or empty file: don't reuse it
          this.used = file;
          return { bytes, align: m.align ?? null, words: m.words ?? null };
        } catch {}
      }
      return null;
    },
    async save(song) {
      this.used = mp3;
      await writeFile(mp3, song.bytes);
      await writeFile(meta, JSON.stringify({ key, align: song.align ?? null, words: song.words ?? null, made: new Date().toISOString() }) + '\n');
    },
    mp3,
  };
}

async function runRender(flags) {
  const payload = await loadPayload(flags);
  const out = path.resolve(flags.out ?? 'my-ai-wrapped.mp4');
  const fps = parseFps(flags.fps);
  const mode = flags.song ?? 'none';
  if (!['vocals', 'none'].includes(mode)) throw new Error('--song must be "vocals" or "none"');
  let song = null, cache = null;
  if (mode === 'vocals') {
    cache = await songCache(out, payload, [process.cwd(), flags.story ? path.dirname(path.resolve(flags.story)) : null].filter(Boolean));
    song = (await cache.load()) ?? { make: true };
  }
  let r;
  try {
    r = await renderMp4({ payload, out, fps, song, onSong: cache ? (s) => cache.save(s) : null });
  } catch (e) {
    if (song?.bytes) throw new Error(`the saved theme song (${path.basename(cache.used)}) could not be used: ${errorMessage(e)}. Move or delete that .song.mp3 and its .song.json to make a new song, or render without --song for the instrumental.`);
    throw e;
  }
  process.stderr.write(
    `your-ai-wrapped: wrote ${out} (${(r.bytes / 1e6).toFixed(1)} MB) in ${r.seconds.toFixed(0)} s using ${r.browser}` +
      (mode === 'vocals' ? `, with ${r.song ? 'a new' : 'your saved'} theme song (${path.basename(cache.used || cache.mp3)})` : '') + '\n',
  );
  return 0;
}

async function runDemo(flags) {
  const persona = flags.persona ?? 'night-owl';
  if (!/^[a-z0-9-]+$/.test(persona)) throw new Error('--persona must use only lowercase letters, digits and dashes');
  const stats = await readJson(path.join(PACKAGE_ROOT, 'player', 'demo', `${persona}.json`), `demo persona "${persona}"`);
  if (!flags.story && stats._story) flags = { ...flags, story: null, _story: stats._story };
  const payload = await buildPayload(flags, stats);
  if (flags.render) {
    const out = path.resolve(flags.render);
    const r = await renderMp4({ payload, out, fps: parseFps(flags.fps) });
    process.stderr.write(
      `your-ai-wrapped: wrote ${out} (${(r.bytes / 1e6).toFixed(1)} MB) in ${r.seconds.toFixed(0)} s using ${r.browser}\n`,
    );
    return 0;
  }
  return serveAndOpen(payload);
}

const SLIDE_IDS = ['intro', 'range', 'prompts', 'hours', 'agents', 'project', 'clock', 'busiest', 'marathon', 'tools', 'files', 'tokens', 'subagents', 'words', 'typos', 'pushback', 'teaser'];
const MOODS = ['warm-house', 'glossy-pop', 'night-drive', 'cheeky-funk', 'lofi-rap'];

// Validates story.json so every agent gets the same quality bar, whoever wrote the captions.
const TONES = ['roast', 'wholesome', 'flex'];
const LOOK_IDS = ['paper', 'midnight', 'riso'];
const MUSIC_IDS = ['warm-house', 'glossy-pop', 'night-drive', 'cheeky-funk', 'melodic-house'];
const PERSONALITY_IDS = ['night-owl', 'early-bird', 'polite', 'drill-sergeant', 'delegator', 'token-whale', 'marathoner', 'speedrunner', 'novelist', 'weekend-warrior', 'polyglot', 'shipper'];

// Every number in stats.json (and its usual roundings) so captions can be checked against them.
function statNumbers(stats) {
  const out = [];
  const walk = (v) => { if (typeof v === 'number' && Number.isFinite(v)) out.push(v); else if (v && typeof v === 'object') for (const x of Object.values(v)) walk(x); };
  walk({ ...stats, _story: undefined, meta: undefined });
  // durations shown as "9h 13m" / "about 145 hours"
  for (const m of [stats.longestSession?.minutes, (stats.totals?.activeHours ?? 0) * 60]) {
    if (Number.isFinite(m) && m > 0) out.push(Math.floor(m / 60), Math.round(m / 60), Math.round(m % 60));
  }
  return out;
}
// "12,480" -> 12480, "23.1B" -> 2.31e10, "41%" -> 41, "$4,183" -> 4183
function captionNumbers(text) {
  const out = [];
  text = text.replace(/(\d+)\s*h\s*(\d+)\s*m\b/gi, '$1 $2'); // "6h 45m" is a duration, not 45 million
  for (const m of text.matchAll(/\$?(\d[\d,]*(?:\.\d+)?)\s*([kKmMbB](?![a-z]))?/g)) {
    let n = Number(m[1].replace(/,/g, '')); const u = (m[2] || '').toLowerCase();
    n *= u === 'k' ? 1e3 : u === 'm' ? 1e6 : u === 'b' ? 1e9 : 1;
    out.push({ raw: m[0].trim(), n });
  }
  return out;
}

// Validates story.json so every agent gets the same quality bar, whoever wrote the captions.
async function runCheck(flags) {
  if (!flags.story) throw new Error('check needs --story story.json');
  const story = await readJson(path.resolve(flags.story), 'story file');
  const { checkLyrics, templateLyrics } = await import('../player/js/lyrics.js');
  const problems = [], notes = [];
  const { normId } = await import('../player/js/story.js');
  if (!story || typeof story !== 'object' || Array.isArray(story)) throw new Error('story file must be a JSON object like {"tone": "roast", "captions": {...}}');
  const KNOWN = ['tone', 'captions', 'look', 'music', 'personality', 'songMood', 'lyrics', 'hide', 'remix', 'theme', 'themeAlign'];
  for (const k of Object.keys(story)) if (!KNOWN.includes(k)) problems.push(`unknown key "${k}" is ignored (known keys: ${KNOWN.join(', ')})`);
  const oneOf = (key, ids) => { if (story[key] != null && !ids.includes(normId(story[key]))) problems.push(`${key}: "${story[key]}" is not one of: ${ids.join(', ')} (it would be ignored)`); };
  if (story.hide != null) {
    const list = typeof story.hide === 'string' ? story.hide.split(',') : story.hide;
    if (!Array.isArray(list)) problems.push('hide: must be a list of slide ids, e.g. ["typos", "pushback"]');
    else for (const raw of list) {
      const id = normId(raw);
      if (['intro', 'prompts', 'teaser', 'personality', 'summary'].includes(id)) problems.push(`hide: "${raw}" can't be hidden (it carries the story and the song timing)`);
      else if (!SLIDE_IDS.includes(id)) problems.push(`hide: unknown slide id "${raw}" (use: ${SLIDE_IDS.filter((x) => !['intro', 'prompts', 'teaser'].includes(x)).join(', ')})`);
    }
  }
  if (story.remix != null && !Number.isFinite(Number(story.remix))) problems.push('remix: must be a number (0, 1, 2...)');
  oneOf('tone', TONES); oneOf('look', LOOK_IDS); oneOf('music', MUSIC_IDS); oneOf('personality', PERSONALITY_IDS); oneOf('songMood', MOODS);
  if (story.captions != null && (typeof story.captions !== 'object' || Array.isArray(story.captions))) problems.push('captions: must be an object like {"hours": "..."}');
  for (const [k, v] of Object.entries(story.captions && typeof story.captions === 'object' && !Array.isArray(story.captions) ? story.captions : {})) {
    if (!SLIDE_IDS.includes(normId(k))) problems.push(`captions.${k}: unknown slide id (use: ${SLIDE_IDS.join(', ')})`);
    if (v != null && typeof v !== 'string' && typeof v !== 'number') { problems.push(`captions.${k}: must be text`); continue; }
    const text = String(v ?? '').replace(/\*/g, '');
    if (!text.trim()) notes.push(`captions.${k}: empty, so the built-in caption is used`);
    if (text.length > 100) problems.push(`captions.${k}: ${text.length} chars (keep it under ~90)`);
    if (/\n/.test(text)) problems.push(`captions.${k}: one line only (no line breaks)`);
    if (/https?:|www\.|[\\/]\w+\/|@\w/.test(text)) problems.push(`captions.${k}: no links, paths or handles`);
    if ((String(v).match(/\*/g) || []).length % 2) problems.push(`captions.${k}: unmatched *highlight*`);
  }
  if (story.lyrics != null && typeof story.lyrics !== 'string') problems.push('lyrics: must be text');
  else if (story.lyrics) for (const p of checkLyrics(story.lyrics).problems) problems.push(`lyrics: ${p}`);

  let stats = null;
  const dataPath = path.resolve(flags.data ?? 'stats.json');
  try { stats = await readJson(dataPath, 'stats file'); }
  catch (e) { (flags.data ? problems : notes).push(`could not read ${dataPath}: numbers were not checked (pass --data stats.json)`); }
  if (stats) {
    // Numbers in captions must come from stats.json (or simple maths on it). Unmatched ones are
    // flagged for a second look rather than rejected, since per-day and "x times" maths is allowed.
    const known = statNumbers(stats);
    const near = (n) => known.some((k) => k !== 0 && Math.abs(n - k) / Math.abs(k) < 0.015) || known.some((k) => Math.abs(k) < 1 && Math.abs(n - k * 100) < 1);
    for (const [k, v] of Object.entries(story.captions || {})) {
      for (const { raw, n } of captionNumbers(String(v))) if (n > 12 && !near(n)) notes.push(`captions.${k}: "${raw}" is not a number in stats.json. If it is maths on a stat (per day, x workdays), fine; if not, fix it`);
    }
    const { buildStory } = await import('../player/js/story.js');
    const { timeline } = await import('../player/js/timing.js');
    try {
      const built = buildStory(stats, story);
      const tl = timeline(built);
      process.stdout.write(`video: ${tl.slides.length} slides, about ${tl.total.toFixed(0)} s, ${built.look} look, personality ${built.personality.id}.\n`);
      if (story.lyrics || story.songMood) {
        const { sungTarget, parseSections } = await import('../player/js/align.js');
        built.songMood = story.songMood || { paper: 'warm-house', midnight: 'night-drive', riso: 'cheeky-funk' }[built.look];
        const own = story.lyrics && checkLyrics(story.lyrics).ok;
        const shape = parseSections(own ? story.lyrics : templateLyrics(built)).map((x) => `${x.tag} ${x.lines.length}`).join(', ');
        const base = timeline(built);
        process.stdout.write(`theme song (with render --song vocals, or the player's button): ${own ? 'your lyrics' : story.lyrics ? 'template, yours were rejected' : 'template lyrics'} (${shape}); the video wants about ${sungTarget(base.starts, base.slides).toFixed(0)} s of singing and re-times itself to the song.\n`);
      }
    } catch (e) { problems.push(`story could not be built from these stats: ${errorMessage(e)}`); }
  }
  for (const n of notes) process.stdout.write(`note: ${n}\n`);
  if (problems.length) { process.stdout.write(`${problems.length} problem(s):\n- ${problems.join('\n- ')}\n`); return 1; }
  process.stdout.write(`story.json looks good${notes.length ? ' (see notes above)' : ''}.\n`);
  return 0;
}

function printNextSteps() {
  process.stderr.write(
    '\nnext steps:\n  your-ai-wrapped open     play your recap in the browser\n  your-ai-wrapped render   export it as an MP4\n',
  );
}

async function main(argv) {
  let args;
  try {
    args = parseArgs(argv);
  } catch (e) {
    process.stderr.write(`${e.message}\n\n${USAGE}`);
    return 2;
  }
  if (args.help) {
    process.stdout.write(USAGE);
    return 0;
  }
  const cmd = args.command ?? 'collect';
  try {
    if (cmd === 'detect') return await runDetect();
    if (cmd === 'collect') {
      const code = await runCollect(args.flags);
      if (!args.command) printNextSteps();
      return code;
    }
    if (cmd === 'open') return await runOpen(args.flags);
    if (cmd === 'render') return await runRender(args.flags);
    if (cmd === 'demo') { if (args.flags.out && !args.flags.render) args.flags.render = args.flags.out; return await runDemo(args.flags); }
    if (cmd === 'check') return await runCheck(args.flags);
  } catch (e) {
    process.stderr.write(`error: ${errorMessage(e)}\n`);
    return 1;
  }
  process.stderr.write(`Unknown command "${cmd}"\n\n${USAGE}`);
  return 2;
}

process.exitCode = await main(process.argv.slice(2));
