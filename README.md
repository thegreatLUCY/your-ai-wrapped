<div align="center">

<img src="docs/media/hero.webp" alt="Summary cards from four demo AI Wrapped videos" width="100%">

# Your AI Wrapped

**Your year with AI coding agents, wrapped.**<br>
A cinematic, Spotify-Wrapped-style video made from your own Claude Code, Codex and OpenCode history.<br>
Built on your machine. Nothing uploaded. Ready to post.

[**▶ Watch the demos**](https://thegreatlucy.github.io/your-ai-wrapped/) &nbsp;·&nbsp; [**Try the live player**](https://thegreatlucy.github.io/your-ai-wrapped/player/?demo=night-owl) &nbsp;·&nbsp; [**Make yours**](#make-yours-in-one-line)

<sub>Works with</sub><br>
<img alt="Claude Code" src="https://img.shields.io/badge/Claude_Code-1b1915?style=flat-square"> <img alt="Codex" src="https://img.shields.io/badge/Codex-1b1915?style=flat-square"> <img alt="OpenCode" src="https://img.shields.io/badge/OpenCode-1b1915?style=flat-square"> <img alt="100% local" src="https://img.shields.io/badge/100%25-local-FF8A5C?style=flat-square"> <img alt="npm" src="https://img.shields.io/npm/v/your-ai-wrapped?style=flat-square&color=6E8BFF">

</div>

---

## Make yours in one line

Paste this into **Claude Code, Codex, OpenCode, Cursor, Gemini CLI** or any coding agent:

```text
Make my AI Wrapped using github.com/thegreatLUCY/your-ai-wrapped
```

Your agent reads [`SKILL.md`](SKILL.md), asks you four quick questions (tone, which agents, anything to hide, video or browser), shows you the stats before using them, writes your captions, and hands you an MP4.

<details>
<summary><b>No agent? Use the terminal</b></summary>

```bash
npx your-ai-wrapped          # reads your logs, writes stats.json
npx your-ai-wrapped open     # watch it in your browser (Remix, Export MP4)
npx your-ai-wrapped render   # straight to my-ai-wrapped.mp4
```

Needs Node.js 22.15+ and Chrome, Edge or Safari 26+ for the video export.
</details>

<details>
<summary><b>Install it as a skill</b></summary>

```bash
npx skills add thegreatLUCY/your-ai-wrapped
```

Then just say *"make my AI wrapped"*.
</details>

---

## Four people, four very different years

These are **made-up developers** with fake data. Yours will look different, because your data picks the look, the music, the slides and your personality.

| | | | |
|:---:|:---:|:---:|:---:|
| <a href="https://thegreatlucy.github.io/your-ai-wrapped/#night-owl"><img src="docs/media/night-owl.gif" width="200"></a> | <a href="https://thegreatlucy.github.io/your-ai-wrapped/#speedrunner"><img src="docs/media/speedrunner.gif" width="200"></a> | <a href="https://thegreatlucy.github.io/your-ai-wrapped/#early-bird"><img src="docs/media/early-bird.gif" width="200"></a> | <a href="https://thegreatlucy.github.io/your-ai-wrapped/#shipper"><img src="docs/media/shipper.gif" width="200"></a> |
| **The Night Owl**<br><sub>Midnight look · 🎤 theme song with vocals</sub> | **The Speedrunner**<br><sub>Riso look · 🎤 theme song with vocals</sub> | **The Diplomat**<br><sub>Paper look · instrumental</sub> | **The Shipper**<br><sub>Midnight look · instrumental</sub> |

<sub>Click any one to watch it with sound. The vocal versions sing lyrics written from that person's real stats.</sub>

---

## What's in your Wrapped

About 90 seconds and up to 19 slides. Each slide has one big number and one dry caption, with a short teaser before each big reveal:

`the hook` → `how far back your logs go` → `how many prompts you sent` → `hours together` → `your agents' share` → `your #1 project` → `your peak hour (a 24-hour clock)` → `your busiest day (holidays included)` → `longest session & streak` → `what your agents did` → `most-edited files` → `tokens & cache` → `sub-agents hired` → `your words of the year` → `typo hall of fame` → `times you pushed back (and said please)` → `one more thing…` → **`your AI personality`** → `summary card`

**12 personalities**, each earned by a real number: The Night Owl · The Early Bird · The Diplomat · The Drill Sergeant · The Delegator · The Token Whale · The Marathoner · The Speedrunner · The Novelist · The Weekend Warrior · The Polyglot · The Shipper.

**3 looks**, chosen from your data (hit **Remix** for another): *Warm paper* · *Midnight cinema* · *Riso print*.

Every frame is drawn live: a WebGL background that bends toward your cursor and ripples when you tap, an ink-bloom transition between slides, numbers that roll like an odometer, highlighter strokes, film grain, and cuts timed to the music.

---

## Privacy

> **This project collects nothing.** No analytics, no account, and no server ever sees your logs or stats.

- Your logs are read **on your machine** by a small zero-dependency script you can read in five minutes ([`collector/`](collector/)).
- The only things that ever end up in the video are counts, dates, single words, project folder names and file names. You approve them before anything is made. No prompt text, no paths, no emails.
- Your coding agent sees the summary stats while it writes your captions, just like it sees everything else you work on with it.
- The optional ✨ **theme song** and ✨ **aura portrait** buttons are off unless you click them. They send only the song lyrics (or your personality type) to an AI music/image service, through a capped proxy ([`worker/`](worker/), open source) that logs and stores nothing.

---

## FAQ

<details><summary><b>Why does my Wrapped only cover the last month?</b></summary>

Claude Code deletes logs older than 30 days by default. Codex and OpenCode keep more. To keep a whole year for next time, add `"cleanupPeriodDays": 400` to `~/.claude/settings.json`.
</details>

<details><summary><b>I use several agents. Do I need several videos?</b></summary>

No. It finds every agent on your machine and combines them into one Wrapped by default, with a slide showing how you split your time between them.
</details>

<details><summary><b>Are sub-agents and automated runs counted?</b></summary>

Your stats (prompts, hours, words, typos) count only what you typed. Work your agents did on your behalf, including sub-agents, counts toward tools, edits and tokens. Scheduled or headless runs are left out of your hours.
</details>

<details><summary><b>The export button is greyed out</b></summary>

Video export uses your browser's built-in encoder. Use Chrome, Edge or Safari 26+. Firefox can play your Wrapped but can't export the MP4 yet. Or run `npx your-ai-wrapped render`.
</details>

---

<div align="center">

**Post yours with `#YourAIWrapped`.** I repost my favourites.

If this made you smile, a ⭐ helps other people find it.

<sub>Made by <a href="https://x.com/psychedelicflyn">@psychedelicflyn</a> · MIT licensed · Not affiliated with Spotify, Anthropic, OpenAI or OpenCode</sub>

</div>
