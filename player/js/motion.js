// Motion toolkit: everything is a pure function of time, so live playback and
// frame-by-frame MP4 export produce identical frames.

export const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
export const lerp = (a, b, t) => a + (b - a) * t;
export const seg = (t, start, dur) => clamp((t - start) / dur);

// Cubic-bezier solver (same maths as CSS).
export function bezier(x1, y1, x2, y2) {
  const cx = 3 * x1, bx = 3 * (x2 - x1) - cx, ax = 1 - cx - bx;
  const cy = 3 * y1, by = 3 * (y2 - y1) - cy, ay = 1 - cy - by;
  const sx = (t) => ((ax * t + bx) * t + cx) * t;
  const sy = (t) => ((ay * t + by) * t + cy) * t;
  const dx = (t) => (3 * ax * t + 2 * bx) * t + cx;
  return (x) => {
    if (x <= 0) return 0; if (x >= 1) return 1;
    let t = x;
    for (let i = 0; i < 6; i++) { const e = sx(t) - x; const d = dx(t); if (Math.abs(e) < 1e-5 || !d) break; t -= e / d; }
    return sy(clamp(t));
  };
}

// House curves. "glide" is the signature: fast attack, long silky settle.
export const ease = {
  glide: bezier(0.16, 1, 0.3, 1),
  snap: bezier(0.7, 0, 0.16, 1),
  exit: bezier(0.55, 0, 0.9, 0.35),
  soft: bezier(0.33, 0, 0.2, 1),
  linear: (x) => x,
};

// Analytic damped spring, 0 -> 1. Overshoots once, settles; feels hand-animated.
export function spring(t, { freq = 2.2, damp = 0.55 } = {}) {
  if (t <= 0) return 0;
  const w = 2 * Math.PI * freq, z = damp, wd = w * Math.sqrt(1 - z * z);
  return 1 - Math.exp(-z * w * t) * (Math.cos(wd * t) + (z * w / wd) * Math.sin(wd * t));
}

// Deterministic hash noise.
export function hash(n) { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); }

// ---------- Text ----------

export function font(ctx, size, family, weight = 400, style = 'normal') {
  ctx.font = `${style} ${weight} ${size}px "${family}"`;
}

// Lay out a sentence into lines of word boxes. Words may carry {em:true} for accent.
export function layout(ctx, words, maxW, size, lineH, fam) {
  const lines = []; let line = []; let x = 0;
  const space = (() => { font(ctx, size, fam.family, fam.weight); return ctx.measureText(' ').width; })();
  for (const w of words) {
    const f = w.em ? fam.em : fam;
    font(ctx, size, f.family, f.weight, f.style);
    const width = ctx.measureText(w.text).width;
    if (line.length && x + width > maxW) { lines.push({ words: line, width: x - space }); line = []; x = 0; }
    line.push({ ...w, x, width, f });
    x += width + space;
  }
  if (line.length) lines.push({ words: line, width: x - space });
  return lines.map((l, i) => ({ ...l, y: i * lineH }));
}

// Parse "You and your *agents* had" -> words with em flags.
export function words(str) {
  let on = false;
  return String(str).split(/\s+/).filter(Boolean).map((t) => { // any whitespace, incl. line breaks
    const starts = t.startsWith('*');
    if (starts) on = true;
    const w = { text: t.replace(/\*/g, ''), em: on };
    if (t.endsWith('*') && (t.length > 1 || !starts)) on = false;
    return w;
  });
}

// Masked line-by-line word reveal with a stagger; exits upward.
export function drawReveal(ctx, lines, { x, y, size, t, stagger = 0.045, dur = 0.9, out = 0, color, emColor = null, align = 'left', maxW = 0, highlight = null }) {
  // Pass 1: one highlighter stroke per run of emphasised words, all drawn BEHIND the text.
  if (highlight) {
    ctx.save(); ctx.globalAlpha = 1 - ease.exit(clamp(out * 1.3));
    let k = 0;
    for (const line of lines) {
      const ox = align === 'center' ? x + (maxW - line.width) / 2 : x;
      let run = null;
      const flush = () => { if (run) highlight(ox + run.x0, y + line.y, run.x1 - run.x0, size, run.k); run = null; };
      for (const w of line.words) {
        if (w.em) { if (!run) run = { x0: w.x, x1: w.x + w.width, k }; else run.x1 = w.x + w.width; } else flush();
        k++;
      }
      flush();
    }
    ctx.restore();
  }
  // Pass 2: the words.
  let i = 0;
  for (const line of lines) {
    const ox = align === 'center' ? x + (maxW - line.width) / 2 : x;
    const top = y + line.y - size * 0.92, h = size * 1.22;
    ctx.save();
    ctx.beginPath(); ctx.rect(ox - size, top - size * 0.1, line.width + size * 2, h); ctx.clip();
    for (const w of line.words) {
      const p = ease.glide(seg(t, i * stagger, dur));
      const q = ease.exit(clamp(out - i * 0.02 / 0.5));
      const dy = (1 - p) * h * 1.05 - q * h * 1.05;
      const rot = (1 - p) * 0.06;
      ctx.save();
      ctx.translate(ox + w.x, y + line.y + dy);
      ctx.rotate(rot);
      font(ctx, size, w.f.family, w.f.weight, w.f.style);
      ctx.fillStyle = w.em ? (w.f.color || emColor || color) : color;
      ctx.fillText(w.text, 0, 0);
      ctx.restore();
      i++;
    }
    ctx.restore();
  }
  return i;
}

// Per-glyph reveal for short display text.
export function drawGlyphs(ctx, text, { x, y, size, t, family, weight, style = 'normal', color, stagger = 0.035, dur = 1.0, out = 0, align = 'left' }) {
  font(ctx, size, family, weight, style);
  const total = ctx.measureText(text).width;
  let cx = align === 'center' ? x - total / 2 : x;
  const h = size * 1.15;
  ctx.save();
  ctx.beginPath(); ctx.rect(cx - size, y - size * 0.95, total + size * 2, h); ctx.clip();
  [...text].forEach((ch, i) => {
    const w = ctx.measureText(ch).width;
    const p = ease.glide(seg(t, i * stagger, dur));
    const q = ease.exit(clamp(out * 1.4 - i * 0.03));
    ctx.save();
    ctx.translate(cx + w / 2, y + (1 - p) * h - q * h);
    ctx.scale(1, 1 + (1 - p) * 0.25);
    ctx.fillStyle = color;
    ctx.fillText(ch, -w / 2, 0);
    ctx.restore();
    cx += w;
  });
  ctx.restore();
  return total;
}

// Odometer: each digit column rolls through extra turns and lands on a spring,
// with a velocity-based motion trail.
export function drawOdometer(ctx, value, { x, y, size, t, family, weight, color, align = 'center', out = 0, glow = null, maxW = 880 }) {
  const str = typeof value === 'string' ? value : value.toLocaleString('en-US');
  const measure = () => {
    font(ctx, size, family, weight);
    const dw = ctx.measureText('0').width;
    return [dw, [...str].map((c) => (/\d/.test(c) ? dw : ctx.measureText(c).width * 0.9))];
  };
  let [digitW, widths] = measure();
  let total = widths.reduce((a, b) => a + b, 0);
  // Long values (e.g. "145h 05m") shrink to fit the slide instead of running off the edge.
  if (total > maxW) { size *= maxW / total; [digitW, widths] = measure(); total = widths.reduce((a, b) => a + b, 0); }
  let cx = align === 'center' ? x - total / 2 : x;
  const cell = size * 1.02;
  const nDigits = str.replace(/\D/g, '').length;
  let di = 0;
  ctx.save();
  // While rolling, a window hides the neighbouring digits. While leaving, only final digits are drawn,
  // so the window opens upward and the number can rise out cleanly instead of being sliced.
  const leaving = out > 0;
  ctx.beginPath(); ctx.rect(cx - 20, y - size * 0.86 - (leaving ? cell : 0), total + 40, cell * (leaving ? 2 : 1)); ctx.clip();
  [...str].forEach((c, i) => {
    const q = ease.exit(clamp(out * 1.5 - i * 0.04));
    if (/\d/.test(c)) {
      const target = +c;
      const turns = 1 + di; // units spin fastest, like a real counter
      const local = t - di * 0.05;
      if (local <= 0) { cx += widths[i]; di++; return; }
      const rise = (1 - ease.glide(seg(local, 0, 0.55))) * cell * 0.9;
      const p = spring(Math.max(0, local) * 0.9, { freq: 1.1, damp: 0.72 });
      const span = turns * 10 + target;
      let pos = span * p; // digits travelled
      if (Math.abs(pos - span) < 0.03) pos = span; // land cleanly, no sliver of neighbours
      const vel = (spring(Math.max(0, local + 0.016) * 0.9, { freq: 1.1, damp: 0.72 }) - p) * span;
      const trail = clamp(Math.abs(vel) * 0.9, 0, 1);
      const landed = pos === span;
      ctx.save();
      if (!landed && !leaving) { ctx.beginPath(); ctx.rect(cx - 4, y - size * 0.8, widths[i] + 8, size * 0.88); ctx.clip(); }
      for (let k = trail > 0.05 ? 3 : 0; k >= 0; k--) {
        const pp = pos - vel * k * 0.6;
        const base = Math.floor(pp);
        const frac = pp - base;
        ctx.globalAlpha = (k === 0 ? 1 : 0.18 * trail) * (1 - q);
        // once landed (and always while leaving) draw only the final digit, never its neighbours
        for (let j = landed || q > 0 ? 0 : -1; j <= (landed || q > 0 ? 0 : 1); j++) {
          const d = (((base + j) % 10) + 10) % 10;
          const yy = y + (j - frac) * cell - q * cell * 0.6 + rise;
          ctx.fillStyle = color;
          ctx.fillText(String(d), cx + (digitW - ctx.measureText(String(d)).width) / 2, yy);
        }
      }
      ctx.restore();
      ctx.globalAlpha = 1;
      di++;
    } else {
      const p = ease.glide(seg(t, 0.35 + i * 0.03, 0.6));
      if (p <= 0) { cx += widths[i]; return; }
      ctx.globalAlpha = p * (1 - q);
      ctx.fillStyle = color;
      ctx.fillText(c, cx, y + (1 - p) * size * 0.3 - q * cell * 0.6);
      ctx.globalAlpha = 1;
    }
    cx += widths[i];
  });
  ctx.restore();
  // Glow as a separate, unclipped pass that fades in after the digits land (clipping it per digit
  // left visible boxes around each number).
  if (glow) {
    const g = ease.glide(seg(t, 0.9 + nDigits * 0.05, 0.6)) * (1 - clamp(out * 5));
    if (g > 0.01) {
      ctx.save(); ctx.globalCompositeOperation = 'screen'; ctx.globalAlpha = 0.55 * g;
      ctx.shadowColor = glow; ctx.shadowBlur = size * 0.35; ctx.fillStyle = glow;
      let gx = align === 'center' ? x - total / 2 : x;
      [...str].forEach((c, i) => { ctx.fillText(c, gx + (/\d/.test(c) ? (digitW - ctx.measureText(c).width) / 2 : 0), y); gx += widths[i]; });
      ctx.restore();
    }
  }
  return total;
}

// Highlighter swipe: a slightly rough, skewed marker stroke grown left -> right.
export function highlighter(ctx, x, y, w, size, p, color, seed = 1, mode = 'multiply') {
  if (p <= 0) return;
  const top = y - size * 0.62, h = size * 0.62, len = (w + size * 0.24) * p;
  ctx.save();
  ctx.globalCompositeOperation = mode;
  ctx.fillStyle = color;
  ctx.beginPath();
  const x0 = x - size * 0.12;
  ctx.moveTo(x0, top + hash(seed) * 8);
  const steps = 8;
  for (let i = 1; i <= steps; i++) ctx.lineTo(x0 + (len * i) / steps, top + (hash(seed + i) - 0.5) * 10 - i * 0.6);
  for (let i = steps; i >= 0; i--) ctx.lineTo(x0 + (len * i) / steps + 4, top + h + (hash(seed + 20 + i) - 0.5) * 10 - i * 0.6);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}
