// events -> stats.json. Pure function: no I/O, no reads of the environment beyond the local clock.
import {
  tokenize,
  isCountable,
  isSwear,
  findTypos,
  stripPasted,
  isOpenerWord,
  isPrivateName,
  isPrivateTerm,
  isGenericMisspelling,
  STOPWORDS,
  FILLER,
  SWEARS,
} from './text.mjs';
import { foldProjectName } from './projects.mjs';
import { holidayName } from './holidays.mjs';

const AGENT_NAMES = { 'claude-code': 'Claude Code', codex: 'Codex', opencode: 'OpenCode' };
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MIN = 60000;
const HOUR = 3600000;
const DAY = 86400000;
const GAP = 15 * MIN;

// Automated bursts: a session with at most TINY_PROMPTS prompts counts as automated when at least
// BURST_MIN tiny sessions in the same project start within any BURST_WINDOW.
const TINY_PROMPTS = 2;
const BURST_MIN = 15;
const BURST_WINDOW = 60 * MIN;

// A prompt longer than this is a pasted document, not typed prose: it never counts for prompt.longestWords.
const PASTED_DOC_WORDS = 2000;

// Tool names are merged across agents (lowercase key -> display name). Unknown names are kept as they are.
const TOOL_GROUPS = new Map(
  Object.entries({
    bash: 'Shell', shell: 'Shell', exec: 'Shell', exec_command: 'Shell', local_shell_call: 'Shell', run_command: 'Shell',
    read: 'Read', read_file: 'Read', view: 'Read',
    edit: 'Edit', multiedit: 'Edit', str_replace: 'Edit',
    write: 'Write', create_file: 'Write',
    apply_patch: 'Patch',
    grep: 'Search', search: 'Search', rg: 'Search',
    glob: 'List', list: 'List', ls: 'List',
    webfetch: 'Web fetch', fetch: 'Web fetch',
    websearch: 'Web search', web_search: 'Web search', web_search_call: 'Web search',
    task: 'Sub-agent', agent: 'Sub-agent', subagent: 'Sub-agent', spawn_agent: 'Sub-agent',
    js: 'JavaScript',
  }),
);
export function normalizeTool(name) {
  const raw = String(name ?? '').trim();
  if (!raw) return 'unknown';
  const known = TOOL_GROUPS.get(raw.toLowerCase());
  if (known) return known;
  // MCP tools: "mcp__claude-in-chrome__computer" -> "Claude in Chrome" (the server is the story).
  const mcp = raw.match(/^mcp__([^_]+(?:_[^_]+)*?)__/);
  if (mcp) {
    const server = mcp[1].replace(/^plugin_[^_]+_/, '').replace(/[-_]+/g, ' ').trim();
    return server.replace(/\b(\w)(\w*)/g, (m, a, b, i) => (i && /^(in|of|on|and|for|the)$/.test(m) ? m : a.toUpperCase() + b));
  }
  return raw;
}

// A file name whose stem is the username or a host name part is dropped (never shown).
function isPrivateFileName(file) {
  const name = baseName(file);
  return isPrivateName(name) || isPrivateName(name.replace(/\.[^.]+$/, ''));
}

// Keys of sessions that are part of a scripted burst (see BURST_* above).
const BURST_MIN_ANY = 30;
export function findBurstKeys(sessions, promptCount) {
  const byProject = new Map();
  for (const s of sessions) {
    const k = keyOf(s.agent, s.id);
    if ((promptCount.get(k) ?? 0) > TINY_PROMPTS || !Number.isFinite(s.start)) continue;
    const p = foldProjectName(baseName(s.project));
    if (!byProject.has(p)) byProject.set(p, []);
    byProject.get(p).push({ k, start: s.start });
  }
  const out = new Set();
  const mark = (list, min) => {
    list.sort((a, b) => a.start - b.start);
    let j = 0;
    for (let i = 0; i < list.length; i++) {
      if (j < i) j = i;
      while (j + 1 < list.length && list[j + 1].start - list[i].start <= BURST_WINDOW) j++;
      if (j - i + 1 >= min) for (let m = i; m <= j; m++) out.add(list[m].k);
    }
  };
  for (const list of byProject.values()) mark(list, BURST_MIN);
  // Scripts that fan out over many folders: 30+ tiny sessions in one hour, whatever the project.
  // A person opening that many separate one-prompt sessions in an hour is very unlikely.
  mark([...byProject.values()].flat(), BURST_MIN_ANY);
  return out;
}

const pad2 = (n) => String(n).padStart(2, '0');
const round = (x, d) => {
  const f = 10 ** d;
  return Math.round((Number(x) || 0) * f) / f;
};
// Median of a list of numbers, rounded to 1 decimal (0 for an empty list).
const median = (xs) => {
  if (!xs.length) return 0;
  const sorted = [...xs].sort((a, b) => a - b);
  const m = sorted.length >> 1;
  return round(sorted.length % 2 ? sorted[m] : (sorted[m - 1] + sorted[m]) / 2, 1);
};
const isoOf = (y, m, d) => `${y}-${pad2(m)}-${pad2(d)}`;
const localDate = (ts) => {
  const d = new Date(ts);
  return isoOf(d.getFullYear(), d.getMonth() + 1, d.getDate());
};
const dayNumOf = (iso) => {
  const [y, m, d] = iso.split('-').map(Number);
  return Math.round(Date.UTC(y, m - 1, d) / DAY);
};
const isoOfDayNum = (n) => {
  const d = new Date(n * DAY);
  return isoOf(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
};
const weekdayOf = (iso) => {
  const [y, m, d] = iso.split('-').map(Number);
  return WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
};
const keyOf = (agent, session) => `${agent}\u0000${session}`;
const baseName = (s) => String(s ?? '').split(/[\\/]/).pop() || '(unknown)';

// Active time for one session: sum of gaps <= 15 min between consecutive events, plus 1 min.
function activeMs(timestamps) {
  if (!timestamps.length) return MIN;
  const sorted = [...timestamps].sort((a, b) => a - b);
  let total = MIN;
  for (let i = 1; i < sorted.length; i++) {
    const gap = sorted[i] - sorted[i - 1];
    if (gap <= GAP) total += gap;
  }
  return total;
}

// Longest unbroken stretch in one session: consecutive events never more than 15 min apart.
// (A session resumed over days or weeks must not count as one marathon.)
function longestRun(timestamps) {
  if (!timestamps.length) return null;
  const sorted = [...timestamps].sort((a, b) => a - b);
  let best = { from: sorted[0], to: sorted[0] }, from = sorted[0];
  for (let i = 1; i <= sorted.length; i++) {
    if (i === sorted.length || sorted[i] - sorted[i - 1] > GAP) {
      const to = sorted[i - 1];
      if (to - from > best.to - best.from) best = { from, to };
      if (i < sorted.length) from = sorted[i];
    }
  }
  return { ms: best.to - best.from + MIN, from: best.from, to: best.to };
}

function countBy(items, keyFn) {
  const m = new Map();
  for (const it of items) {
    const k = keyFn(it);
    m.set(k, (m.get(k) ?? 0) + 1);
  }
  return m;
}

function topN(map, n, cmp = (a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)) {
  return [...map.entries()].sort(cmp).slice(0, n);
}

export function aggregate(input = {}) {
  const {
    sessions = [],
    events = [],
    notes = [],
    agentsScanned,
    excludedCount = 0,
    allow = [],
    agentNames = {},
  } = input;
  const nameOf = (id) => agentNames[id] ?? AGENT_NAMES[id] ?? id;
  const allowSet = new Set(
    [...(allow ?? [])].map((w) => String(w).trim().toLowerCase()).filter(Boolean),
  );

  // 1. Drop automated sessions (and their events) first.
  const automatedKeys = new Set();
  let skippedAutomated = 0;
  const kept = new Map();
  // Human prompts per session, for the burst rule (agent-agnostic).
  const promptCount = new Map();
  for (const e of events) {
    if (!e || e.sub || e.kind !== 'prompt') continue;
    const k = keyOf(e.agent, e.session);
    promptCount.set(k, (promptCount.get(k) ?? 0) + 1);
  }
  const burstKeys = findBurstKeys(sessions.filter((s) => s && !s.automated), promptCount);
  for (const s of sessions) {
    if (!s) continue;
    const k = keyOf(s.agent, s.id);
    if (s.automated || burstKeys.has(k)) {
      automatedKeys.add(k);
      skippedAutomated++;
    } else if (!kept.has(k)) {
      kept.set(k, s);
    }
  }

  // 2. Per-session groups (events may reference sessions with no session record).
  const groups = new Map();
  for (const [k, s] of kept) {
    groups.set(k, {
      agent: s.agent,
      project: foldProjectName(baseName(s.project)),
      session: true,
      start: Number.isFinite(s.start) ? s.start : null,
      ts: [],
      prompts: 0,
    });
  }
  // Automated sessions are excluded from everything except the `automation` block.
  const evs = [];
  const autoEvs = [];
  for (const e of events) {
    if (!e || !Number.isFinite(e.ts)) continue;
    const k = keyOf(e.agent, e.session);
    if (automatedKeys.has(k)) {
      autoEvs.push(e);
      continue;
    }
    evs.push(e);
    let g = groups.get(k);
    if (!g) {
      g = {
        agent: e.agent,
        project: foldProjectName(baseName(e.project)),
        session: false,
        start: e.ts,
        ts: [],
        hasSub: false,
        prompts: 0,
      };
      groups.set(k, g);
    }
    // Active time and first-seen date come from the human's own events only.
    if (e.sub) {
      g.hasSub = true;
      continue;
    }
    g.ts.push(e.ts);
    if (e.kind === 'prompt') { g.prompts++; (g.pts ??= []).push(e.ts); }
  }
  for (const g of groups.values()) {
    // A session that only has sub-agent events adds no human active time.
    g.ms = g.ts.length === 0 && g.hasSub ? 0 : activeMs(g.ts);
    g.first = g.ts.length ? Math.min(...g.ts) : g.start ?? Date.now();
    g.date = localDate(g.first);
  }

  // Human events: everything not flagged sub-agent. Work events: all of evs.
  const humanEvs = evs.filter((e) => !e.sub);
  const prompts = humanEvs.filter((e) => e.kind === 'prompt');
  const ofKind = (kind) => evs.filter((e) => e.kind === kind);
  const ofHumanKind = (kind) => humanEvs.filter((e) => e.kind === kind);
  const toolEvents = ofKind('tool');
  const editEvents = ofKind('edit');
  const usageEvents = ofKind('usage');
  const subagentEvents = ofKind('subagent');
  const sumTokens = (list) => list.reduce((a, u) => {
    const t = u.tokens || {};
    return a + (Number(t.input) || 0) + (Number(t.output) || 0) + (Number(t.cacheRead) || 0) + (Number(t.cacheWrite) || 0);
  }, 0);
  const subagentTokens = sumTokens(usageEvents.filter((u) => u.sub));

  // Automated sessions: reported only as a count, token total and tool-call count.
  const automation = {
    sessions: automatedKeys.size,
    tokens: sumTokens(autoEvs.filter((e) => e.kind === 'usage')),
    toolCalls: autoEvs.filter((e) => e.kind === 'tool').length,
  };

  // 3. Totals.
  const keptList = [...kept.values()];
  const sumNullable = (arr, pick) => {
    const vals = arr.map(pick).filter((v) => typeof v === 'number' && Number.isFinite(v));
    return vals.length ? vals.reduce((a, b) => a + b, 0) : null;
  };
  const tokens = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  const modelCounts = new Map();
  for (const u of usageEvents) {
    tokens.input += Number(u.tokens?.input) || 0;
    tokens.output += Number(u.tokens?.output) || 0;
    tokens.cacheRead += Number(u.tokens?.cacheRead) || 0;
    tokens.cacheWrite += Number(u.tokens?.cacheWrite) || 0;
    const model = u.model || 'unknown';
    modelCounts.set(model, (modelCounts.get(model) ?? 0) + 1);
  }
  tokens.total = tokens.input + tokens.output + tokens.cacheRead + tokens.cacheWrite;
  const totalMs = [...groups.values()].reduce((a, g) => a + g.ms, 0);

  const totals = {
    sessions: keptList.length,
    prompts: prompts.length,
    activeHours: round(totalMs / HOUR, 1),
    activeDays: 0, // filled below
    toolCalls: toolEvents.length,
    edits: editEvents.length,
    images: ofHumanKind('image').length,
    subagents: subagentEvents.length,
    subagentTokens,
    linesAdded: sumNullable(keptList, (s) => s.linesAdded),
    linesRemoved: sumNullable(keptList, (s) => s.linesRemoved),
    costUSD: (() => {
      const c = sumNullable(keptList, (s) => s.costUSD);
      return c === null ? null : round(c, 2);
    })(),
    tokens,
    cacheReadShare: tokens.total ? round(tokens.cacheRead / tokens.total, 3) : 0,
  };

  // 4. Agents.
  const agentIds = [
    ...new Set(
      agentsScanned
        ? [...agentsScanned]
        : [...keptList.map((s) => s.agent), ...evs.map((e) => e.agent)],
    ),
  ].filter(Boolean);
  const sessionsByAgent = countBy(keptList, (s) => s.agent);
  const promptsByAgent = countBy(prompts, (e) => e.agent);
  const agents = agentIds.map((id) => {
    const p = promptsByAgent.get(id) ?? 0;
    return {
      id,
      name: nameOf(id),
      sessions: sessionsByAgent.get(id) ?? 0,
      prompts: p,
      share: prompts.length ? round(p / prompts.length, 3) : 0,
    };
  });

  // 5. Projects (top 8 by prompts).
  const proj = new Map();
  for (const g of groups.values()) {
    const p = proj.get(g.project) ?? { name: g.project, sessions: 0, prompts: 0, ms: 0 };
    if (g.session) p.sessions++;
    p.prompts += g.prompts;
    p.ms += g.ms;
    proj.set(g.project, p);
  }
  const projects = [...proj.values()]
    .sort((a, b) => b.prompts - a.prompts || b.sessions - a.sessions || (a.name < b.name ? -1 : 1))
    .slice(0, 8)
    .map((p) => ({ name: p.name, sessions: p.sessions, prompts: p.prompts, activeHours: round(p.ms / HOUR, 1) }));

  // 6. Time distribution, days, range.
  const dayPrompts = new Map();
  const daySessions = new Map();
  const hours = new Array(24).fill(0);
  const weekdays = new Array(7).fill(0);
  let latestWin = null; // 00:00-05:59, by clock time
  let latestAny = null;
  for (const p of prompts) {
    const d = new Date(p.ts);
    const date = localDate(p.ts);
    dayPrompts.set(date, (dayPrompts.get(date) ?? 0) + 1);
    if (!daySessions.has(date)) daySessions.set(date, new Set());
    daySessions.get(date).add(keyOf(p.agent, p.session));
    hours[d.getHours()]++;
    weekdays[(d.getDay() + 6) % 7]++;

    const h = d.getHours();
    const clock = h * 60 + d.getMinutes();
    const rec = { clock, ts: p.ts, date, time: `${pad2(h)}:${pad2(d.getMinutes())}` };
    if (h < 6 && (!latestWin || clock > latestWin.clock || (clock === latestWin.clock && p.ts > latestWin.ts))) {
      latestWin = rec;
    }
    if (!latestAny || p.ts > latestAny.ts) latestAny = rec;
  }

  let minTs = Infinity;
  let maxTs = -Infinity;
  for (const e of humanEvs) {
    if (e.ts < minTs) minTs = e.ts;
    if (e.ts > maxTs) maxTs = e.ts;
  }
  if (!humanEvs.length) {
    for (const s of keptList) {
      if (Number.isFinite(s.start)) {
        minTs = Math.min(minTs, s.start);
        maxTs = Math.max(maxTs, s.start);
      }
    }
  }
  const today = localDate(Date.now());
  const startISO = Number.isFinite(minTs) ? localDate(minTs) : today;
  const endISO = Number.isFinite(maxTs) ? localDate(maxTs) : today;
  const rangeDays = Math.max(0, dayNumOf(endISO) - dayNumOf(startISO) + 1);

  const daily = [];
  for (let n = dayNumOf(startISO); n <= dayNumOf(endISO); n++) {
    const date = isoOfDayNum(n);
    daily.push({ date, prompts: dayPrompts.get(date) ?? 0 });
  }

  totals.activeDays = dayPrompts.size;

  let busiest = null;
  for (const row of daily) {
    if (!busiest || row.prompts > busiest.prompts) busiest = row;
  }
  const busiestDay =
    busiest && busiest.prompts > 0
      ? {
          date: busiest.date,
          weekday: weekdayOf(busiest.date),
          prompts: busiest.prompts,
          sessions: daySessions.get(busiest.date)?.size ?? 0,
          holiday: holidayName(busiest.date),
        }
      : { date: null, weekday: null, prompts: 0, sessions: 0, holiday: null };

  const latest = latestWin ?? latestAny;
  const latestPrompt = latest ? { time: latest.time, date: latest.date } : { time: null, date: null };

  let longest = null;
  for (const g of groups.values()) {
    if (!g.session) continue;
    const run = longestRun(g.ts);
    if (!run) continue;
    const minutes = Math.round(run.ms / MIN);
    const date = localDate(run.from);
    if (!longest || minutes > longest.minutes || (minutes === longest.minutes && date < longest.date)) {
      const prompts = (g.pts ?? []).filter((t) => t >= run.from && t <= run.to).length;
      longest = { minutes, prompts, date };
    }
  }
  const longestSession = longest ?? { minutes: 0, prompts: 0, date: null };

  const activeNums = [...dayPrompts.keys()].map(dayNumOf).sort((a, b) => a - b);
  let streak = 0;
  let run = 0;
  for (let i = 0; i < activeNums.length; i++) {
    run = i > 0 && activeNums[i] === activeNums[i - 1] + 1 ? run + 1 : 1;
    if (run > streak) streak = run;
  }

  // 7. Tools, files, models.
  const tools = topN(countBy(toolEvents, (e) => normalizeTool(e.tool)), 8).map(([name, count]) => ({ name, count }));
  const files = topN(countBy(editEvents.filter((e) => !isPrivateFileName(e.file)), (e) => baseName(e.file)), 8).map(([name, edits]) => ({ name, edits }));
  const models = [...modelCounts.entries()]
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
    .map(([name, c]) => ({ name, share: usageEvents.length ? round(c / usageEvents.length, 3) : 0 }));

  // 8. Text: review words (capitalised names), words, openers, typos, swears.
  // Pasted, code and log content is removed before tokenising (see stripPasted).
  const cleaned = prompts.map((p) => stripPasted(p.text));
  const tokenized = cleaned.map((c) => tokenize(c));

  const stat = new Map(); // lowercase word -> { total, cap, mid, surface }
  for (const toks of tokenized) {
    for (const t of toks) {
      if (!isCountable(t.word)) continue;
      let s = stat.get(t.word);
      if (!s) {
        s = { total: 0, cap: 0, mid: 0, surface: null };
        stat.set(t.word, s);
      }
      s.total++;
      if (t.capStyle) {
        s.cap++;
        if (!s.surface) s.surface = t.surface;
      }
      if (t.midSentence) s.mid++;
    }
  }
  // Capitalised in most uses, with at least one mid-sentence capital: likely a name or proper noun.
  const reviewMap = new Map();
  for (const [w, s] of stat) {
    if (!allowSet.has(w) && s.mid >= 1 && s.cap * 2 > s.total) reviewMap.set(w, s.surface ?? w);
  }
  const reviewSet = new Set(reviewMap.keys());
  const reviewWords = [...reviewMap.entries()]
    .sort((a, b) => (stat.get(b[0]).total - stat.get(a[0]).total) || (a[0] < b[0] ? -1 : 1))
    .slice(0, 25)
    .map(([, surface]) => surface);

  const allCounts = new Map(); // every non-swear token, for typo detection
  let swears = 0;
  for (const toks of tokenized) {
    for (const t of toks) {
      if (isSwear(t.word)) {
        swears++;
        continue;
      }
      allCounts.set(t.word, (allCounts.get(t.word) ?? 0) + 1);
    }
  }
  const typoMap = findTypos(allCounts, reviewSet);
  const typoWords = new Set(typoMap.keys());
  const isWordOk = (w) => isCountable(w) && !reviewSet.has(w) && !typoWords.has(w) && !isGenericMisspelling(w);

  const wordCounts = new Map();
  for (const toks of tokenized) {
    for (const t of toks) {
      if (isWordOk(t.word)) wordCounts.set(t.word, (wordCounts.get(t.word) ?? 0) + 1);
    }
  }
  const words = topN(wordCounts, 25).map(([word, count]) => ({ word, count }));

  const typos = [...typoMap.entries()]
    .map(([typo, v]) => ({ typo, fix: v.fix, count: v.count }))
    .sort((a, b) => b.count - a.count || (a.typo < b.typo ? -1 : 1))
    .slice(0, 8);

  const openerCounts = new Map();
  for (const toks of tokenized) {
    const first = toks.find((t) => isOpenerWord(t.word) && !reviewSet.has(t.word) && !typoWords.has(t.word) && !isGenericMisspelling(t.word));
    if (first) openerCounts.set(first.word, (openerCounts.get(first.word) ?? 0) + 1);
  }
  const openers = topN(openerCounts, 5).map(([word, count]) => ({ word, count }));

  // 9. Pushback, politeness, caps, prompt length (all computed from raw text, never emitted).
  let noCount = 0;
  let dontCount = 0;
  let pleaseCount = 0;
  let thanksCount = 0;
  let sorryCount = 0;
  let capsPrompts = 0;
  const wordsPerPrompt = [];
  let longestWords = 0;
  let oneWord = 0;
  const oneWordCounts = new Map();
  for (let idx = 0; idx < prompts.length; idx++) {
    const text = cleaned[idx];
    const originalLen = String(prompts[idx].text ?? '').trim().length;
    const norm = text.replace(/[‘’]/g, "'").trim().toLowerCase().replace(/^[^a-z']+/, '');
    const first = (norm.match(/^[a-z']+/) ?? [''])[0];
    if (['no', 'nope', 'nah'].includes(first)) noCount++;
    if (["don't", 'dont', 'stop'].includes(first) || /^do not\b/.test(norm)) dontCount++;

    if (/\bplease\b/i.test(text)) pleaseCount++;
    if (/\b(thanks|thank you|thx)\b/i.test(text)) thanksCount++;
    if (/\bsorry\b/i.test(text)) sorryCount++;
    if ((text.match(/\b[A-Z]{3,}\b/g) ?? []).length >= 3) capsPrompts++;

    const raws = text.split(/\s+/).filter((w) => /\p{L}/u.test(w));
    wordsPerPrompt.push(raws.length);
    // Longest prompt: only prompts whose stripped text is still >= 80% of the original (mostly typed prose).
    if (originalLen > 0 && text.trim().length >= 0.8 * originalLen && raws.length < PASTED_DOC_WORDS) longestWords = Math.max(longestWords, raws.length);
    if (raws.length === 1) {
      oneWord++;
      const toks = tokenize(text);
      if (toks.length === 1 && !toks[0].capStyle) {
        const w = toks[0].word;
        if (w.length >= 3 && w.length <= 20 && !reviewSet.has(w) && !SWEARS.has(w)) {
          oneWordCounts.set(w, (oneWordCounts.get(w) ?? 0) + 1);
        }
      }
    }
  }
  const topOneWord = topN(oneWordCounts, 1)[0]?.[0] ?? null;
  const interrupts = ofKind('interrupt').length;
  const rejections = ofKind('reject').length;
  const pushbackTotal = noCount + dontCount + interrupts + rejections;

  const pushback = {
    no: noCount,
    dont: dontCount,
    interrupts,
    rejections,
    total: pushbackTotal,
    perHundredPrompts: prompts.length ? round((pushbackTotal / prompts.length) * 100, 1) : 0,
  };

  // 10. Assemble.
  return {
    version: 1,
    generatedAt: new Date().toISOString(),
    range: { start: startISO, end: endISO, days: rangeDays },
    agents,
    totals,
    automation,
    projects,
    hours,
    weekdays,
    daily,
    busiestDay,
    latestPrompt,
    longestSession,
    streak: { days: streak },
    tools,
    files,
    models,
    words,
    typos,
    openers,
    pushback,
    politeness: { please: pleaseCount, thanks: thanksCount, sorry: sorryCount },
    caps: { prompts: capsPrompts },
    swears,
    prompt: {
      avgWords: median(wordsPerPrompt), // median words per human prompt, after pasted content is stripped
      longestWords,
      oneWord,
      topOneWord,
    },
    review: { words: reviewWords },
    meta: {
      agentsScanned: agentIds,
      sessionsSkippedAutomated: skippedAutomated,
      projectsExcluded: excludedCount,
      notes: [...notes].map(String),
    },
  };
}

// Exposed for tests.
export const _internal = { STOPWORDS, FILLER, activeMs };
