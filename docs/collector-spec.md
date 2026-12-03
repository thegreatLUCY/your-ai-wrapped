# Collector spec (v1)

The collector reads local AI-agent logs and writes ONE aggregated `stats.json`.
It is the only code that touches raw logs. Privacy rules below are hard requirements.

Runtime: Node >= 22.15 (zstd for Codex logs), ES modules (`.mjs`), **zero npm dependencies** (use `node:fs`,
`node:path`, `node:os`, `node:readline`, `node:sqlite`). Must work on macOS, Linux, Windows
(use `os.homedir()` and `path.join`, never hard-coded `/`).

## Layout

```
collector/
  cli.mjs              # entry: `your-ai-wrapped detect|collect|check|open|render|demo`
  payload.mjs          # stats + story -> URL fragment (#d=..., deflate-raw + base64url, never sent anywhere)
  serve.mjs            # tiny static server on 127.0.0.1 for open/render
  render.mjs           # headless Chrome/Edge/Brave over CDP -> MP4 (the player's own exporter)
  adapters/
    claude-code.mjs    # export { id, name, detect(), collect(opts) }
    codex.mjs
    opencode.mjs
  aggregate.mjs        # events -> stats.json (pure function, no I/O)
  text.mjs             # tokenising, stopwords, BORING list, typo detection, privacy filters, pasted-content stripping
  projects.mjs         # project naming: home dir -> "home"; machine-generated checkouts -> parent repo or "worktree"
  holidays.mjs         # holidayName(dateISO) -> string|null
```

## Adapter contract

```js
export const id = 'claude-code';          // 'codex' | 'opencode'
export const name = 'Claude Code';
export async function detect() {           // cheap; never throws
  return { found: boolean, sessions: number /* rough count */, where: 'short human label, e.g. ~/.claude/projects' };
}
export async function collect({ since /* Date|null */, exclude /* Set<string> of project basenames, lowercased */ }) {
  return { sessions: Session[], events: Event[], notes: string[] };
}
```

Session:
```js
{ agent, id, project /* basename of cwd, e.g. "my-app" */, start /* ms epoch */, end, automated /* bool */, costUSD /* number|null, only if the log itself records it */, linesAdded /* number|null */, linesRemoved /* number|null */ }
```

Event (one object per thing that happened; `ts` = ms epoch):
```js
{ agent, session, project, ts, kind, ...fields }
kind 'prompt'    -> { text }            // ONLY text the human typed. Kept in memory, never written out.
kind 'tool'      -> { tool }            // tool name, e.g. "Edit", "Bash", "shell", "apply_patch"
kind 'edit'      -> { file }            // basename only, e.g. "index.ts"; one per file edit/write
kind 'usage'     -> { model, tokens: { input, output, cacheRead, cacheWrite } }
kind 'interrupt' -> {}                  // user interrupted the agent mid-turn
kind 'reject'    -> {}                  // user rejected/denied a tool call
kind 'image'     -> {}                  // user pasted/attached an image
kind 'subagent'  -> {}                  // one per distinct sub-agent run (a subagents/*.jsonl file, or a sidechain agent id)
```

`sub: true` (optional, omitted otherwise) marks work done by a sub-agent / sidechain rather than the
human. Sub events carry the parent session id and project. An adapter emits ONLY `tool`, `edit`,
`usage` and `subagent` events with `sub: true`; never `prompt`, `interrupt`, `reject` or `image`.
The `subagent` event is always `sub: true` and is counted in `totals.subagents`.

Rules for every adapter:
- Count ONLY prompts a human typed. Skip: tool results, sub-agent (`sub: true`) user entries, meta entries,
  system-injected text (anything starting with `<command-`, `<local-command`, `<system-reminder`,
  `<user-prompt-submit-hook`, `Caveat:`, compaction summaries, "This session is being continued"),
  slash-command wrappers, empty strings.
- De-duplicate (logs repeat entries across resumes/compactions): by entry uuid, and for usage by message/request id.
- `automated: true` for sessions that are clearly not interactive (SDK / headless / `-p` print mode /
  exec mode, or > 50 prompts all identical; OpenCode: a session_v2/session column that records run / headless / exec mode,
  checked by column name and value only). Aggregation drops automated sessions from every stat except `automation`.
  Burst rule (agent-agnostic, in aggregate.mjs): a session with <= 2 human prompts is also automated when it is part of
  a burst of >= 15 such tiny sessions in the same project starting within any 60-minute window, or of >= 30 such
  sessions in any projects within any 60-minute window (scripts that fan out across folders).
- Project names: an adapter sets `project` with `projectName(cwd)` (projects.mjs). A basename equal to the home directory's
  basename becomes `home`. A machine-generated basename (`agent-<hex>` or a 12+ char hex run) folds into the repo that owns
  the worktree directory (`<repo>/.claude/worktrees/<id>`), otherwise becomes `worktree`.
- Sub-agent work (sidechain entries, nested `<session>/subagents/*.jsonl`) is emitted with `sub: true` as
  described above, attributed to the parent session. Usage is de-duplicated by message id across parent and sub-agent files.
- Respect `exclude`: drop every session/event whose project basename (lowercased) is in the set.
- Respect `since`.
- Never throw on a bad line: skip it and count it in a note.
- Stream large files line by line (`readline`); some logs are hundreds of MB.
- Open SQLite **read-only** (`new DatabaseSync(path, { readOnly: true })`). The DB may be in WAL mode and in use.

## stats.json (output of aggregate.mjs)

```jsonc
{
  "version": 1,
  "generatedAt": "ISO",
  "range": { "start": "YYYY-MM-DD", "end": "YYYY-MM-DD", "days": 31 },   // REAL first/last non-sub event dates
  "agents": [ { "id": "claude-code", "name": "Claude Code", "sessions": 0, "prompts": 0, "share": 0.68 } ],
  "totals": {
    "sessions": 0, "prompts": 0, "activeHours": 0.0, "activeDays": 0, "toolCalls": 0, "edits": 0,
    "images": 0, "linesAdded": null, "linesRemoved": null, "costUSD": null,
    "subagents": 0,                 // count of `subagent` events (all sub-agent runs, not sessions)
    "subagentTokens": 0,            // token total of `usage` events with sub: true
    "tokens": { "input": 0, "output": 0, "cacheRead": 0, "cacheWrite": 0, "total": 0 },
    "cacheReadShare": 0.0
  },
  "automation": { "sessions": 0, "tokens": 0, "toolCalls": 0 },   // automated sessions only: count, token total, tool-call count

  "projects": [ { "name": "my-app", "sessions": 0, "prompts": 0, "activeHours": 0.0 } ],   // top 8 by prompts
  "hours": [24 ints],              // prompts by local hour 0..23
  "weekdays": [7 ints],            // prompts by local weekday, index 0 = Monday
  "daily": [ { "date": "YYYY-MM-DD", "prompts": 0 } ],   // every day in range, zeros included
  "busiestDay": { "date": "YYYY-MM-DD", "weekday": "Tuesday", "prompts": 0, "sessions": 0, "holiday": null },
  "latestPrompt": { "time": "03:42", "date": "YYYY-MM-DD" },     // latest local clock time between 00:00-05:59, else latest overall
  "longestSession": { "minutes": 0, "prompts": 0, "date": "YYYY-MM-DD" }, // longest unbroken stretch: no gap > 15 min
  "streak": { "days": 0 },          // longest run of consecutive active days
  "tools": [ { "name": "Edit", "count": 0 } ],            // top 8
  "files": [ { "name": "index.ts", "edits": 0 } ],        // top 8, basenames only
  "models": [ { "name": "claude-opus-5-5", "share": 0.9 } ],
  "words": [ { "word": "component", "count": 0 } ],       // top 25 after stopwords + privacy filter
  "typos": [ { "typo": "teh", "fix": "the", "count": 0 } ],  // top 8
  "openers": [ { "word": "fix", "count": 0 } ],           // most common first word of a prompt, top 5
  "pushback": { "no": 0, "dont": 0, "interrupts": 0, "rejections": 0, "total": 0, "perHundredPrompts": 0.0 },
  "politeness": { "please": 0, "thanks": 0, "sorry": 0 },
  "caps": { "prompts": 0 },        // prompts with >= 3 ALL-CAPS words of >= 3 letters
  "swears": 0,                      // count only, never the words
  "prompt": { "avgWords": 0.0, "longestWords": 0, "oneWord": 0, "topOneWord": "continue" },
  "review": { "words": ["Sarah"] }, // borderline words for the human to approve (likely names / proper nouns)
  "meta": { "agentsScanned": ["claude-code"], "sessionsSkippedAutomated": 0, "projectsExcluded": 0, "notes": [] }
}
```

Definitions:
- **Tool names**: merged across agents before counting: Bash/bash/shell/exec/exec_command/local_shell_call/run_command -> "Shell";
  read/Read/read_file/view -> "Read"; edit/Edit/MultiEdit/str_replace -> "Edit"; write/Write/create_file -> "Write"; apply_patch -> "Patch";
  grep/Grep/search/rg -> "Search"; glob/Glob/list/ls -> "List"; webfetch/WebFetch/fetch -> "Web fetch"; websearch/WebSearch/web_search -> "Web search";
  Task/Agent/subagent/spawn_agent -> "Sub-agent"; js -> "JavaScript". Other names are kept as they are.
- **prompt.avgWords**: MEDIAN words per human prompt (after pasted content is stripped; a prompt that is only pasted content counts as 0).
  **prompt.longestWords**: the largest word count over prompts whose stripped text is still >= 80% of the original length (mostly typed prose),
  and under 2000 words (longer prompts are pasted documents).
- **Human vs. work stats**: events with `sub: true` are excluded from all human stats (prompts, hours,
  weekdays, daily, busiestDay, latestPrompt, longestSession, streak, activeHours, activeDays, words, typos,
  openers, pushback, politeness, caps, swears, prompt.*). They are included in work stats: totals.toolCalls,
  totals.edits, totals.tokens, cacheReadShare, tools, files, models.
- **automation**: automated sessions contribute only to this block; `tokens` is their usage total, `toolCalls` their tool-call count.
- **activeHours**: per session, sort its non-sub event timestamps; sum gaps between consecutive events, counting any gap > 15 min as 0; add 1 min per session. A session with only sub events adds 0. Sum across sessions.
- **activeDays**: distinct local dates with >= 1 prompt.
- All dates/hours use the machine's local time zone.
- `share` in agents = that agent's prompts / total prompts.
- Pushback: `no` = prompts whose first word is "no"/"nope"/"nah"; `dont` = first word "don't"/"dont"/"do not"/"stop"; plus interrupts and rejections. perHundredPrompts = total / prompts * 100, 1 decimal.
- Typos: a word W (>= 4 letters) is a fuzzy typo of V if Damerau-Levenshtein(W,V) == 1 and V occurs >= 5x as often as W in the user's own prompts. W must NOT be a real word, and V MUST be a real word. "Real word" (`isRealWord`): in the system dictionary (`/usr/share/dict/words`, loaded once; skipped when absent, e.g. Windows), or in the built-in lists (stopwords, filler, BORING, COMMON, a few tech terms), or a real word once a simple inflection is stripped (s, es, ies, ed, d, ing, ly, er, est, 's; doubled consonants undone). Curated misspellings (~150, `teh`->`the`, `recieve`->`receive`, ...) are always valid and need no real-word check. Every typo must occur >= 3 times. Rank by count.
- BORING: about 600 very common English words and generic developer words (file, folder, run, test, code, use, add, check, read, write, line, list, work, current, new, real, text, user, image, app, model, make, change, update, error, issue, thing, way, time, want, need, like, look, see, try, think, also, good, now, etc). They are excluded from `words` and name review. `openers` use a much smaller exclusion (`OPENER_STOP`: stopwords except "why", "now", "no", plus a few starters), so "continue", "fix", "why", "now", "no" stay eligible. Technology names are never in BORING.
- Misspellings of generic words (one edit from a stopword, filler or BORING word, and not a real word) are dropped from `words` and `openers`, e.g. "somthing".

## Privacy filters (text.mjs) — HARD RULES

stats.json must contain no raw prompt text. Allowed text: single words, the 'openers', typo pairs, project basenames, file basenames, tool and model names.
A word is dropped from `words`, `openers`, `typos` if it: contains a digit, `@`, `/`, `\`, `.`, `:`, `_`, `=`; looks like a URL, email, path, hash, UUID, API key or env var; is shorter than 3 or longer than 20 chars; is a stopword (bundle ~400 English stopwords + filler like "please", "can", "make", "also", "just", "like", "need", "want"); or is a swear word (counted in `swears` only).
Capitalised-in-most-uses words that are not at sentence start go to `review.words` (possible names) and are excluded from `words` until approved via `--allow word1,word2`.
No absolute paths, no usernames, no hostnames, no emails anywhere in the output. Project names are cwd basenames only.
Always dropped from every token list: the OS account name (`os.userInfo().username`), the host name parts (`os.hostname()`),
and every path segment of `os.homedir()` (lowercased). File basenames whose stem is the account name or a host name part are dropped.

Pasted content is removed before any word, opener, typo or prompt-length statistic: `<pasted_content ...>...</pasted_content>`
(and similar `pasted*`, `terminal*`, `command-output`, `tool-output`, `code-block` tags), fenced code blocks, and lines that
look like code or logs: >= 20% symbols (anything that is not a letter, digit, whitespace or `.,!?'"`), shell or log markers
(`$ `, `>`, `{`, `}`, `<`, `[INFO]`-style levels), `drwxr-xr-x` permission strings, timestamps, and stack frames
(`at fn (file:12:3)`). A stack-frame-like line must start with a letter after `at`, so prose such as "at 10:30" stays.

## CLI

```
node collector/cli.mjs detect                      # prints JSON: [{id,name,found,sessions,where}]
node collector/cli.mjs collect [--agents a,b] [--exclude p1,p2] [--since YYYY-MM-DD] [--allow w1,w2] [--out stats.json]
node collector/cli.mjs check --story story.json [--data stats.json]   # validates ids, captions, lyrics; flags unknown numbers
node collector/cli.mjs open [--data stats.json] [--story story.json] [--tone --look --music]
node collector/cli.mjs render [--data stats.json] [--story story.json] [--out my-ai-wrapped.mp4] [--fps 30]
node collector/cli.mjs demo [--persona night-owl|early-bird|speedrunner|shipper] [--render FILE.mp4]
```
`collect` defaults to all found agents combined. It prints a short human summary to stderr and writes the JSON.
