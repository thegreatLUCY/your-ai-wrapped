// Timeline + compositor. frame(t) is pure in t (plus pointer state), so live
// playback and MP4 export draw identical frames.
import { clamp, lerp, seg, ease, hash } from './motion.js';
import { createBackground } from './background.js';
import { LOOKS } from './looks.js';
import { SLIDES, kit, W, H } from './slides.js';

import { MUSIC, timeline } from './timing.js';
export { MUSIC };
const ENTER = 0.32;  // text starts after the bloom has mostly landed
const EXIT = 0.5;
const BLOOM = 0.9;

export function createRenderer(canvas, story) {
  const ctx = canvas.getContext('2d');
  const L = LOOKS[story.look];
  const bg = createBackground(W / 2, H / 2);

  // Snap slide lengths to whole bars so every cut lands on a downbeat.
  const { bpm, unit, slides, starts, total, songOffset } = timeline(story);

  const fgCanvas = document.createElement('canvas'); fgCanvas.width = W; fgCanvas.height = H;
  const fg = fgCanvas.getContext('2d');
  // canvas filters are missing in some browsers: then skip the halo rather than draw a hard black copy
  const canHalo = (() => { try { fg.filter = 'blur(2px)'; const ok = fg.filter === 'blur(2px)'; fg.filter = 'none'; return ok; } catch { return false; } })();
  // grain tile for type
  const grain = document.createElement('canvas'); grain.width = grain.height = 256;
  { const g = grain.getContext('2d'); const id = g.createImageData(256, 256); let seed = 7;
    for (let i = 0; i < id.data.length; i += 4) { seed = (seed * 16807) % 2147483647; const v = (seed / 2147483647) * 255; id.data[i] = id.data[i + 1] = id.data[i + 2] = v; id.data[i + 3] = 22; }
    g.putImageData(id, 0, 0); }
  const grainPat = ctx.createPattern(grain, 'repeat');

  const BLOOM_FROM = [[0.85, 0.9], [0.15, 0.2], [0.8, 0.15], [0.2, 0.85], [0.5, 0.05], [0.95, 0.5]];

  function indexAt(t) { let i = slides.findIndex((s, k) => t < starts[k] + s.dur); return i < 0 ? slides.length - 1 : i; }

  function frame(t, input = {}) {
    t = clamp(t, 0, total - 1e-4);
    const fps = input.fps || 60, fr = Math.floor(t * 12); // grain refreshes at 12 fps: filmic, and far cheaper to encode
    const i = indexAt(t), lt = t - starts[i], s = slides[i];
    const pal = i % L.palettes.length, prev = (i + L.palettes.length - 1) % L.palettes.length;
    const accent = L.accents[pal];
    const bp = ease.snap(seg(lt, 0, BLOOM));
    const pointer = input.pointer || { x: 0.5, y: 0.5, amt: 0 };
    bg.render({
      time: t, frame: fr, style: L.id, from: L.palettes[prev], to: L.palettes[pal],
      seedFrom: ((i - 1 + story.seed % 7) * 3.7) % 50, seedTo: ((i + story.seed % 7) * 3.7) % 50,
      bloom: BLOOM_FROM[i % BLOOM_FROM.length], bloomR: i === 0 ? 3 : bp * 1.9,
      ptr: [pointer.x, pointer.y], ptrAmt: pointer.amt, ripple: input.ripple || [0, 0, -1],
    });
    ctx.save();
    ctx.globalCompositeOperation = 'source-over';
    ctx.drawImage(bg.canvas, 0, 0, W, H);
    ctx.restore();
    // Slide content goes on its own layer. On midnight it gets a soft dark halo so type always
    // separates from the glow behind it, whatever the colours.
    // Paper looks get a paper-coloured knockout instead, like real print: dots fade around the type.
    const fc = canHalo ? fg : ctx;
    if (canHalo) { fc.setTransform(1, 0, 0, 1, 0, 0); fc.clearRect(0, 0, W, H); }
    fc.save();
    const cam = 1 + 0.022 * ease.soft(clamp(lt / s.dur));
    fc.translate(W / 2, H / 2); fc.scale(cam, cam); fc.translate(-W / 2, -H / 2);
    const out = i === slides.length - 1 ? 0 : clamp((lt - (s.dur - EXIT)) / EXIT);
    const K = kit(fc, L, accent, i); K.pointer = pointer.amt > 0.2 ? pointer : null;
    try { SLIDES[s.id](K, lt - ENTER, out, s, story); } catch (e) { console.error(s.id, e); }
    fc.restore();
    if (canHalo) {
      ctx.save();
      if (L.glow) { ctx.filter = 'brightness(0) blur(26px)'; ctx.globalAlpha = 0.6; ctx.drawImage(fg.canvas, 0, 0); }
      else { ctx.filter = `drop-shadow(0 0 14px ${L.palettes[pal][0]}) drop-shadow(0 0 22px ${L.palettes[pal][0]})`; ctx.globalAlpha = L.riso ? 0.9 : 0.7; ctx.drawImage(fg.canvas, 0, 0); }
      ctx.filter = 'none'; ctx.globalAlpha = 1; ctx.drawImage(fg.canvas, 0, 0);
      ctx.restore();
    }
    // grain over everything for a printed feel
    ctx.save(); ctx.globalCompositeOperation = L.glow ? 'screen' : 'multiply';
    const ox = (hash(fr) * 256) | 0, oy = (hash(fr + 9) * 256) | 0;
    ctx.translate(-ox, -oy); ctx.fillStyle = grainPat; ctx.fillRect(ox, oy, W, H); ctx.restore();
    if (!input.hideProgress) drawProgress(i, lt);
    if (input.cursor) drawCursor(input.cursor, input.tapRing);
  }

  function drawProgress(i, lt) {
    const n = slides.length, pad = 32, gap = 8, w = (W - pad * 2 - gap * (n - 1)) / n;
    for (let k = 0; k < n; k++) {
      const x = pad + k * (w + gap), y = 40;
      ctx.fillStyle = L.glow ? 'rgba(255,255,255,.22)' : 'rgba(0,0,0,.13)';
      ctx.beginPath(); ctx.roundRect(x, y, w, 6, 3); ctx.fill();
      const p = k < i ? 1 : k > i ? 0 : clamp(lt / slides[k].dur);
      if (p > 0) { ctx.fillStyle = L.glow ? 'rgba(255,255,255,.95)' : L.ink; ctx.beginPath(); ctx.roundRect(x, y, w * p, 6, 3); ctx.fill(); }
    }
  }

  function drawCursor(c, ring) {
    const x = c.x * W, y = c.y * H, r = 22 * (1 - 0.28 * (c.press || 0));
    ctx.save();
    if (ring) { const a = ring.age / 0.6; if (a < 1) { ctx.strokeStyle = `rgba(255,255,255,${0.75 * (1 - a)})`; ctx.lineWidth = 4; ctx.beginPath(); ctx.arc(ring.x * W, ring.y * H, 30 + a * 150, 0, Math.PI * 2); ctx.stroke(); } }
    ctx.shadowColor = 'rgba(0,0,0,.28)'; ctx.shadowBlur = 24; ctx.shadowOffsetY = 6;
    ctx.fillStyle = 'rgba(255,255,255,.78)'; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
    ctx.shadowColor = 'transparent'; ctx.strokeStyle = 'rgba(0,0,0,.18)'; ctx.lineWidth = 2; ctx.stroke();
    ctx.restore();
  }

  // Scripted cursor for the video: wanders, stirs the background, taps near the end of each slide.
  const taps = slides.slice(0, -1).map((s, k) => ({ t: starts[k] + s.dur - 0.14, x: 0.86 + hash(k) * 0.05, y: 0.52 + hash(k + 5) * 0.1 }));
  function scripted(t) {
    const wx = 0.86 + 0.05 * Math.sin(0.62 * t + 0.4) + 0.02 * Math.sin(1.7 * t);
    const wy = 0.58 + 0.08 * Math.sin(0.47 * t + 1.1) + 0.03 * Math.sin(1.31 * t + 2);
    let x = wx, y = wy, press = 0, last = null;
    for (const tap of taps) {
      const d = tap.t - t;
      if (d >= 0 && d < 1.0) { const k = ease.soft(1 - d / 1.0); x = lerp(wx, tap.x, k); y = lerp(wy, tap.y, k); }
      if (d < 0 && d > -0.7) { const k = ease.soft(1 + d / 0.7); x = lerp(wx, tap.x, k); y = lerp(wy, tap.y, k); }
      if (Math.abs(d) < 0.12) press = 1 - Math.abs(d) / 0.12;
      if (tap.t <= t) last = tap;
    }
    const onLast = t >= starts[slides.length - 1];
    return {
      pointer: { x, y, amt: onLast ? 0 : 1 }, cursor: onLast ? null : { x, y, press },
      ripple: last ? [last.x, last.y, t - last.t] : [0, 0, -1],
      tapRing: last ? { x: last.x, y: last.y, age: t - last.t } : null,
    };
  }

  // Sound cues (seconds) derived from the same timeline.
  function cues() {
    const c = [];
    slides.forEach((s, k) => {
      const t0 = starts[k];
      if (k > 0) c.push([t0, k % 2 ? 'whoosh-deep' : 'whoosh-soft', 0.55]);
      const num = ['prompts', 'hours', 'range', 'tokens', 'subagents', 'pushback', 'tools', 'marathon'].includes(s.id);
      if (num) { for (let j = 0; j < 4; j++) c.push([t0 + ENTER + 0.1 + j * 0.13, 'tick', 0.35 - j * 0.05]); c.push([t0 + ENTER + 1.0, 'impact', 0.6]); }
      if (s.caption && s.id !== 'teaser') c.push([t0 + ENTER + 1.9, 'marker', 0.35]);
      if (s.id === 'clock' || s.id === 'busiest') c.push([t0 + ENTER + 1.6, 'pop', 0.6]);
      if (s.id === 'teaser') c.push([t0 + 0.3, 'riser', 0.6]);
      if (s.id === 'personality') { c.push([t0 + ENTER + 0.2, 'impact', 0.8]); c.push([t0 + ENTER + 1.0, 'shimmer', 0.6]); }
      if (s.id === 'summary') c.push([t0 + ENTER + 0.4, 'shimmer', 0.4]);
    });
    return c;
  }

  return { frame, total, starts, slides, indexAt, scripted, cues, look: L, bpm, songOffset };
}
