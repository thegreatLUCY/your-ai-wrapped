// OpenCode adapter.
// Data dir: $OPENCODE_DATA_DIR, else $XDG_DATA_HOME/opencode, else ~/.local/share/opencode.
// Sources (prefer the DB; dedupe by session id):
//   1. opencode.db (SQLite, opened read-only). Newer schema: session_v2 / session_message / session_part.
//      Older schema tables in the same DB: session / message / part (only for ids not in session_v2).
//   2. storage/{session,message,part}/** JSON trees (very old installs, used only for ids not in the DB).
// Speed: the DB can be tens of GB. Queries select only the needed columns, extract fields with
// json_extract() in SQL, never touch blob tables, and filter by time when `since` is set. Token totals
// come from the per-session token columns (one usage event per session) instead of scanning every message.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { projectName } from '../projects.mjs';

export const id = 'opencode';
export const name = 'OpenCode';

const EDIT_TOOLS = new Set(['edit', 'write']);
const PROMPT_SKIP_RE = /^(<|Caveat:|This session is being continued)/;
const SLASH_CMD_RE = /^\/[\w:-]+(\s|$)/;
const REJECT_RE = /rejected|denied the|user denied/i;

// Sub-selects reused in SQL. Legacy = sessions that exist only in the old tables.
const V2_IDS = '(select id from session_v2)';
const LEGACY_IDS = '(select id from session where id not in (select id from session_v2))';

function dataDir() {
  const env = process.env.OPENCODE_DATA_DIR;
  if (env && env.trim()) return env;
  const xdg = process.env.XDG_DATA_HOME;
  if (xdg && xdg.trim()) return path.join(xdg, 'opencode');
  return path.join(os.homedir(), '.local', 'share', 'opencode');
}

function dataLabel() {
  const env = process.env.OPENCODE_DATA_DIR;
  if (env && env.trim()) return '$OPENCODE_DATA_DIR';
  if (process.env.XDG_DATA_HOME && process.env.XDG_DATA_HOME.trim()) return '$XDG_DATA_HOME/opencode';
  return '~/.local/share/opencode';
}

function basenameOf(p) {
  if (typeof p !== 'string') return '';
  const parts = p.split(/[\\/]+/).filter(Boolean);
  return parts.length ? parts[parts.length - 1] : '';
}

function sanitizeTool(n) {
  return typeof n === 'string' && /^[A-Za-z][\w.:-]{0,39}$/.test(n) ? n : 'other';
}

function num(v) {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
}

function hasTable(db, table) {
  try {
    return !!db.prepare("select 1 from sqlite_master where type='table' and name=?").get(table);
  } catch {
    return false;
  }
}

async function openDb(file, notes) {
  let DatabaseSync;
  try {
    ({ DatabaseSync } = await import('node:sqlite'));
  } catch {
    notes.push('opencode: node:sqlite unavailable (needs Node >= 22.13); DB skipped');
    return null;
  }
  try {
    return new DatabaseSync(file, { readOnly: true });
  } catch (err) {
    notes.push(`opencode: could not open database read-only (${err && err.code ? err.code : 'error'})`);
    return null;
  }
}

function safeAll(db, sql, params, notes, label) {
  try {
    return db.prepare(sql).all(...params);
  } catch (err) {
    notes.push(`opencode: query failed for ${label} (${err && err.code ? err.code : 'error'})`);
    return [];
  }
}

// Normalised record sets shared by the DB and JSON readers.
// sessions: Map id -> { id, directory, parentId, createdTs, updatedTs, additions, deletions, cost, model, tokens }
// prompts:  [{ key, sid, ts, text }]
// images:   [{ key, sid, ts }]
// tools:    [{ key, sid, ts, name, status, path, rejected }]
// interrupts: [{ key, sid, ts }]
// assistants: [{ key, sid, ts, model, input, output, reasoning, cacheRead, cacheWrite, cost }]  (JSON storage only)
function emptySet() {
  return { sessions: new Map(), prompts: [], images: [], tools: [], interrupts: [], assistants: [], nonInteractive: new Set() };
}

// Non-interactive marker: a column that records how a session was started (run / headless / exec ...).
// Only the column NAME and the stored value are read, never titles or message text. This schema
// currently has no such column, so the check is a no-op unless one appears.
const MODE_COLS = new Set(['mode', 'source', 'kind', 'entrypoint', 'client', 'run_mode', 'interactive', 'headless']);
const NON_INTERACTIVE_RE = /^(run|headless|exec|batch|print|sdk|script|automation|non[-_ ]?interactive)$/i;
function readNonInteractive(db, table, notes, out) {
  if (!hasTable(db, table)) return;
  const cols = safeAll(db, `pragma table_info(${table})`, [], notes, `${table} columns`).map((c) => c.name);
  for (const col of cols.filter((c) => MODE_COLS.has(c))) {
    for (const r of safeAll(db, `select id, ${col} as v from ${table} where ${col} is not null`, [], notes, `${table}.${col}`)) {
      const v = String(r.v);
      if (NON_INTERACTIVE_RE.test(v) || (col === 'interactive' && /^(0|false)$/i.test(v))) out.add(r.id);
    }
  }
}

function sessionRow(r) {
  return {
    id: r.id,
    directory: r.directory,
    parentId: r.parent_id || null,
    createdTs: num(r.time_created) || null,
    updatedTs: num(r.time_updated) || null,
    additions: typeof r.summary_additions === 'number' ? r.summary_additions : null,
    deletions: typeof r.summary_deletions === 'number' ? r.summary_deletions : null,
    cost: typeof r.cost === 'number' ? r.cost : null,
    model: r.model || null,
    tokens: {
      input: num(r.tokens_input),
      output: num(r.tokens_output),
      reasoning: num(r.tokens_reasoning),
      cacheRead: num(r.tokens_cache_read),
      cacheWrite: num(r.tokens_cache_write),
    },
  };
}

// Reads only what the collector needs. `sinceMs` (or null) limits rows by time where the table has time_created.
function readDb(db, notes, sinceMs) {
  const set = emptySet();
  readNonInteractive(db, 'session_v2', notes, set.nonInteractive);
  readNonInteractive(db, 'session', notes, set.nonInteractive);
  const hasV2 = hasTable(db, 'session_v2');
  const hasLegacy = hasTable(db, 'session');
  const timeWhere = sinceMs !== null ? ' and time_created >= ?' : '';
  const timeParams = sinceMs !== null ? [sinceMs] : [];
  // model may be a JSON object {id,...} or a plain string in old rows
  const modelExpr = (col) => `case when json_valid(${col}) then json_extract(${col}, '$.id') else ${col} end`;

  if (hasV2) {
    for (const r of safeAll(db, `select id, directory, parent_id, time_created, time_updated, summary_additions, summary_deletions,
        cost, tokens_input, tokens_output, tokens_reasoning, tokens_cache_read, tokens_cache_write, ${modelExpr('model')} as model
        from session_v2`, [], notes, 'session_v2')) {
      set.sessions.set(r.id, sessionRow(r));
    }
  }
  if (hasLegacy) {
    const where = hasV2 ? 'where id not in (select id from session_v2)' : '';
    for (const r of safeAll(db, `select id, directory, parent_id, time_created, time_updated, summary_additions, summary_deletions,
        cost, tokens_input, tokens_output, tokens_reasoning, tokens_cache_read, tokens_cache_write, ${modelExpr('model')} as model
        from session ${where}`, [], notes, 'session')) {
      set.sessions.set(r.id, sessionRow(r));
    }
  }

  // ---- newer schema: one scan per table, filtered to v2 sessions ----
  if (hasV2 && hasTable(db, 'session_message')) {
    for (const r of safeAll(db, `select id, session_id as sid, time_created as ts, json_extract(data,'$.text') as text
        from session_message where type='user' and session_id in ${V2_IDS}${timeWhere}`, timeParams, notes, 'user prompts')) {
      set.prompts.push({ key: r.id, sid: r.sid, ts: r.ts, text: r.text });
    }
    for (const r of safeAll(db, `select id, session_id as sid, time_created as ts from session_message
        where type='idle' and json_extract(data,'$.outcome')='interrupted' and session_id in ${V2_IDS}${timeWhere}`, timeParams, notes, 'interrupts')) {
      set.interrupts.push({ key: r.id, sid: r.sid, ts: r.ts });
    }
  }
  if (hasV2 && hasTable(db, 'session_part')) {
    for (const r of safeAll(db, `select message_id || ':' || coalesce(call_id, '') as key, session_id as sid, time_created as ts,
        json_extract(data,'$.name') as name, json_extract(data,'$.state.status') as status,
        coalesce(json_extract(data,'$.state.input.path'), json_extract(data,'$.state.input.filePath')) as path,
        (json_extract(data,'$.state.status')='error' and (json_extract(data,'$.state.error') like '%reject%' or json_extract(data,'$.state.output') like '%rejected%')) as rejected
        from session_part where type='tool' and session_id in ${V2_IDS}${timeWhere}`, timeParams, notes, 'tool parts')) {
      set.tools.push({ key: r.key, sid: r.sid, ts: r.ts, name: r.name, status: r.status, path: r.path, rejected: !!r.rejected });
    }
  }

  // ---- older schema (message / part) for legacy sessions only ----
  if (hasLegacy && hasTable(db, 'message')) {
    const userMsgIds = new Map();
    for (const r of safeAll(db, `select id, session_id as sid, time_created as ts from message
        where json_extract(data,'$.role')='user' and session_id in ${LEGACY_IDS}${timeWhere}`, timeParams, notes, 'legacy user messages')) {
      userMsgIds.set(r.id, r);
    }
    const textByMsg = new Map();
    if (userMsgIds.size && hasTable(db, 'part')) {
      for (const r of safeAll(db, `select message_id as mid, json_extract(data,'$.text') as text,
          json_extract(data,'$.synthetic') as syn, json_extract(data,'$.ignored') as ign
          from part where session_id in ${LEGACY_IDS} and json_extract(data,'$.type')='text'`, [], notes, 'legacy text parts')) {
        if (!userMsgIds.has(r.mid) || r.syn || r.ign || typeof r.text !== 'string') continue;
        if (!textByMsg.has(r.mid)) textByMsg.set(r.mid, []);
        textByMsg.get(r.mid).push(r.text);
      }
      for (const r of safeAll(db, `select message_id as mid, id, session_id as sid, time_created as ts from part
          where session_id in ${LEGACY_IDS} and json_extract(data,'$.type')='file' and json_extract(data,'$.mime') like 'image/%'`, [], notes, 'legacy image parts')) {
        if (userMsgIds.has(r.mid)) set.images.push({ key: `${r.mid}:${r.id}`, sid: r.sid, ts: r.ts });
      }
    }
    for (const [mid, m] of userMsgIds) {
      const texts = textByMsg.get(mid);
      if (texts && texts.length) set.prompts.push({ key: mid, sid: m.sid, ts: m.ts, text: texts.join('\n') });
    }
    if (hasTable(db, 'part')) {
      for (const r of safeAll(db, `select id, message_id as mid, session_id as sid, time_created as ts,
          json_extract(data,'$.tool') as name, json_extract(data,'$.state.status') as status, json_extract(data,'$.callID') as call,
          coalesce(json_extract(data,'$.state.input.filePath'), json_extract(data,'$.state.input.path')) as path,
          (json_extract(data,'$.state.status')='error' and (json_extract(data,'$.state.error') like '%reject%' or json_extract(data,'$.state.output') like '%rejected%')) as rejected
          from part where session_id in ${LEGACY_IDS} and json_extract(data,'$.type')='tool'${timeWhere}`, timeParams, notes, 'legacy tool parts')) {
        set.tools.push({ key: r.call || r.id, sid: r.sid, ts: r.ts, name: r.name, status: r.status, path: r.path, rejected: !!r.rejected });
      }
    }
  }
  return set;
}

// Very old installs: storage/session/<proj>/<id>.json, storage/message/<sid>/<mid>.json, storage/part/<mid>/<pid>.json
function readJsonDir(dir) {
  const out = [];
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      out.push(...readJsonDir(p));
    } else if (e.name.endsWith('.json')) {
      try {
        out.push(JSON.parse(fs.readFileSync(p, 'utf8')));
      } catch {
        /* skip unreadable file */
      }
    }
  }
  return out;
}

function countJsonFiles(dir) {
  let n = 0;
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return 0;
  }
  for (const e of entries) {
    if (e.isDirectory()) n += countJsonFiles(path.join(dir, e.name));
    else if (e.name.endsWith('.json')) n++;
  }
  return n;
}

function readStorage(storage, known) {
  const set = emptySet();
  for (const s of readJsonDir(path.join(storage, 'session'))) {
    if (!s || !s.id || known.has(s.id)) continue;
    set.sessions.set(s.id, {
      id: s.id,
      directory: s.directory,
      parentId: s.parentID ?? s.parent_id ?? null,
      createdTs: num(s.time?.created) || null,
      updatedTs: num(s.time?.updated) || null,
      additions: typeof s.summary?.additions === 'number' ? s.summary.additions : null,
      deletions: typeof s.summary?.deletions === 'number' ? s.summary.deletions : null,
      cost: null,
      model: null,
      tokens: null, // per-message usage is used for JSON storage
    });
  }
  const msgById = new Map();
  for (const m of readJsonDir(path.join(storage, 'message'))) {
    if (!m || !m.id) continue;
    const sid = m.sessionID ?? m.session_id;
    if (!set.sessions.has(sid)) continue;
    msgById.set(m.id, m);
  }
  const partsByMsg = new Map();
  for (const p of readJsonDir(path.join(storage, 'part'))) {
    if (!p || !p.messageID || !msgById.has(p.messageID)) continue;
    if (!partsByMsg.has(p.messageID)) partsByMsg.set(p.messageID, []);
    partsByMsg.get(p.messageID).push(p);
  }
  for (const m of msgById.values()) {
    const sid = m.sessionID ?? m.session_id;
    const ts = num(m.time?.created) || null;
    const ps = partsByMsg.get(m.id) || [];
    if (m.role === 'user') {
      const texts = ps.filter((p) => p.type === 'text' && !p.synthetic && !p.ignored && typeof p.text === 'string').map((p) => p.text);
      if (texts.length) set.prompts.push({ key: m.id, sid, ts, text: texts.join('\n') });
      for (const p of ps) {
        if (p.type === 'file' && typeof p.mime === 'string' && p.mime.startsWith('image/')) {
          set.images.push({ key: `${m.id}:${p.id}`, sid, ts: num(p.time?.start) || ts });
        }
      }
    } else if (m.role === 'assistant') {
      const t = m.tokens || {};
      set.assistants.push({ key: m.id, sid, ts, model: m.modelID ?? m.model?.id, input: t.input, output: t.output, reasoning: t.reasoning, cacheRead: t.cache?.read, cacheWrite: t.cache?.write, cost: m.cost });
    }
    for (const p of ps) {
      if (p.type !== 'tool') continue;
      const st = p.state || {};
      const input = st.input || {};
      const err = JSON.stringify(st.error ?? '') + JSON.stringify(st.output ?? '');
      set.tools.push({
        key: p.callID || p.id,
        sid,
        ts: num(st.time?.start) || ts,
        name: p.tool,
        status: st.status,
        path: input.filePath || input.path,
        rejected: st.status === 'error' && REJECT_RE.test(err),
      });
    }
  }
  return set;
}

function mergeInto(target, src) {
  for (const [k, v] of src.sessions) if (!target.sessions.has(k)) target.sessions.set(k, v);
  for (const f of ['prompts', 'images', 'tools', 'interrupts', 'assistants']) target[f].push(...src[f]);
  for (const id of src.nonInteractive) target.nonInteractive.add(id);
}

export async function detect() {
  const dir = dataDir();
  const where = dataLabel();
  try {
    const dbFile = path.join(dir, 'opencode.db');
    const storage = path.join(dir, 'storage');
    const hasDb = fs.existsSync(dbFile);
    const hasStorage = fs.existsSync(path.join(storage, 'session'));
    if (!hasDb && !hasStorage) return { found: false, sessions: 0, where };
    let sessions = 0;
    if (hasDb) {
      const db = await openDb(dbFile, []);
      if (db) {
        try {
          if (hasTable(db, 'session_v2')) sessions += db.prepare('select count(*) c from session_v2').get().c;
          if (hasTable(db, 'session')) {
            const q = hasTable(db, 'session_v2')
              ? 'select count(*) c from session where id not in (select id from session_v2)'
              : 'select count(*) c from session';
            sessions += db.prepare(q).get().c;
          }
        } catch {
          /* counting is best effort */
        } finally {
          db.close();
        }
      }
    }
    if (hasStorage) sessions += countJsonFiles(path.join(storage, 'session'));
    return { found: true, sessions, where };
  } catch {
    return { found: false, sessions: 0, where };
  }
}

export async function collect({ since = null, exclude = new Set() } = {}) {
  const notes = [];
  const excl = new Set([...(exclude || [])].map((s) => String(s).toLowerCase()));
  const sinceMs = since instanceof Date ? since.getTime() : typeof since === 'number' ? since : null;
  const dir = dataDir();
  const dbFile = path.join(dir, 'opencode.db');
  const storage = path.join(dir, 'storage');

  const merged = emptySet();
  let dbUsed = false;
  if (fs.existsSync(dbFile)) {
    const db = await openDb(dbFile, notes);
    if (db) {
      try {
        mergeInto(merged, readDb(db, notes, sinceMs));
        dbUsed = true;
      } catch (err) {
        notes.push(`opencode: database read failed (${err && err.code ? err.code : 'error'})`);
      } finally {
        try { db.close(); } catch { /* ignore */ }
      }
    }
  }
  if (fs.existsSync(path.join(storage, 'session'))) {
    try {
      mergeInto(merged, readStorage(storage, new Set(merged.sessions.keys())));
      notes.push('opencode: read JSON storage');
    } catch {
      notes.push('opencode: JSON storage read failed');
    }
  }
  if (!dbUsed && !merged.sessions.size) return { sessions: [], events: [], notes };

  const okTs = (ts) => typeof ts === 'number' && Number.isFinite(ts);
  const sessionOf = (sid) => merged.sessions.get(sid) || null;

  // Root resolution: child (sub-agent) sessions roll up into their parent session.
  const rootOf = (sid) => {
    let cur = sessionOf(sid);
    const guard = new Set();
    while (cur && cur.parentId && merged.sessions.has(cur.parentId) && !guard.has(cur.id)) {
      guard.add(cur.id);
      cur = sessionOf(cur.parentId);
    }
    return cur ? cur.id : sid;
  };
  const isChild = (sid) => rootOf(sid) !== sid;

  // Collect raw events per session id (own events only), then fold children into roots.
  const perSession = new Map(); // sid -> { events: [] }
  const bucket = (sid) => {
    if (!perSession.has(sid)) perSession.set(sid, []);
    return perSession.get(sid);
  };
  const seen = new Set();
  const once = (kind, key) => {
    const k = `${kind}|${key}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  };
  const inRange = (ts) => okTs(ts) && (sinceMs === null || ts >= sinceMs);

  // Human-typed content: never from sub-agent sessions.
  for (const p of merged.prompts) {
    if (!once('prompt', p.key) || isChild(p.sid)) continue;
    const text = typeof p.text === 'string' ? p.text.trim() : '';
    if (!text || PROMPT_SKIP_RE.test(text) || SLASH_CMD_RE.test(text)) continue;
    if (inRange(p.ts)) bucket(p.sid).push({ ts: p.ts, kind: 'prompt', text });
  }
  for (const im of merged.images) {
    if (once('image', im.key) && !isChild(im.sid) && inRange(im.ts)) bucket(im.sid).push({ ts: im.ts, kind: 'image' });
  }
  for (const it of merged.interrupts) {
    if (once('interrupt', it.key) && !isChild(it.sid) && inRange(it.ts)) bucket(it.sid).push({ ts: it.ts, kind: 'interrupt' });
  }

  // Tool calls and edits (children included, flagged sub).
  for (const t of merged.tools) {
    if (!once('tool', t.key) || !inRange(t.ts)) continue;
    const sub = isChild(t.sid);
    bucket(t.sid).push({ ts: t.ts, kind: 'tool', tool: sanitizeTool(t.name), sub });
    if (t.rejected && !sub) bucket(t.sid).push({ ts: t.ts, kind: 'reject' });
    if (EDIT_TOOLS.has(t.name) && t.status === 'completed') {
      const file = basenameOf(t.path);
      if (file) bucket(t.sid).push({ ts: t.ts, kind: 'edit', file, sub });
    }
  }

  // Usage. DB sessions: one event per session with its final token totals (ts = last update).
  // JSON storage: one event per assistant message.
  for (const s of merged.sessions.values()) {
    if (!s.tokens) continue;
    const t = s.tokens;
    const cacheRead = t.cacheRead;
    const cacheWrite = t.cacheWrite;
    const input = t.input;
    const output = t.output + t.reasoning; // reasoning reported separately from output
    if (!(input || output || cacheRead || cacheWrite)) continue;
    const ts = s.updatedTs ?? s.createdTs;
    if (!inRange(ts)) continue;
    bucket(s.id).push({ ts, kind: 'usage', model: s.model || 'unknown', tokens: { input, output, cacheRead, cacheWrite }, sub: isChild(s.id) });
  }
  for (const a of merged.assistants) {
    if (!once('usage', a.key) || !inRange(a.ts)) continue;
    const input = num(a.input);
    const output = num(a.output) + num(a.reasoning);
    const cacheRead = num(a.cacheRead);
    const cacheWrite = num(a.cacheWrite);
    if (!(input || output || cacheRead || cacheWrite)) continue;
    bucket(a.sid).push({ ts: a.ts, kind: 'usage', model: a.model || 'unknown', tokens: { input, output, cacheRead, cacheWrite }, sub: isChild(a.sid) });
  }

  // Fold per root session. Children are grouped under their root in one pass (no per-root rescans).
  const childrenOf = new Map();
  const rootIds = new Set();
  const allIds = new Set([...merged.sessions.keys(), ...perSession.keys()]);
  for (const sid of allIds) {
    const r = rootOf(sid);
    rootIds.add(r);
    if (r !== sid) {
      if (!childrenOf.has(r)) childrenOf.set(r, []);
      childrenOf.get(r).push(sid);
    }
  }

  const sessions = [];
  const events = [];
  let automatedCount = 0;
  let subCount = 0;
  for (const rid of rootIds) {
    const root = sessionOf(rid);
    const project = projectName(root && root.directory) || 'unknown';
    if (excl.has(project.toLowerCase())) continue;

    const evs = [];
    const add = (e, sub = false) => {
      evs.push({ agent: id, session: rid, project, ts: e.ts, kind: e.kind, ...(sub || e.sub ? { sub: true } : {}), ...pick(e) });
    };
    const pick = (e) => {
      const out = {};
      for (const [k, v] of Object.entries(e)) if (!['ts', 'kind', 'sub'].includes(k)) out[k] = v;
      return out;
    };

    let automated = false;
    let linesAdded = root && root.additions !== null ? root.additions : null;
    let linesRemoved = root && root.deletions !== null ? root.deletions : null;
    let cost = root && root.cost !== null ? root.cost : null;
    const members = [rid, ...(childrenOf.get(rid) || [])];
    for (const sid of members) {
      const sub = sid !== rid;
      const own = perSession.get(sid) || [];
      for (const e of own) {
        if (sub && !(e.kind === 'tool' || e.kind === 'edit' || e.kind === 'usage')) continue;
        add({ ...e, sub: sub || e.sub }, sub);
      }
      const s = sessionOf(sid);
      if (sub) {
        subCount++;
        const kidTs = s && (s.createdTs ?? s.updatedTs);
        if (okTs(kidTs) && inRange(kidTs)) add({ ts: kidTs, kind: 'subagent' }, true);
        if (s && s.additions !== null && linesAdded !== null) linesAdded += s.additions;
        if (s && s.deletions !== null && linesRemoved !== null) linesRemoved += s.deletions;
        if (s && s.cost !== null && cost !== null) cost += s.cost;
      }
    }
    if (!evs.length) continue;

    const prompts = evs.filter((e) => e.kind === 'prompt');
    // an orphan sub-agent (parent missing from the data) is its own, non-interactive session
    automated = !!(root && root.parentId && !merged.sessions.has(root.parentId));
    if (merged.nonInteractive.has(rid)) automated = true; // recorded as run/headless by the DB
    if (!automated && prompts.length > 50 && prompts.every((p) => p.text === prompts[0].text)) automated = true;
    if (automated) automatedCount++;

    events.push(...evs);
    const ts = evs.map((e) => e.ts);
    sessions.push({
      agent: id,
      id: rid,
      project,
      start: Math.min(...ts),
      end: Math.max(...ts),
      automated,
      costUSD: cost,
      linesAdded,
      linesRemoved,
    });
  }

  notes.push(`opencode: ${sessions.length} session(s), ${automatedCount} automated, ${subCount} sub-agent session(s) rolled up`);
  return { sessions, events, notes };
}
