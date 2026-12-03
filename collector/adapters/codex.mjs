// Codex CLI adapter.
// Reads ~/.codex/sessions and ~/.codex/archived_sessions (or $CODEX_HOME) rollout JSONL files.
// Some rollouts are zstd-compressed (.jsonl.zst); those need zlib.createZstdDecompress (Node >= 22.15 / 23.8).
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import zlib from 'node:zlib';
import readline from 'node:readline';
import { projectName } from '../projects.mjs';

export const id = 'codex';
export const name = 'Codex CLI';

const ROLLOUT_RE = /^rollout-.*\.jsonl(\.zst)?$/;
// Substrings of the only record kinds we read; checked before JSON.parse to keep huge rollouts fast.
const NEEDED_RE = /"(UserMessage|token_count|turn_aborted|user_message|session_meta|turn_context|function_call|custom_tool_call|local_shell_call|web_search_call|image_generation_call)"/;
const PROMPT_SKIP_RE = /^(<|Caveat:|This session is being continued|# AGENTS\.md|AGENTS\.md instructions)/;

function codexHomeInfo() {
  const env = process.env.CODEX_HOME;
  if (env && env.trim()) return { dir: env, label: '$CODEX_HOME' };
  return { dir: path.join(os.homedir(), '.codex'), label: '~/.codex' };
}

function sessionRoots() {
  const { dir, label } = codexHomeInfo();
  return ['sessions', 'archived_sessions'].map((sub) => ({
    dir: path.join(dir, sub),
    label: `${label}/${sub}`,
  }));
}

function walkRollouts(dir, out = []) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walkRollouts(p, out);
    else if (e.isFile() && ROLLOUT_RE.test(e.name)) out.push(p);
  }
  return out;
}

function listRollouts() {
  const files = [];
  for (const r of sessionRoots()) walkRollouts(r.dir, files);
  return files;
}

function basenameOf(p) {
  if (typeof p !== 'string') return '';
  const parts = p.split(/[\\/]+/).filter(Boolean);
  return parts.length ? parts[parts.length - 1] : '';
}

function tsOf(s) {
  const t = typeof s === 'string' ? Date.parse(s) : NaN;
  return Number.isFinite(t) ? t : null;
}

function openLines(file) {
  let stream = fs.createReadStream(file);
  if (file.endsWith('.zst')) {
    if (typeof zlib.createZstdDecompress !== 'function') return null; // Node too old for zstd
    stream = stream.pipe(zlib.createZstdDecompress());
  }
  return stream;
}

// Extract the text the human typed from a UserMessage item / content array.
function textFromContent(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .filter((c) => c && (c.type === 'text' || c.type === 'input_text') && typeof c.text === 'string')
    .map((c) => c.text)
    .join('\n');
}

function countImagesIn(content, extra) {
  let n = 0;
  if (Array.isArray(content)) {
    for (const c of content) if (c && (c.type === 'image' || c.type === 'local_image' || c.type === 'input_image')) n++;
  }
  if (Array.isArray(extra)) n += extra.length;
  return n;
}

// Parse apply_patch text: returns { files: [basename...], added, removed }.
function parsePatch(text) {
  const files = [];
  let added = 0;
  let removed = 0;
  if (typeof text !== 'string' || !text.includes('*** Begin Patch')) return null;
  for (const line of text.split('\n')) {
    const m = /^\*\*\* (Update|Add) File: (.+)$/.exec(line);
    if (m) {
      const b = basenameOf(m[2].trim());
      if (b) files.push(b);
      continue;
    }
    if (line.startsWith('*** ')) continue;
    if (line.startsWith('+')) added++;
    else if (line.startsWith('-')) removed++;
  }
  return { files, added, removed };
}

function patchTextOf(payload) {
  if (payload.type === 'custom_tool_call') return typeof payload.input === 'string' ? payload.input : null;
  // function_call: arguments is a JSON string; the patch may sit under input/command/cmd
  if (typeof payload.arguments !== 'string') return null;
  if (!payload.arguments.includes('*** Begin Patch')) return null;
  try {
    const a = JSON.parse(payload.arguments);
    for (const k of ['input', 'command', 'cmd', 'patch']) {
      if (typeof a[k] === 'string') return a[k];
      if (Array.isArray(a[k])) return a[k].join(' ');
    }
  } catch {
    /* fall through: raw string */
  }
  return payload.arguments;
}

function isAutomatedMeta(meta) {
  if (!meta) return false;
  if (meta.originator === 'codex_exec') return true;
  if (meta.source === 'exec') return true;
  if (meta.source && typeof meta.source === 'object') return true; // e.g. { subagent: ... }
  if (meta.source === 'subagent') return true;
  if (meta.thread_source === 'subagent' || meta.thread_source === 'guardian_review') return true;
  if (meta.parent_thread_id) return true;
  return false;
}

// Process one rollout file into a per-file record. Never throws.
async function readRollout(file, notes) {
  const rec = {
    meta: null,
    cwd: null,
    prompts: [], // { key, ts, text }
    images: [], // { key, ts }
    tools: [], // { key, ts, tool }
    edits: [], // { key, ts, file }
    patch: { added: 0, removed: 0, seen: false },
    interrupts: [], // { key, ts }
    usage: null, // { ts, total, model }
    models: [],
    bad: 0,
  };
  const stream = openLines(file);
  if (!stream) {
    notes.push(`skipped zstd rollout (Node lacks zlib zstd support): ${path.basename(file)}`);
    return null;
  }
  const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });
  let itemPrompts = 0;
  const legacyPrompts = [];
  let model = null;
  try {
    for await (const line of rl) {
      // Fast pre-filter: skip lines that cannot carry anything we use (reasoning blobs, messages, outputs).
      if (!NEEDED_RE.test(line)) continue;
      let o;
      try {
        o = JSON.parse(line);
      } catch {
        rec.bad++;
        continue;
      }
      if (!o || typeof o !== 'object') { rec.bad++; continue; }
      const p = o.payload && typeof o.payload === 'object' ? o.payload : {};
      const ts = tsOf(o.timestamp) ?? tsOf(p.timestamp);
      switch (o.type) {
        case 'session_meta': {
          if (!rec.meta) rec.meta = p;
          if (typeof p.cwd === 'string') rec.cwd = rec.cwd || p.cwd;
          break;
        }
        case 'turn_context': {
          if (typeof p.cwd === 'string') rec.cwd = rec.cwd || p.cwd;
          if (typeof p.model === 'string') {
            model = p.model;
            rec.models.push(p.model);
          }
          break;
        }
        case 'event_msg': {
          if (ts === null) break;
          if (p.type === 'item_completed' && p.item && p.item.type === 'UserMessage') {
            const key = p.item.id || `${ts}:${itemPrompts}`;
            itemPrompts++;
            const text = textFromContent(p.item.content).trim();
            const nImg = countImagesIn(p.item.content, [...(p.item.images || []), ...(p.item.local_images || [])]);
            for (let i = 0; i < nImg; i++) rec.images.push({ key: `${key}#img${i}`, ts });
            if (text && !PROMPT_SKIP_RE.test(text.trimStart())) rec.prompts.push({ key, ts, text });
          } else if (p.type === 'user_message' && typeof p.message === 'string') {
            legacyPrompts.push({ key: `${ts}:${legacyPrompts.length}`, ts, text: p.message.trim() });
          } else if (p.type === 'token_count') {
            if (p.info && p.info.total_token_usage) {
              rec.usage = { ts, total: p.info.total_token_usage, model };
            }
          } else if (p.type === 'turn_aborted') {
            if (p.reason === 'interrupted') {
              rec.interrupts.push({ key: `${p.turn_id || ts}:interrupt`, ts });
            }
          }
          break;
        }
        case 'response_item': {
          if (ts === null) break;
          const t = p.type;
          if (t === 'function_call' || t === 'custom_tool_call' || t === 'local_shell_call' || t === 'web_search_call' || t === 'image_generation_call') {
            const tool = p.name || (t === 'local_shell_call' ? 'shell' : t === 'web_search_call' ? 'web_search' : t);
            const key = p.call_id || p.id || `${ts}:${rec.tools.length}`;
            rec.tools.push({ key, ts, tool: String(tool) });
            if (tool === 'apply_patch' || (t === 'function_call' && typeof p.arguments === 'string' && p.arguments.includes('*** Begin Patch'))) {
              const parsed = parsePatch(patchTextOf(p));
              if (parsed) {
                rec.patch.seen = true;
                rec.patch.added += parsed.added;
                rec.patch.removed += parsed.removed;
                parsed.files.forEach((f, i) => rec.edits.push({ key: `${key}#${i}:${f}`, ts, file: f }));
              }
            }
          }
          break;
        }
        default:
          break;
      }
    }
  } catch (err) {
    notes.push(`read error in ${path.basename(file)}: ${err && err.code ? err.code : 'stream error'}`);
  } finally {
    rl.close();
  }
  if (!itemPrompts && legacyPrompts.length) rec.prompts.push(...legacyPrompts.filter((x) => x.text && !PROMPT_SKIP_RE.test(x.text)));
  if (model) rec.lastModel = model;
  return rec;
}

function toMs(v) {
  return typeof v === 'number' ? v : null;
}

export async function detect() {
  try {
    const roots = sessionRoots();
    const found = roots.some((r) => fs.existsSync(r.dir));
    const sessions = listRollouts().length;
    return { found, sessions, where: roots[0].label.replace('/sessions', '') + '/sessions' };
  } catch {
    return { found: false, sessions: 0, where: '~/.codex/sessions' };
  }
}

// Run fn over items with at most `limit` in flight; results keep input order.
async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  });
  await Promise.all(workers);
  return out;
}

export async function collect({ since = null, exclude = new Set() } = {}) {
  const notes = [];
  const excl = new Set([...(exclude || [])].map((s) => String(s).toLowerCase()));
  const sinceMs = since instanceof Date ? since.getTime() : typeof since === 'number' ? since : null;

  let files;
  try {
    files = listRollouts();
  } catch {
    return { sessions: [], events: [], notes: ['codex: could not list rollout files'] };
  }

  const recs = await mapLimit(files, 8, async (file) => {
    try {
      return await readRollout(file, notes);
    } catch {
      notes.push('codex: unreadable rollout file');
      return null;
    }
  });

  // Merge file records per thread id (a thread can appear in sessions/ and archived_sessions/).
  const threads = new Map(); // tid -> merged thread
  let readFiles = 0;
  let badLines = 0;
  let dupFiles = 0;
  for (let k = 0; k < files.length; k++) {
    const rec = recs[k];
    if (!rec) continue;
    readFiles++;
    badLines += rec.bad;
    const tid = (rec.meta && (rec.meta.id || rec.meta.session_id)) || path.basename(files[k]).replace(/^rollout-.*?-([0-9a-f-]{36})\.jsonl(\.zst)?$/, '$1');
    let t = threads.get(tid);
    if (!t) {
      t = { id: tid, meta: null, cwd: null, parentId: null, seen: new Set(), prompts: [], images: [], tools: [], edits: [], interrupts: [], usage: null, patch: { added: 0, removed: 0, seen: false }, lastModel: null };
      threads.set(tid, t);
    } else {
      dupFiles++;
    }
    t.meta = t.meta || rec.meta;
    t.cwd = t.cwd || rec.cwd;
    if (rec.lastModel) t.lastModel = rec.lastModel;
    const pushUnique = (arr, items, prefix) => {
      for (const it of items) {
        const key = `${prefix}|${it.key}`;
        if (t.seen.has(key)) continue;
        t.seen.add(key);
        arr.push(it);
      }
    };
    pushUnique(t.prompts, rec.prompts, 'p');
    pushUnique(t.images, rec.images, 'i');
    pushUnique(t.tools, rec.tools, 't');
    pushUnique(t.edits, rec.edits, 'e');
    pushUnique(t.interrupts, rec.interrupts, 'x');
    // token_count totals are cumulative: keep the largest snapshot
    if (rec.usage) {
      const tot = rec.usage.total.total_tokens ?? 0;
      if (!t.usage || tot >= (t.usage.total.total_tokens ?? 0)) t.usage = rec.usage;
    }
    if (rec.patch.seen) {
      t.patch.seen = true;
      t.patch.added = Math.max(t.patch.added, rec.patch.added);
      t.patch.removed = Math.max(t.patch.removed, rec.patch.removed);
    }
  }
  for (const t of threads.values()) {
    if (t.meta && t.meta.parent_thread_id) t.parentId = String(t.meta.parent_thread_id);
  }

  // Resolve each thread to its root (sub-agent / guardian threads roll up into the parent session).
  const rootOf = (tid) => {
    let cur = threads.get(tid);
    const guard = new Set();
    while (cur && cur.parentId && threads.has(cur.parentId) && !guard.has(cur.id)) {
      guard.add(cur.id);
      cur = threads.get(cur.parentId);
    }
    return cur ? cur.id : tid;
  };
  const children = new Map(); // rootId -> [child thread]
  const roots = new Set();
  for (const t of threads.values()) {
    const r = rootOf(t.id);
    if (r === t.id) roots.add(t.id);
    else {
      if (!children.has(r)) children.set(r, []);
      children.get(r).push(t);
    }
  }
  // Orphan children (parent not in data) are their own sessions; they are non-interactive.
  for (const t of threads.values()) {
    if (rootOf(t.id) === t.id && t.parentId && !threads.has(t.parentId)) roots.add(t.id);
  }

  const sessions = [];
  const events = [];
  let automatedCount = 0;
  let subCount = 0;

  for (const rid of roots) {
    const root = threads.get(rid);
    const kids = children.get(rid) || [];
    const project = projectName(root.cwd || (root.meta && root.meta.cwd) || '') || 'unknown';
    if (excl.has(project.toLowerCase())) continue;

    const evs = [];
    const add = (kind, ts, fields, sub = false) => {
      if (ts === null || ts === undefined) return;
      if (sinceMs !== null && ts < sinceMs) return;
      evs.push({ agent: id, session: rid, project, ts, kind, ...(sub ? { sub: true } : {}), ...fields });
    };

    // Root's own events
    const direct = { prompts: root.prompts, images: root.images, tools: root.tools, edits: root.edits, interrupts: root.interrupts, usage: root.usage, patch: root.patch };
    let automated = isAutomatedMeta(root.meta);
    if (!automated && direct.prompts.length > 50 && direct.prompts.every((p) => p.text === direct.prompts[0].text)) automated = true;
    const emitOwn = (t, sub) => {
      for (const p of t.prompts) if (!sub) add('prompt', p.ts, { text: p.text });
      for (const i of t.images) if (!sub) add('image', i.ts, {});
      for (const x of t.interrupts) if (!sub) add('interrupt', x.ts, {});
      for (const tl of t.tools) add('tool', tl.ts, { tool: tl.tool }, sub);
      for (const e of t.edits) add('edit', e.ts, { file: e.file }, sub);
      if (t.usage && t.usage.ts !== null) {
        const u = t.usage.total;
        const inputAll = Number(u.input_tokens) || 0;
        const cached = Number(u.cached_input_tokens) || 0;
        const cacheWrite = Number(u.cache_write_input_tokens) || 0;
        const tokens = {
          input: Math.max(0, inputAll - cached - cacheWrite), // input_tokens includes cached reads and writes
          output: Number(u.output_tokens) || 0, // includes reasoning_output_tokens
          cacheRead: cached,
          cacheWrite,
        };
        if (tokens.input || tokens.output || tokens.cacheRead || tokens.cacheWrite) {
          add('usage', t.usage.ts, { model: t.usage.model || t.lastModel || 'unknown', tokens }, sub);
        }
      }
    };
    emitOwn(root, false);

    let patchAdded = root.patch.seen ? root.patch.added : 0;
    let patchRemoved = root.patch.seen ? root.patch.removed : 0;
    let patchSeen = root.patch.seen;
    for (const k of kids) {
      emitOwn(k, true);
      const first = k.tools.concat(k.edits, k.prompts).map((x) => x.ts).filter((x) => x !== null && x !== undefined);
      const kidTs = first.length ? Math.min(...first) : tsOf(k.meta && k.meta.timestamp);
      if (kidTs !== null) add('subagent', kidTs, {}, true);
      subCount++;
      if (k.patch.seen) {
        patchSeen = true;
        patchAdded += k.patch.added;
        patchRemoved += k.patch.removed;
      }
    }

    if (!evs.length) continue;
    if (automated) automatedCount++;
    events.push(...evs);
    const ts = evs.map((e) => e.ts);
    const metaStart = tsOf(root.meta && root.meta.timestamp);
    const startMs = Math.min(...ts);
    sessions.push({
      agent: id,
      id: rid,
      project,
      start: sinceMs !== null ? startMs : Math.min(startMs, metaStart ?? startMs),
      end: Math.max(...ts),
      automated,
      costUSD: null,
      linesAdded: patchSeen ? patchAdded : null,
      linesRemoved: patchSeen ? patchRemoved : null,
    });
  }

  if (dupFiles) notes.push(`codex: merged ${dupFiles} duplicate rollout file(s) by thread id`);
  if (badLines) notes.push(`codex: skipped ${badLines} unparseable line(s)`);
  const zstSkipped = notes.filter((n) => n.startsWith('skipped zstd')).length;
  if (zstSkipped) notes.push(`codex: ${zstSkipped} zstd rollout(s) skipped; needs Node >= 22.15 to read them`);
  notes.push(`codex: read ${readFiles} rollout file(s), ${sessions.length} session(s), ${automatedCount} automated, ${subCount} sub-agent thread(s) rolled up`);
  return { sessions, events, notes };
}
