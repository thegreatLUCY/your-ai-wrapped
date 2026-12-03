// Music + sound effects. Live playback uses WebAudio; export renders the same
// mix offline so the MP4 soundtrack matches what you heard.
const SFX_NAMES = ['whoosh-soft', 'whoosh-deep', 'riser', 'impact', 'tick', 'pop', 'marker', 'shimmer'];

export function createAudio(base) {
  let ac = null, buffers = {}, musicBuf = null, playing = [], loadedMusic = null, themeUrl = null, offset = 0;

  async function decode(url, ctx) { const r = await fetch(url); return ctx.decodeAudioData(await r.arrayBuffer()); }
  function ensureCtx() { if (!ac) ac = new (window.AudioContext || window.webkitAudioContext)(); return ac; }

  async function load(music, opts = {}) {
    const ctx = ensureCtx();
    if (!Object.keys(buffers).length) await Promise.all(SFX_NAMES.map(async (n) => { buffers[n] = await decode(`${base}sfx/${n}.mp3`, ctx); }));
    const url = opts.themeUrl || `${base}music/${music}.mp3`;
    if (loadedMusic !== url) { musicBuf = await decode(url, ctx); loadedMusic = url; }
    themeUrl = opts.themeUrl || null;
    return musicBuf.duration;
  }

  function schedule(ctx, dest, t0, from, total, cues, { musicGain = 0.85, sfxGain = 0.8 } = {}) {
    const nodes = [];
    if (musicBuf) {
      const src = ctx.createBufferSource(); src.buffer = musicBuf; src.loop = !themeUrl && musicBuf.duration < total;
      const g = ctx.createGain(); src.connect(g).connect(dest);
      const fadeAt = Math.max(0, total - 2.5);
      g.gain.setValueAtTime(musicGain, t0);
      if (from < fadeAt) { g.gain.setValueAtTime(musicGain, t0 + (fadeAt - from)); g.gain.linearRampToValueAtTime(0.0001, t0 + (total - from)); }
      // offset = song time at video t=0 (theme songs are re-timed, see align.js); negative = song starts later
      const pos = from + (themeUrl ? offset : 0);
      if (pos >= 0) src.start(t0, src.loop ? pos % musicBuf.duration : Math.min(pos, musicBuf.duration)); else src.start(t0 - pos, 0);
      src.stop(t0 + (total - from));
      nodes.push(src);
    }
    for (const [ct, name, vol] of cues) {
      if (ct < from || !buffers[name]) continue;
      const src = ctx.createBufferSource(); src.buffer = buffers[name];
      const g = ctx.createGain(); g.gain.value = vol * sfxGain; src.connect(g).connect(dest);
      src.start(t0 + (ct - from)); nodes.push(src);
    }
    return nodes;
  }

  return {
    load,
    setOffset(x) { offset = Number(x) || 0; },
    get context() { return ensureCtx(); },
    play(from, total, cues, opts) {
      const ctx = ensureCtx(); if (ctx.state === 'suspended') ctx.resume();
      this.stop(); playing = schedule(ctx, ctx.destination, ctx.currentTime + 0.03, from, total, cues, opts);
    },
    stop() { for (const n of playing) { try { n.stop(); } catch {} } playing = []; },
    async renderOffline(total, cues, opts) {
      const rate = 48000, off = new OfflineAudioContext(2, Math.ceil(total * rate), rate);
      // buffers decoded on another context are still usable in an OfflineAudioContext
      schedule(off, off.destination, 0, 0, total, cues, opts);
      return off.startRendering();
    },
  };
}
