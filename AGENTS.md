# AGENTS.md

If the user asked you to make their **AI Wrapped** (or "agent wrapped", "coding year in review"):
read and follow [`SKILL.md`](SKILL.md) in this folder. It works for Claude Code, Codex, OpenCode,
Cursor, Gemini CLI and any agent that can run shell commands.

If you are working ON this repo (not making a wrapped):
- `collector/` is the zero-dependency Node CLI that reads local agent logs and writes `stats.json`.
  Spec: `docs/collector-spec.md`. Privacy rules there are hard requirements.
- `player/` is the static web player (canvas + WebGL, no build step). `player/contact.html` shows
  every slide at once for visual checks.
- `worker/` is the optional Cloudflare Worker that proxies fal for the theme song / aura.
- Never commit anything under `private/` or any real `stats.json`.
