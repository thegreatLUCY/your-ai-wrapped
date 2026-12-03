// Claude Code adapter.
// Reads ~/.claude/projects/<dir>/*.jsonl (top-level session files) and nested
// <session>/subagents/*.jsonl (sub-agent runs). Sub-agent work is emitted with
// `sub: true` and only tool/edit/usage events (plus one `subagent` event per run).
// Never throws on bad data.

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import readline from 'node:readline';
import { projectName, foldProjectName } from '../projects.mjs';

export const id = 'claude-code';
export const name = 'Claude Code';

const WHERE = '~/.claude/projects';
const EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
// System-injected user text (never typed by a human).
const SYSTEM_PREFIX = /^(<command-|<local-command|<system-reminder|<user-prompt-submit-hook|<task-notification|<bash-input|<bash-stdout|<scheduled-task|<artifact-|Caveat:|This session is being continued)/;
// A bare slash command typed with no arguments (e.g. "/clear").
const SLASH_ONLY = /^\/[A-Za-z][\w:.-]*\s*$/;
const REJECT_RE = /doesn't want to proceed with this tool use|tool use was rejected|User rejected/;
const INTERRUPT_PREFIX = '[Request interrupted by user';
const IDENTICAL_PROMPT_MIN = 50;

function projectsDir() {
  const base = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
  return path.join(base, 'projects');
}

// Basename of a path that may use either separator (logs may come from Windows).
function basenameOf(p) {
  if (typeof p !== 'string') return null;
  const parts = p.split(/[\\/]+/).filter(Boolean);
  return parts.length ? parts[parts.length - 1] : null;
}

// Fallback project name from the encoded dir name, e.g. "-Users-me-my-app" -> "app".
function dirFallback(dirName) {
  const parts = dirName.split('-').filter(Boolean);
  return parts.length ? parts[parts.length - 1] : null;
}

async function listSessionFiles() {
  const root = projectsDir();
  const out = [];
  let dirs;
  try {
    dirs = await fs.promises.readdir(root, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const d of dirs) {
    if (!d.isDirectory()) continue;
    const dirPath = path.join(root, d.name);
    let files;
    try {
      files = await fs.promises.readdir(dirPath, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const f of files) {
      if (f.isFile() && f.name.endsWith('.jsonl')) {
        out.push({ file: path.join(dirPath, f.name), dirName: d.name, subParent: null });
      } else if (f.isDirectory()) {
        // <dir>/<session>/subagents/*.jsonl
        const subDir = path.join(dirPath, f.name, 'subagents');
        let subFiles;
        try {
          subFiles = await fs.promises.readdir(subDir, { withFileTypes: true });
        } catch {
          continue;
        }
        for (const sf of subFiles) {
          if (sf.isFile() && sf.name.endsWith('.jsonl')) {
            out.push({ file: path.join(subDir, sf.name), dirName: d.name, subParent: f.name });
          }
        }
      }
    }
  }
  return out;
}

export async function detect() {
  try {
    const files = (await listSessionFiles()).filter((f) => !f.subParent);
    return { found: files.length > 0, sessions: files.length, where: WHERE };
  } catch {
    return { found: false, sessions: 0, where: WHERE };
  }
}

function parseSince(since) {
  if (!since) return null;
  if (since instanceof Date) return since.getTime();
  if (typeof since === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(since)) {
    const [y, m, d] = since.split('-').map(Number);
    return new Date(y, m - 1, d).getTime(); // local midnight
  }
  const t = new Date(since).getTime();
  return Number.isFinite(t) ? t : null;
}

async function forEachLine(file, fn) {
  const stream = fs.createReadStream(file, { encoding: 'utf8' });
  let streamErr = null;
  stream.on('error', (e) => { streamErr = e; });
  const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });
  try {
    for await (const line of rl) fn(line);
  } finally {
    rl.close();
    stream.destroy();
  }
  if (streamErr) throw streamErr;
}

function toolResultText(block) {
  const c = block.content;
  if (typeof c === 'string') return c;
  if (Array.isArray(c)) {
    return c.map((x) => (x && typeof x.text === 'string' ? x.text : '')).join('\n');
  }
  return '';
}

const num = (x) => (typeof x === 'number' && Number.isFinite(x) ? x : 0);
const maxOrNull = (a, b) => (typeof b !== 'number' || !Number.isFinite(b) ? a : a === null ? b : Math.max(a, b));

export async function collect({ since = null, exclude = new Set() } = {}) {
  const notes = [];
  const sinceMs = parseSince(since);
  const excluded = new Set([...(exclude || [])].map((s) => String(s).toLowerCase()));

  const files = await listSessionFiles();
  const seenUuid = new Set();
  const seenTool = new Set();
  const sessions = new Map(); // sid -> { project, dirFallback, automated }
  const raw = [];             // events before project/since/exclude filtering
  const usageByMsg = new Map();
  const costs = new Map();    // sid -> { costUSD, linesAdded, linesRemoved }
  const runs = new Map();     // sub-agent run key -> { sid, ts } (one subagent event per run)
  let badLines = 0;
  let unreadable = 0;
  let untimed = 0;

  const getSession = (sid) => {
    let s = sessions.get(sid);
    if (!s) {
      s = { project: null, dirFallback: null, automated: false };
      sessions.set(sid, s);
    }
    return s;
  };
  const push = (sid, ts, kind, fields, sub = false) => raw.push({ sid, ts, kind, ...(sub ? { sub: true } : {}), ...fields });

  function handleUser(o, sid, ts) {
    const flagged = o.isMeta === true || o.isCompactSummary === true || o.isVisibleInTranscriptOnly === true;
    const nonHuman = !!(o.origin && typeof o.origin === 'object' && o.origin.kind && o.origin.kind !== 'human');
    const texts = [];
    let images = 0;
    let rejects = 0;
    const c = o.message && o.message.content;
    if (typeof c === 'string') {
      texts.push(c);
    } else if (Array.isArray(c)) {
      for (const b of c) {
        if (!b || typeof b !== 'object') continue;
        if (b.type === 'text' && typeof b.text === 'string') texts.push(b.text);
        else if (b.type === 'image') images++;
        else if (b.type === 'tool_result' && REJECT_RE.test(toolResultText(b))) rejects++;
      }
    }

    for (let i = 0; i < rejects; i++) push(sid, ts, 'reject', {});

    const interrupted = texts.some((t) => t.trimStart().startsWith(INTERRUPT_PREFIX));
    if (interrupted) push(sid, ts, 'interrupt', {});

    if (!flagged && !nonHuman) {
      const pasted = Array.isArray(o.imagePasteIds) ? o.imagePasteIds.length : 0;
      const nImages = Math.max(images, pasted);
      for (let i = 0; i < nImages; i++) push(sid, ts, 'image', {});
    }

    if (flagged || nonHuman || interrupted || o.promptSource === 'system') return;
    const joined = texts.join('\n').trim();
    if (!joined) return;
    if (SYSTEM_PREFIX.test(joined) || SLASH_ONLY.test(joined)) return;
    push(sid, ts, 'prompt', { text: joined });
  }

  function handleAssistant(o, sid, ts, sub) {
    const m = o.message || {};
    if (Array.isArray(m.content)) {
      for (const b of m.content) {
        if (!b || b.type !== 'tool_use' || typeof b.name !== 'string') continue;
        if (typeof b.id === 'string') {
          if (seenTool.has(b.id)) continue;
          seenTool.add(b.id);
        }
        push(sid, ts, 'tool', { tool: b.name }, sub);
        if (EDIT_TOOLS.has(b.name)) {
          const input = b.input && typeof b.input === 'object' ? b.input : {};
          const f = basenameOf(input.file_path || input.notebook_path);
          if (f) push(sid, ts, 'edit', { file: f }, sub);
        }
      }
    }

    if (m.usage && typeof m.usage === 'object') {
      const key = typeof m.id === 'string' ? m.id : (typeof o.requestId === 'string' ? o.requestId : o.uuid);
      if (!key) return;
      const u = m.usage;
      const vals = {
        input: num(u.input_tokens),
        output: num(u.output_tokens),
        cacheRead: num(u.cache_read_input_tokens),
        cacheWrite: num(u.cache_creation_input_tokens),
      };
      const model = typeof m.model === 'string' && !m.model.startsWith('<') ? m.model : null;
      const cur = usageByMsg.get(key);
      if (!cur) {
        usageByMsg.set(key, { sid, ts, model, sub, ...vals });
      } else {
        // Same message id repeats across lines (and across parent/sub-agent files);
        // keep the largest counts seen. A usage counts as sub-agent work only if
        // every sighting is sub-agent work.
        cur.ts = Math.min(cur.ts, ts);
        cur.model = cur.model || model;
        cur.sub = cur.sub && sub;
        for (const k of Object.keys(vals)) cur[k] = Math.max(cur[k], vals[k]);
      }
    }
  }

  for (const { file, dirName, subParent } of files) {
    const fileSid = path.basename(file, '.jsonl');
    const fb = dirFallback(dirName);
    const isSubFile = subParent !== null;
    // Sub-agent files are named agent-<agentId>.jsonl; sidechain entries carry agentId.
    const fileRunId = fileSid.replace(/^agent-/, '');
    try {
      await forEachLine(file, (line) => {
        if (!line) return;
        // Cheap prefilter: skip the (often very large) lines we never use.
        if (!(line.includes('"user"') || line.includes('"assistant"') || line.includes('"cost-state"'))) return;
        let o;
        try {
          o = JSON.parse(line);
        } catch {
          badLines++;
          return;
        }
        if (!o || typeof o !== 'object') return;

        if (o.type === 'cost-state') {
          if (typeof o.sessionId !== 'string') return;
          const c = costs.get(o.sessionId) || { costUSD: null, linesAdded: null, linesRemoved: null };
          c.costUSD = maxOrNull(c.costUSD, o.totalCostUSD);
          c.linesAdded = maxOrNull(c.linesAdded, o.totalLinesAdded);
          c.linesRemoved = maxOrNull(c.linesRemoved, o.totalLinesRemoved);
          costs.set(o.sessionId, c);
          return;
        }

        if (o.type !== 'user' && o.type !== 'assistant') return;
        // Sub-agent work: a nested subagents/*.jsonl file, or a sidechain entry in a top-level file.
        const sidechain = isSubFile || o.isSidechain === true;
        // Sub-agent files belong to the parent session they were spawned from.
        const sid = isSubFile
          ? subParent
          : typeof o.sessionId === 'string' && o.sessionId ? o.sessionId : fileSid;
        const s = getSession(sid);
        if (!s.project && typeof o.cwd === 'string') s.project = projectName(o.cwd);
        if (!s.dirFallback) s.dirFallback = fb ? foldProjectName(fb) : null;
        if (typeof o.entrypoint === 'string' && /sdk|print/i.test(o.entrypoint)) s.automated = true;

        const ts = Date.parse(o.timestamp);
        if (sidechain) {
          const rid = isSubFile ? fileRunId : (typeof o.agentId === 'string' && o.agentId ? o.agentId.replace(/^agent-/, '') : fileRunId);
          const runKey = `${sid}\u0000${rid}`;
          const r = runs.get(runKey) ?? { sid, ts: Infinity };
          if (Number.isFinite(ts) && ts < r.ts) r.ts = ts;
          runs.set(runKey, r);
        }
        if (!Number.isFinite(ts)) {
          untimed++;
          return;
        }
        if (typeof o.uuid === 'string') {
          if (seenUuid.has(o.uuid)) return;
          seenUuid.add(o.uuid);
        }
        if (o.type === 'assistant') {
          handleAssistant(o, sid, ts, sidechain);
        } else if (!sidechain) {
          // Sub-agent user entries are the prompts sent to the sub-agent, not human input: skipped.
          handleUser(o, sid, ts);
        }
      });
    } catch {
      unreadable++;
    }
  }

  for (const [key, u] of usageByMsg) {
    const total = u.input + u.output + u.cacheRead + u.cacheWrite;
    if (!u.model && total === 0) continue; // synthetic zero-token placeholders
    raw.push({
      sid: u.sid,
      ts: u.ts,
      kind: 'usage',
      ...(u.sub ? { sub: true } : {}),
      model: u.model || 'unknown',
      tokens: { input: u.input, output: u.output, cacheRead: u.cacheRead, cacheWrite: u.cacheWrite },
    });
  }

  // One subagent event per distinct sub-agent run (file or sidechain agent id).
  for (const { sid, ts } of runs.values()) {
    if (!Number.isFinite(ts)) continue;
    raw.push({ sid, ts, kind: 'subagent', sub: true });
  }

  // Filter by exclude and since, then group by session.
  const excludedProjects = new Set();
  const bySid = new Map();
  for (const e of raw) {
    const s = sessions.get(e.sid);
    if (!s) continue;
    const project = s.project || s.dirFallback || 'unknown';
    if (excluded.has(project.toLowerCase())) {
      excludedProjects.add(project.toLowerCase());
      continue;
    }
    if (sinceMs !== null && e.ts < sinceMs) continue;
    let arr = bySid.get(e.sid);
    if (!arr) {
      arr = [];
      bySid.set(e.sid, arr);
    }
    arr.push(e);
  }

  const outSessions = [];
  const outEvents = [];
  for (const [sid, group] of bySid) {
    const s = sessions.get(sid);
    const project = s.project || s.dirFallback || 'unknown';
    const prompts = group.filter((e) => e.kind === 'prompt');
    let automated = s.automated;
    if (!automated && prompts.length > IDENTICAL_PROMPT_MIN && prompts.every((p) => p.text === prompts[0].text)) {
      automated = true;
    }
    let start = Infinity;
    let end = -Infinity;
    for (const e of group) {
      if (e.ts < start) start = e.ts;
      if (e.ts > end) end = e.ts;
      const { sid: _sid, ts, kind, ...fields } = e;
      outEvents.push({ agent: id, session: sid, project, ts, kind, ...fields });
    }
    const c = costs.get(sid);
    outSessions.push({
      agent: id,
      id: sid,
      project,
      start,
      end,
      automated,
      costUSD: c ? c.costUSD : null,
      linesAdded: c ? c.linesAdded : null,
      linesRemoved: c ? c.linesRemoved : null,
    });
  }

  if (badLines) notes.push(`${name}: skipped ${badLines} unparseable line(s)`);
  if (untimed) notes.push(`${name}: skipped ${untimed} entr(ies) without a valid timestamp`);
  if (unreadable) notes.push(`${name}: could not read ${unreadable} log file(s)`);
  if (excludedProjects.size) notes.push(`${name}: excluded ${excludedProjects.size} project(s)`);

  return { sessions: outSessions, events: outEvents, notes };
}
