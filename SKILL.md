---
name: your-ai-wrapped
description: Make the user's "AI Wrapped" - a Spotify-Wrapped-style animated recap (and MP4 video) of their year with AI coding agents (Claude Code, Codex, OpenCode), built from their local logs. Use when the user asks for their AI wrapped, agent wrapped, coding year in review, or usage recap video.
---

# Your AI Wrapped

You are making the user's AI Wrapped: a ~90 second animated story of their year with AI coding
agents, exported as an MP4 they can post. Everything runs on their machine. Never upload their
logs or stats anywhere, and never invent a number: every number on screen must come from
`stats.json`.

## 0. Setup

Needs Node.js >= 22.15 (`node -v`). If it is missing or older, tell the user to install the
current LTS from nodejs.org and stop.

Run every command as `npx -y your-ai-wrapped <command>` (no install needed). If you are inside a
clone of this repo, `node collector/cli.mjs <command>` is the same thing. There is no `wrapped`
binary: below, `wrapped <command>` is shorthand for `npx -y your-ai-wrapped <command>`.

## 1. Look before you ask

Run `wrapped detect`. It prints which agents have logs on this machine (Claude Code, Codex,
OpenCode) and roughly how many log files each has. `collect` later counts fewer sessions: it drops
automated runs, empty sessions and duplicates. That is expected.

## 2. Ask the user ONE message with these questions

1. **Tone**: roast (funny, a bit mean), wholesome, or flex?
2. **Agents**: we found <list>. Combine them all into one wrapped (recommended), or only some?
3. **Anything to leave out?** Project names they don't want shown (client work, secret repos).
4. **Video or interactive?** Do they want the MP4 file directly, or to watch it in the browser first?
5. **Theme song?** A sung theme song about their year (free, adds ~2 min; only the lyrics you write
   are sent to a song service, never stats or chats) or instrumental music?

Wait for the answer. If the user already answered these (or said they are away and gave defaults),
don't ask again: use their answers, skip the review questions in step 3, and keep the defaults
(no `--allow`).

## 3. Collect

```bash
wrapped collect --agents <ids> --exclude "<project1>,<project2>" --out stats.json
```

This takes up to about 2 minutes on big histories. Notes about skipped unreadable lines or merged
duplicate files are normal. It prints a summary including a `review` list: capitalised words that
might be names of people, places or companies, held back until approved. **Show the user that list** and ask which
(if any) may appear. Re-run with `--allow word1,word2` if they approve some. Also show them the
top projects, files and words from `stats.json` and ask "anything here you'd rather hide?" If
yes, re-run with `--exclude`.

Tell them the real date range (`range.start` to `range.end`, across all agents combined). Logs
only go back as far as each tool keeps them (Claude Code keeps 30 days by default; they can raise
`cleanupPeriodDays` in `~/.claude/settings.json` for next year).

**stats.json cheat sheet** (the fields captions usually use):

| Field | Meaning |
|---|---|
| `totals.prompts`, `totals.sessions` | messages the user typed; sessions with at least one |
| `totals.activeHours`, `totals.activeDays` | hours/days with activity |
| `totals.tokens.total`, `totals.cacheReadShare` | tokens processed; share (0-1) read from cache |
| `totals.toolCalls`, `totals.edits`, `totals.subagents` | agent work, incl. sub-agents |
| `hours[0..23]`, `weekdays[0..6]` | prompts per hour of day / weekday (0 = Monday) |
| `busiestDay` | `{date, weekday, prompts, sessions, holiday}` |
| `latestPrompt` | `{time: "03:12", date}`: a clock time, not a count |
| `longestSession` | `{minutes, prompts, date}`: longest unbroken stretch (no break over 15 min), in minutes; convert for captions (553 -> "9h 13m") |
| `streak.days` | longest run of consecutive active days |
| `projects`, `files`, `tools` | top lists: `{name, sessions, prompts}`, `{name, edits}`, `{name, count}` |
| `words`, `typos` | `{word, count}`, `{typo, fix, count}` |
| `pushback.total`, `politeness.please` | times they said no/stop; times they said please |
| `agents` | per agent `{id, prompts, sessions, share}` |
The personality (night owl, shipper...) is not in stats.json: the player picks it from these
numbers. `wrapped check` prints which one it picked.

## 4. Write the captions (this is where you shine)

Create `story.json` next to `stats.json`:

```json
{
  "tone": "roast",
  "captions": {
    "intro": "...", "range": "...", "prompts": "...", "hours": "...", "agents": "...",
    "project": "...", "clock": "...", "busiest": "...", "marathon": "...", "tools": "...",
    "files": "...", "tokens": "...", "subagents": "...", "words": "...", "typos": "...",
    "pushback": "...", "teaser": "..."
  },
  "songMood": "night-drive",
  "lyrics": "optional: theme song lyrics, see below"
}
```

Rules for every caption:
- One idea, one dry line, at most ~90 characters. The slide already shows the big number, so the
  caption adds a comparison, a reaction or a joke.
- Wrap the 1-3 key words in `*asterisks*`: they get a highlighter mark.
- Only use numbers that are in `stats.json`, or simple maths on them (per day, x workdays,
  x War and Peace at ~780k tokens each). Never make up facts about the user. Before saving, go
  through each caption and name the field it comes from; if you can't, rewrite it.
- Match the tone they chose. Roast = affectionate teasing, never cruel about the person.
- No raw prompt text, no file paths, no people's names. Single words from `words`/`typos` are fine.
- Skip a key to use the built-in caption. The slide ids are listed above; `intro` and `teaser`
  are the hook and the "one more thing" line before the personality reveal.

Optional: `"personality": "<id>"` to override the detected personality. Ids: night-owl,
early-bird, polite, drill-sergeant, delegator, token-whale, marathoner, speedrunner, novelist,
weekend-warrior, polyglot, shipper. Only override if the data clearly supports another one.

**Theme song lyrics** (write them whenever the user wants vocals: lyrics built from their real numbers
sound far better than the template).
You write the words; the music style is fixed and tested, so you only pick a mood:
`"songMood": "warm-house" | "glossy-pop" | "night-drive" | "cheeky-funk" | "lofi-rap"`.
If you skip `lyrics`, a solid built-in template is used. If you write them, they MUST pass these
rules or the player silently falls back to the template:

- You never set any timing. After the song is made, the player re-times the slides to it: the first
  sung line lands on the Prompts slide, the final chorus carries the personality reveal and the
  outro plays over the summary card. Keep this shape so the song comes out the right length
  (about 80-100 seconds):
- Structure: `[Verse]` (4 lines), `[Chorus]` (4 lines), `[Verse]` (4 lines), `[Chorus]` (repeat), `[Outro]` (1 line). About 17 sung lines (12-22 allowed), max 1100 characters. No bridge: longer lyrics make a song longer than the video.
- Every line 5-14 syllables, simple words, end-rhymes in pairs (AABB). Sing-able, not clever.
- **No digits.** Round and spell numbers out: 12,480 -> "twelve thousand", 2,276 -> "twenty-three hundred", 23.1B -> "twenty-three billion", 10 PM -> "ten p.m.".
- No links, handles, hashtags, markdown, code, file paths, people's names or swear words.
- Use 3-5 real facts from `stats.json` (prompts, peak hour, top project, top word, a typo, personality). The chorus must name their personality and the phrase "AI Wrapped".

Example (for a night owl; this passes the checker):
```text
[Verse]
Twelve thousand prompts and the ten p.m. glow
Moonlight API on my mind, never letting go
I said component a thousand ways, yeah I know
Typed teh for the and it still said go
[Chorus]
This is my year with the machines
Twelve hundred hours chasing a thousand dreams
They call me the Night Owl, yeah that's me
This is my AI Wrapped, can you see
[Verse]
Twenty-three hundred times I told it no
Said please twelve hundred times, nice and slow
Ten p.m. again and the screen still bright
One more prompt and then goodnight
[Chorus]
This is my year with the machines
Twelve hundred hours chasing a thousand dreams
They call me the Night Owl, yeah that's me
This is my AI Wrapped, can you see
[Outro]
Twenty-three billion tokens later, here we are
```
Always run `wrapped check --story story.json --data stats.json` before opening or rendering. It
checks every id, caption and the lyrics, and flags caption numbers it can't find in stats.json.
Fix every problem; for each `note`, confirm the number really is maths on a stat or rewrite it.

## 5. Show it / render it

- Watch in the browser: `wrapped open --data stats.json --story story.json`
  (opens a local page; tap to advance, Remix for a different look, Export MP4 to save the video,
  and optional buttons for a theme song with vocals and an AI aura portrait).
- Straight to video: `wrapped render --data stats.json --story story.json --out my-ai-wrapped.mp4`
  (uses their installed Chrome/Edge headlessly; 1080x1920, H.264 + AAC, ~1-2 min to render).
  Add `--song vocals` if they want the sung theme song: it makes the song (~2 min), re-times the
  slides to the vocals, and saves `my-ai-wrapped.song.mp3` next to the video. Re-rendering after a
  caption fix reuses that song for free; changing the lyrics or stats makes a new one. If the song
  service is unavailable, the command says so: re-run without `--song` for the instrumental.

Then tell the user where the file is and suggest:
"Post it with #YourAIWrapped. People will ask how - the link is on the last frame."

## 6. Changes after the first video

When the user wants something different, change only what they asked for and re-run only what that
needs. Work in the same folder and re-use the same `render` command. **Never re-run `collect`** unless
the change is about what gets collected. A re-render takes ~30 s and reuses the saved theme song
(`*.song.mp3`) whenever the lyrics are unchanged, even if you render to a new file name.

| They ask for | Do this | Time | New song? |
|---|---|---|---|
| Reword or fix a caption | edit `captions.<id>` in story.json | ~30 s | no |
| Drop a slide ("no typos slide") | add `"hide": ["typos"]` to story.json. Any slide except intro, prompts, teaser, personality, summary. Hiding `project` or `words` also swaps that cell on the summary card | ~30 s | no |
| Hide a project or word that shows | `collect` again with `--exclude "<name>"`, then render | ~2 min | no, unless the lyrics mention it (then fix the line: new song) |
| Show a held-back word (from `review`) | `collect` again with `--allow word` | ~2 min | no |
| Different colours / style | `"look": "paper" \| "midnight" \| "riso"` | ~30 s | no, if `songMood` is set; without it the look picks the song style, so set `songMood` to keep their song |
| Different instrumental music | `"music": "<id>"` (see `check` for ids) | ~30 s | n/a |
| Different tone | rewrite the captions in the new tone and set `"tone"` | ~30 s | no |
| Different personality | `"personality": "<id>"` (only if the data supports it). If the lyrics name the old one, update that line | ~30 s | only if lyrics change |
| Change the lyrics or song style | edit `lyrics` / `songMood` | ~2.5 min | **yes** |
| Vocals -> instrumental | render without `--song` | ~30 s | n/a |
| Instrumental -> vocals | write `lyrics`, render with `--song vocals` | ~2.5 min | **yes** |

After every change run `wrapped check --story story.json --data stats.json`, then render. `check`
points at the line of a broken story.json (a trailing comma, curly quotes) and names misspelt keys
or ids; fix what it reports. If the user edited story.json themselves, run `check` before rendering.
The player never breaks on a bad value (an unknown look or music falls back to the default), but a
value it ignores is a change the user won't see, so don't skip `check`.
Each person gets about two free songs from the song service. Before making a new song, tell the user
it uses one of them; if the service refuses ("limit" or "paused"), offer the instrumental version.

## Privacy promises (keep them)

- Never read the user's prompts into your reply beyond the single words already in `stats.json`.
- Never send `stats.json`, logs, or captions to any web service. The only optional network calls are
  the theme song (only the lyrics, when the user chose vocals) and the aura button in the player.
- Delete nothing. Write only `stats.json` / `story.json` / the MP4 in the current folder (your own
  log files of command output are fine).
