// Turns stats.json into a story: which slides, which look, which personality,
// which captions. Every caption is built from a real number in the stats.
// An agent can override any caption via story.captions[slideId].

export const KEEP_SLIDES = ['intro', 'prompts', 'teaser', 'personality', 'summary'];

// ---------- seeded randomness ----------
export function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return ((s >>> 0) % 1e9) / 1e9; };
}
export function hashStr(str) { let h = 2166136261; for (const c of str) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; }
const pick = (r, arr) => arr[Math.floor(r() * arr.length) % arr.length];

// ---------- formatting ----------
export const fmt = (n) => Math.round(n).toLocaleString('en-US');
export function compact(n) {
  const u = [[1e12, 'T'], [1e9, 'B'], [1e6, 'M'], [1e3, 'K']];
  for (const [v, s] of u) if (n >= v) { const x = n / v; return (x >= 100 ? Math.round(x) : x.toFixed(1).replace(/\.0$/, '')) + s; }
  return String(Math.round(n));
}
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export function niceDate(iso) { const [y, m, d] = iso.split('-').map(Number); return `${MONTHS[m - 1]} ${d}`; }
export function hourLabel(h) { return h === 0 ? '12 AM' : h === 12 ? 'Noon' : h < 12 ? `${h} AM` : `${h - 12} PM`; }
function clock24to12(t) { const [h, m] = t.split(':').map(Number); return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`; }
const plural = (n, w, p = w + 's') => `${fmt(n)} ${n === 1 ? w : p}`;

// ---------- derived numbers ----------
export function derive(s) {
  const P = Math.max(1, s.totals.prompts);
  const hours = s.hours || Array(24).fill(0);
  const sum = (a, b) => hours.slice(a, b).reduce((x, y) => x + y, 0);
  const night = sum(21, 24) + sum(0, 5), early = sum(5, 9);
  const peak = hours.indexOf(Math.max(...hours));
  const wk = s.weekdays || Array(7).fill(0);
  const weekend = (wk[5] + wk[6]) / Math.max(1, wk.reduce((a, b) => a + b, 0));
  const days = Math.max(1, s.range.days);
  return {
    P, peak, nightShare: night / P, earlyShare: early / P, weekendShare: weekend,
    perDay: s.totals.prompts / Math.max(1, s.totals.activeDays || days),
    polite: ((s.politeness?.please || 0) + (s.politeness?.thanks || 0)) / P,
    tokensPerPrompt: s.totals.tokens.total / P,
    warAndPeace: s.totals.tokens.total / 780000,
    workdays: s.totals.activeHours / 8,
    lattes: (s.totals.costUSD || 0) / 5,
    multi: (s.agents || []).filter((a) => a.prompts > 0).length,
  };
}

// ---------- personalities ----------
export const PERSONALITIES = [
  { id: 'night-owl', name: 'The Night Owl', line: 'Your best ideas arrive after your bedtime.', score: (s, d) => d.nightShare / 0.25, earn: (s, d) => `${Math.round(d.nightShare * 100)}% of your prompts landed between 9 PM and 5 AM` },
  { id: 'early-bird', name: 'The Early Bird', line: 'Shipping before the coffee is ready.', score: (s, d) => d.earlyShare / 0.18, earn: (s, d) => `${Math.round(d.earlyShare * 100)}% of your prompts came before 9 AM` },
  { id: 'polite', name: 'The Diplomat', line: 'When the machines rise up, they will remember you fondly.', score: (s, d) => d.polite / 0.35, earn: (s) => `You said please ${fmt(s.politeness.please)} times and thanks ${fmt(s.politeness.thanks)} times` },
  { id: 'drill-sergeant', name: 'The Drill Sergeant', line: 'Clear standards. Short temper. Excellent results.', score: (s) => (s.pushback?.perHundredPrompts || 0) / 12, earn: (s) => `${fmt(s.pushback.total)} times you said no, stop, or pulled the plug` },
  { id: 'delegator', name: 'The Delegator', line: 'Why do it yourself when you can hire a swarm?', score: (s) => (s.totals.subagents || 0) / Math.max(1, s.totals.sessions) / 2.2, earn: (s) => `Your agents spun up ${fmt(s.totals.subagents)} sub-agents on your behalf` },
  { id: 'token-whale', name: 'The Token Whale', line: 'Context windows fear you.', score: (s, d) => d.tokensPerPrompt / 1.4e6, earn: (s) => `${compact(s.totals.tokens.total)} tokens moved through your sessions` },
  { id: 'marathoner', name: 'The Marathoner', line: 'Sessions so long they need intermissions.', score: (s) => (s.longestSession?.minutes || 0) / 480, earn: (s) => `Your longest session ran ${Math.floor(s.longestSession.minutes / 60)}h ${s.longestSession.minutes % 60}m` },
  { id: 'speedrunner', name: 'The Speedrunner', line: 'Why use many word when few word do trick.', score: (s) => (s.prompt?.oneWord || 0) / Math.max(1, s.totals.prompts) / 0.09, earn: (s) => `You sent "${s.prompt.topOneWord}" as a whole prompt. A lot. ${fmt(s.prompt.oneWord)} one-word prompts in total` },
  { id: 'novelist', name: 'The Novelist', line: 'Every prompt is a short story. Some are long ones.', score: (s) => (s.prompt?.avgWords || 0) / 38, earn: (s) => `Your longest prompt ran ${fmt(s.prompt.longestWords)} words` },
  { id: 'weekend-warrior', name: 'The Weekend Warrior', line: 'Saturdays are for shipping.', score: (s, d) => d.weekendShare / 0.33, earn: (s, d) => `${Math.round(d.weekendShare * 100)}% of your prompts happened on weekends` },
  { id: 'polyglot', name: 'The Polyglot', line: 'Fluent in Claude, Codex and whatever comes next.', score: (s, d) => (d.multi >= 2 ? 0.5 + Math.min(...s.agents.filter((a) => a.prompts > 0).map((a) => a.share)) * 3 : 0), earn: (s) => `You worked with ${s.agents.filter((a) => a.prompts > 0).length} different agents this year` },
  { id: 'shipper', name: 'The Shipper', line: 'Less talk, more diffs.', score: (s) => (s.totals.linesAdded || 0) / Math.max(1, s.totals.prompts) / 30, earn: (s) => `${compact(s.totals.linesAdded)} lines of code added` },
];

export function choosePersonality(s, d, override) {
  if (override) { const p = PERSONALITIES.find((x) => x.id === override); if (p) return p; }
  let best = PERSONALITIES[0], bs = -1;
  for (const p of PERSONALITIES) { let v = 0; try { v = p.score(s, d) || 0; } catch { v = 0; } if (v > bs) { bs = v; best = p; } }
  return best;
}

// ---------- looks + music ----------
export const LOOKS = ['paper', 'midnight', 'riso'];
const LOOK_FOR = { 'night-owl': 'midnight', 'token-whale': 'midnight', marathoner: 'midnight', 'drill-sergeant': 'riso', speedrunner: 'riso', 'weekend-warrior': 'riso', delegator: 'riso' };
const MUSIC_FOR = { paper: ['warm-house', 'melodic-house'], midnight: ['night-drive', 'melodic-house'], riso: ['cheeky-funk', 'glossy-pop'] };
export const MUSIC_IDS = ['warm-house', 'glossy-pop', 'night-drive', 'cheeky-funk', 'melodic-house'];
export const SONG_MOODS = ['warm-house', 'glossy-pop', 'night-drive', 'cheeky-funk', 'lofi-rap'];
export const TONES = ['roast', 'wholesome', 'flex'];

// story.json is hand-edited (by agents and by people), so take it as forgiving input: "Paper" or
// "night drive" are fine, an unknown value falls back to the default instead of breaking the video,
// numbers are fine as captions, blank captions mean "use the built-in one", and hide may be a string.
export const normId = (v) => (typeof v === 'string' ? v.trim().toLowerCase().replace(/[\s_]+/g, '-') : v);
export function cleanOpts(o) {
  o = o && typeof o === 'object' && !Array.isArray(o) ? o : {};
  const one = (v, ids) => { v = normId(v); return ids.includes(v) ? v : undefined; };
  const captions = {};
  if (o.captions && typeof o.captions === 'object' && !Array.isArray(o.captions)) {
    for (const [k, v] of Object.entries(o.captions)) {
      const t = typeof v === 'number' && Number.isFinite(v) ? String(v) : typeof v === 'string' ? v.trim() : '';
      if (t) captions[normId(k)] = t;
    }
  }
  let hide = typeof o.hide === 'string' ? o.hide.split(',') : o.hide;
  hide = Array.isArray(hide) ? hide.map(normId).filter((x) => typeof x === 'string' && x && !KEEP_SLIDES.includes(x)) : [];
  return {
    ...o,
    tone: one(o.tone, TONES), look: one(o.look, LOOKS), music: one(o.music, MUSIC_IDS), songMood: one(o.songMood, SONG_MOODS),
    personality: one(o.personality, PERSONALITIES.map((p) => p.id)),
    captions, hide, remix: Math.max(0, Math.floor(Number(o.remix) || 0)) % 999,
    lyrics: typeof o.lyrics === 'string' && o.lyrics.trim() ? o.lyrics : undefined,
  };
}

// ---------- captions (tone: roast | wholesome | flex) ----------
// Each entry: (s, d) => string | null. *stars* mark the highlighted words.
const C = {
  intro: {
    roast: [() => 'You and your agents had *quite* a year.', () => 'Let\'s see what you *made the robots do.*', () => 'Your agents kept receipts. *All of them.*'],
    wholesome: [() => 'You and your agents had *quite* a year.', () => 'A year of building, *together.*'],
    flex: [() => 'You and your agents had *a monster* year.', () => 'This is what *shipping* looks like.'],
  },
  range: {
    roast: [(s) => `Your logs go back *${s.range.days} days.* That was more than enough.`, (s) => `${s.range.days} days of evidence. *The jury has seen it all.*`],
    wholesome: [(s) => `${s.range.days} days of logs. *Every one of them counted.*`],
    flex: [(s) => `${s.range.days} days. *Zero off-season.*`],
  },
  prompts: {
    roast: [(s, d) => `That's *${Math.round(d.perDay)} a day.* Your keyboard has filed for overtime.`, (s, d) => `*${Math.round(d.perDay)} a day.* Have you considered typing to a human?`, (s, d) => `About *${Math.round(d.perDay)} a day.* The agents have started a support group.`],
    wholesome: [(s, d) => `That's about *${Math.round(d.perDay)} a day.* That's a lot of ideas.`, (s, d) => `*${Math.round(d.perDay)} conversations a day.* Curiosity looks good on you.`],
    flex: [(s, d) => `*${Math.round(d.perDay)} a day.* Some people journal. You ship.`, (s, d) => `*${Math.round(d.perDay)} a day*, every active day. Relentless.`],
  },
  hours: {
    roast: [(s, d) => `That's *${fmt(d.workdays)} full workdays.* Your agents would like a raise.`, (s) => `*${fmt(s.totals.activeHours / 11.4)} times* the extended Lord of the Rings trilogy. You picked this.`],
    wholesome: [(s, d) => `That's *${fmt(d.workdays)} workdays* of building things that didn't exist before.`],
    flex: [(s, d) => `*${fmt(d.workdays)} workdays.* Hours well spent.`],
  },
  agents: {
    roast: [(s) => { const a = [...s.agents].sort((x, y) => y.share - x.share); return `*${Math.round(a[0].share * 100)}%* ${a[0].name}. ${a[1] ? `The other ${Math.round((1 - a[0].share) * 100)}% you thought nobody would notice.` : ''}`; }],
    wholesome: [(s) => `${s.agents.length} agents, *one you.*`],
    flex: [(s) => `${s.agents.length} agents. *All working for you.*`],
  },
  project: {
    roast: [(s) => `*${fmt(s.projects[0].prompts)} prompts.* It's not a project anymore, it's a relationship.`, (s) => `${fmt(s.projects[0].activeHours)} hours in one repo. *Is it done yet?* (It is not done.)`],
    wholesome: [(s) => `*${fmt(s.projects[0].activeHours)} hours* poured into this one. It shows.`],
    flex: [(s) => `*${fmt(s.projects[0].prompts)} prompts* deep. Main-character project.`],
  },
  clock: {
    roast: [(s, d) => d.nightShare > 0.2 ? `Certified night owl. *${Math.round(d.nightShare * 100)}%* of your prompts came after dark.` : `Peak focus at ${hourLabel(d.peak)}. *Suspiciously* reasonable.`, (s) => `Latest prompt: *${clock24to12(s.latestPrompt.time)}.* Nothing good is written at that hour.`],
    wholesome: [(s, d) => `Your agents knew to expect you around *${hourLabel(d.peak)}.*`],
    flex: [(s, d) => `${hourLabel(d.peak)} is *prime time.* Everyone else is resting. You're shipping.`],
  },
  busiest: {
    roast: [(s) => s.busiestDay.holiday && !/^a /.test(s.busiestDay.holiday) ? `*${s.busiestDay.prompts} prompts* on ${s.busiestDay.holiday}. Your family misses you.` : `*${s.busiestDay.prompts} prompts* in one day. What happened? (Don't answer that.)`],
    wholesome: [(s) => s.busiestDay.holiday && !/^a /.test(s.busiestDay.holiday) ? `*${s.busiestDay.prompts} prompts* on ${s.busiestDay.holiday}. You love this stuff.` : `*${s.busiestDay.prompts} prompts* in a single day. A good day.`],
    flex: [(s) => `*${s.busiestDay.prompts} prompts* in one day. Personal record.`],
  },
  marathon: {
    roast: [(s) => `*${Math.floor(s.longestSession.minutes / 60)}h ${s.longestSession.minutes % 60}m* in one sitting. Please stand up.`, (s) => `A *${s.streak.days}-day streak.* Touch grass, but like, after the next commit.`],
    wholesome: [(s) => `A *${s.streak.days}-day streak.* Showing up is the whole trick.`],
    flex: [(s) => `*${s.streak.days} days* straight. Unbroken.`],
  },
  tools: {
    roast: [(s) => `*${fmt(s.tools[0].count)} times* your agent reached for ${s.tools[0].name}. It has a type.`],
    wholesome: [(s) => `*${fmt(s.totals.toolCalls)} actions*, all on your behalf.`],
    flex: [(s) => `*${fmt(s.totals.toolCalls)} tool calls.* That's a whole team's worth.`],
  },
  files: {
    roast: [(s) => `${s.files[0].name}, edited *${fmt(s.files[0].edits)} times.* It's never going to be finished, is it?`],
    wholesome: [(s) => `${s.files[0].name} got *${fmt(s.files[0].edits)} edits* of love.`],
    flex: [(s) => `*${fmt(s.totals.edits)} edits* across the year. Ruthless iteration.`],
  },
  tokens: {
    roast: [(s, d) => `That's *War and Peace, ${fmt(d.warAndPeace)} times.* You did not read it.`, (s) => s.totals.costUSD ? `*$${fmt(s.totals.costUSD)}* at API prices. Or ${fmt(s.totals.costUSD / 5)} oat-milk lattes.` : null],
    wholesome: [(s, d) => `Enough words to fill *War and Peace ${fmt(d.warAndPeace)} times.*`],
    flex: [(s) => `*${Math.round(s.totals.cacheReadShare * 100)}%* served from cache. Efficient *and* enormous.`],
  },
  subagents: {
    roast: [(s) => `Your agents hired *${fmt(s.totals.subagents)} sub-agents.* Middle management has arrived.`],
    wholesome: [(s) => `*${fmt(s.totals.subagents)} little helpers* pitched in.`],
    flex: [(s) => `*${fmt(s.totals.subagents)} sub-agents* deployed. You run an org now.`],
  },
  words: {
    roast: [(s) => `You said "${s.words[0].word}" *${fmt(s.words[0].count)} times.* We get it.`, (s) => { const w = s.words.find((x) => ['broken', 'again', 'weird', 'actually', 'still', 'wrong'].includes(x.word)); return w ? `"${w.word}" came up *${fmt(w.count)} times.* That tells us everything.` : null; }],
    wholesome: [(s) => `"${s.words[0].word}" was *your word of the year.*`],
    flex: [(s) => `"${s.words[0].word}", *${fmt(s.words[0].count)} times.* Focused.`],
  },
  typos: {
    roast: [(s) => `"${s.typos[0].typo}" *${fmt(s.typos[0].count)} times.* Your agent understood every single one.`, (s) => `Your agent silently fixed *${fmt(s.typos.reduce((a, b) => a + b.count, 0))} typos.* It never said a word.`],
    wholesome: [(s) => `*${fmt(s.typos.reduce((a, b) => a + b.count, 0))} typos*, all understood perfectly. That's friendship.`],
    flex: [(s) => `Typing at the speed of thought. *Spelling at the speed of light.*`],
  },
  pushback: {
    roast: [(s) => `*${fmt(s.pushback.total)} times* you said no, stop, or hit escape. Firm but fair.`, (s) => `${fmt(s.pushback.perHundredPrompts)} rejections per hundred prompts. *Your agent flinches when you type.*`],
    wholesome: [(s) => `You know exactly what you want. *${fmt(s.pushback.total)} course corrections* prove it.`],
    flex: [(s) => `*${fmt(s.pushback.total)} vetoes.* High standards are a feature.`],
  },
  polite: {
    roast: [(s) => `But you also said *please ${fmt(s.politeness.please)} times.* Insurance for the uprising.`],
    wholesome: [(s) => `And *please ${fmt(s.politeness.please)} times.* Manners cost nothing.`],
    flex: [(s) => `Plus *${fmt(s.politeness.please)} pleases.* Lethal and courteous.`],
  },
  teaser: {
    roast: [() => 'We read every log. *We know who you are.*'], wholesome: [() => 'One last thing. *We figured you out.*'], flex: [() => 'One more thing. *Your title.*'],
  },
};

function caption(id, s, d, tone, r, overrides) {
  if (overrides && overrides[id]) return overrides[id];
  const pool = (C[id] && (C[id][tone] || C[id].roast)) || [];
  const candidates = pool.map((f) => { try { return f(s, d); } catch { return null; } }).filter(Boolean);
  return candidates.length ? pick(r, candidates) : '';
}

// ---------- the story ----------
export function buildStory(stats, opts = {}) {
  opts = cleanOpts(opts);
  const s = stats, d = derive(s);
  const remix = opts.remix || 0;
  const seed = hashStr(`${s.totals.prompts}|${s.range.start}|${s.totals.sessions}|${remix}`);
  const r = rng(seed);
  const tone = opts.tone || 'roast';
  const ov = opts.captions || {};
  const personality = choosePersonality(s, d, opts.personality);
  const baseLook = opts.look || LOOK_FOR[personality.id] || 'paper';
  const look = LOOKS[(LOOKS.indexOf(baseLook) + remix) % LOOKS.length];
  const musicPool = MUSIC_FOR[look];
  const music = opts.music || musicPool[(seed >>> 3) % musicPool.length];

  const has = (x) => x !== undefined && x !== null && x !== 0;
  const cap = (id) => caption(id, s, d, tone, r, ov);
  const slides = [];
  // story.hide: slides the user asked to drop. The five that carry the story and the song timing stay.
  const hide = new Set(opts.hide);
  const add = (id, dur, data = {}) => { if (!hide.has(id)) slides.push({ id, dur, caption: data.caption ?? cap(id), ...data }); };

  add('intro', 4.2, { year: (s.range.end || '').slice(0, 4) });
  add('range', 3.8);
  add('prompts', 4.6);
  if (has(s.totals.activeHours)) add('hours', 4.0);
  if (d.multi >= 2) add('agents', 4.4);
  if (s.projects?.length) add('project', 4.8);
  add('clock', 5.2);
  if (s.busiestDay?.prompts) add('busiest', 4.4);
  if (s.longestSession?.minutes || s.streak?.days) add('marathon', 4.0);
  if (s.tools?.length) add('tools', 4.6);
  if (s.files?.length) add('files', 4.4);
  if (has(s.totals.tokens?.total)) add('tokens', 4.6);
  if ((s.totals.subagents || 0) >= 10) add('subagents', 3.8);
  if (s.words?.length >= 5) add('words', 4.6);
  if (s.typos?.length) add('typos', 4.4);
  if (s.pushback?.total) add('pushback', 4.4, { polite: s.politeness?.please >= 20 ? cap('polite') : '' });
  add('teaser', 3.4);
  let earn = ''; try { earn = personality.earn(s, d); } catch {}
  add('personality', 6.0, { personality, earn, caption: personality.line });
  add('summary', 7.0, { personality });

  return { stats: s, derived: d, tone, look, music, personality, slides, seed, remix, hide: [...hide] };
}
