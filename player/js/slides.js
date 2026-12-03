// Slide renderers. Each is a pure function of local time `t` (seconds since the
// slide's content starts) and `out` (0..1 exit progress).
import { clamp, lerp, seg, ease, spring, hash, font, layout, words, drawReveal, drawGlyphs, drawOdometer, highlighter } from './motion.js';
import { fmt, compact, niceDate, hourLabel } from './story.js';

export const W = 1080, H = 1920, M = 100;
// Mix a #rrggbb colour toward white (k = 0..1).
const tint = (hex, k) => '#' + [1, 3, 5].map((i) => Math.round(parseInt(hex.slice(i, i + 2), 16) * (1 - k) + 255 * k).toString(16).padStart(2, '0')).join('');
const WEEK = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

// ---------- kit ----------
export function kit(ctx, L, accent, slideIndex) {
  const K = { ctx, L, A: accent, i: slideIndex };
  K.ink = (fn) => {
    if (!L.riso) return fn(L.ink, 0, 0);
    ctx.save(); ctx.globalCompositeOperation = 'multiply'; ctx.globalAlpha = 0.85; fn(accent, 5, 3); ctx.restore();
    ctx.save(); ctx.globalCompositeOperation = 'multiply'; fn(L.ink, 0, 0); ctx.restore();
  };
  K.label = (text, x, y, t, out, { align = 'left', color = L.sub, size = 32 } = {}) => {
    const p = ease.glide(seg(t, 0, 0.8)), q = ease.exit(clamp(out * 1.2));
    if (p <= 0) return;
    font(ctx, size, L.label.family, L.label.weight);
    if ('letterSpacing' in ctx) ctx.letterSpacing = '6px';
    ctx.save(); ctx.globalAlpha = p * (1 - q); ctx.fillStyle = color; ctx.textAlign = align;
    ctx.fillText(text.toUpperCase(), x + (align === 'left' ? (1 - p) * -30 : 0), y - q * 40 + (align === 'center' ? (1 - p) * 20 : 0));
    ctx.restore(); if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
  };
  K.title = (str, x, y, size, t, out, { align = 'left', maxW = W - 2 * M, stagger = 0.06, mark = true, emAccent = false } = {}) => {
    size *= L.display.scale || 1;
    const fam = { ...L.display, em: { ...L.em, color: emAccent || (L.glow && !L.riso) ? accent : null } };
    const lh = L.glow ? 1.2 : 1.06;
    const hl = L.riso ? tint(accent, 0.5) : accent; // midnight underlines sit below the baseline: give them room
    // over-long hand-written lines shrink to fit (at most 4 lines) instead of running off the frame
    let lines = layout(ctx, words(str), maxW, size, size * lh, fam);
    for (const min = size * 0.55; lines.length > 4 && size > min;) { size = Math.max(min, size * 0.92); lines = layout(ctx, words(str), maxW, size, size * lh, fam); }
    lines = lines.slice(0, 4);
    K.ink((color, dx, dy) => drawReveal(ctx, lines, { x: x + dx, y: y + dy, size, t, out, color, stagger, dur: 1.05, align, maxW,
      highlight: dx || !mark ? null : (hx, hy, w, s, k) => L.glow
        ? highlighter(ctx, hx, hy + s * 0.52, w, s * 0.16, ease.snap(seg(t, 0.75 + k * stagger, 0.55)), accent, 7 + k, 'screen')
        : highlighter(ctx, hx, hy, w, s, ease.snap(seg(t, 0.75 + k * stagger, 0.55)), hl, 7 + k, L.blend) }));
    return lines.length * size * lh;
  };
  K.caption = (str, y, t, out, { size = 50, align = 'left' } = {}) => {
    if (!str) return;
    const fam = { ...L.body, em: { ...L.body, weight: L.body.weight + 160 } };
    let lines = layout(ctx, words(str), W - 2 * M, size, size * 1.32, fam);
    for (const min = size * 0.7; lines.length > 3 && size > min;) { size = Math.max(min, size * 0.92); lines = layout(ctx, words(str), W - 2 * M, size, size * 1.32, fam); }
    lines = lines.slice(0, 3); // never past the bottom of the frame, however long the caption
    const glow = L.glow;
    drawReveal(ctx, lines, { x: M, y, size, t, out, color: L.sub, emColor: L.ink, stagger: 0.028, dur: 0.8, align, maxW: W - 2 * M,
      highlight: (hx, hy, w, s, k) => highlighter(ctx, hx, glow ? hy + s * 0.5 : hy + 6, w, glow ? s * 0.32 : s, ease.snap(seg(t, 0.5 + k * 0.028, 0.5)), L.riso ? tint(accent, 0.5) : accent, 31 + k, L.blend) });
  };
  K.number = (value, x, y, size, t, out, { align = 'center', color = null } = {}) =>
    K.ink((c, dx, dy) => drawOdometer(ctx, value, { x: x + dx, y: y + dy, size, t, out, color: color || c, family: L.display.family, weight: L.display.weight, align, glow: L.glow ? accent : null }));
  K.word = (text, x, y, size, t, out, { align = 'center', italic = true, color = null } = {}) =>
    K.ink((c, dx, dy) => drawGlyphs(ctx, text, { x: x + dx, y: y + dy, size, t, out, color: color || (L.glow ? accent : c), family: italic ? L.em.family : L.display.family, weight: italic ? L.em.weight : L.display.weight, style: italic ? L.em.style || 'normal' : 'normal', align }));
  // Horizontal bars with a name on the left and a rolling value on the right.
  K.bars = (items, y, t, out, { rowH = 118, valueFmt = fmt, nameKey = 'name', valueKey = 'count' } = {}) => {
    const max = Math.max(...items.map((x) => x[valueKey]));
    items.forEach((it, k) => {
      const yy = y + k * rowH, lt = t - k * 0.09;
      const p = ease.glide(seg(lt, 0, 0.9)), g = spring(Math.max(0, lt - 0.15), { freq: 1.3, damp: 0.7 }), q = ease.exit(clamp(out * 1.4 - k * 0.05));
      if (p <= 0) return;
      ctx.save(); ctx.globalAlpha = 1 - q; ctx.translate(0, -q * 60);
      const bw = (W - 2 * M) * (it[valueKey] / max) * g;
      ctx.fillStyle = k === 0 ? accent : L.faint;
      if (L.glow && k === 0) { ctx.shadowColor = accent; ctx.shadowBlur = 40; }
      ctx.beginPath(); ctx.roundRect(M, yy, Math.max(bw, 2), rowH - 34, 22); ctx.fill(); ctx.shadowBlur = 0;
      font(ctx, 46, L.body.family, L.body.weight + (k === 0 ? 200 : 0));
      ctx.fillStyle = k === 0 && !L.glow ? L.ink : L.ink; ctx.globalAlpha = (1 - q) * p;
      ctx.fillText(String(it[nameKey]), M + 30, yy + (rowH - 34) / 2 + 16);
      ctx.textAlign = 'right'; font(ctx, 46, L.body.family, 700);
      ctx.fillText(valueFmt(it[valueKey] * clamp(g)), W - M - 26, yy + (rowH - 34) / 2 + 16);
      ctx.textAlign = 'left'; ctx.restore();
    });
  };
  return K;
}

// ---------- slides ----------
export const SLIDES = {
  intro(K, t, out, s) {
    K.label(`Your AI Wrapped · ${s.year}`, M, 300, t, out);
    K.title(s.caption, M, 860, 150, t - 0.1, out, { stagger: 0.07 });
    const p = ease.glide(seg(t, 2.1, 0.8)) * (1 - out);
    const { ctx, L } = K;
    ctx.save(); ctx.globalAlpha = p * (0.55 + 0.45 * Math.sin(t * 3.2) ** 2);
    font(ctx, 38, L.body.family, L.body.weight); ctx.fillStyle = L.sub;
    ctx.fillText('Tap to see the damage  →', M, 1720); ctx.restore();
  },

  range(K, t, out, s, story) {
    const st = story.stats;
    K.label('The receipts', M, 520, t, out);
    K.number(st.range.days, M, 820, 300, t, out, { align: 'left' });
    K.word('days of logs', M, 960, 110, t + 0.2, out, { align: 'left' });
    K.label(`${niceDate(st.range.start)} → ${niceDate(st.range.end)}`, M, 1110, t - 0.6, out, { color: K.L.ink, size: 36 });
    K.caption(s.caption, 1560, t - 1.0, out);
  },

  prompts(K, t, out, s, story) {
    K.label('You sent', W / 2, 640, t, out, { align: 'center' });
    K.number(story.stats.totals.prompts, W / 2, 960, story.stats.totals.prompts >= 100000 ? 240 : 290, t - 0.1, out);
    K.word('prompts', W / 2, 1120, 130, t - 0.45, out);
    K.caption(s.caption, 1500, t - 1.3, out);
  },

  hours(K, t, out, s, story) {
    const h = Math.round(story.stats.totals.activeHours);
    K.label('Time together', M, 420, t, out);
    K.number(h, M, 760, 330, t - 0.05, out, { align: 'left' });
    K.word('hours', M, 920, 140, t - 0.4, out, { align: 'left' });
    // a row of "workday" pills filling up
    const { ctx, L, A } = K; const days = Math.min(60, Math.round(story.derived.workdays));
    for (let k = 0; k < 60; k++) {
      const p = ease.glide(seg(t, 0.8 + k * 0.012, 0.5)), q = ease.exit(clamp(out * 1.3));
      const x = M + (k % 12) * 74, y = 1060 + Math.floor(k / 12) * 74;
      ctx.save(); ctx.globalAlpha = p * (1 - q); ctx.fillStyle = k < days ? A : L.faint;
      ctx.beginPath(); ctx.roundRect(x, y + (1 - p) * 30, 56, 56, 16); ctx.fill(); ctx.restore();
    }
    K.label(days >= 60 ? '60+ eight-hour workdays' : `${days} eight-hour workdays`, M, 1490, t - 1.4, out);
    K.caption(s.caption, 1600, t - 1.5, out);
  },

  agents(K, t, out, s, story) {
    const ags = story.stats.agents.filter((a) => a.prompts > 0).sort((a, b) => b.share - a.share);
    K.label('Your agents', M, 340, t, out);
    K.title('It was never *just one.*', M, 520, 120, t, out, { mark: true });
    const { ctx, L, A } = K; const cx = W / 2, cy = 1000, R = 270, w = 92;
    const cols = [A, L.ink, L.sub];
    let a0 = -Math.PI / 2; const grow = ease.glide(seg(t, 0.5, 1.5)), q = ease.exit(clamp(out * 1.2));
    ctx.save(); ctx.globalAlpha = 1 - q; ctx.lineCap = 'butt'; ctx.lineWidth = w;
    ags.forEach((a, k) => {
      const span = Math.PI * 2 * a.share * grow;
      ctx.strokeStyle = cols[k % 3]; if (L.glow && k === 0) { ctx.shadowColor = A; ctx.shadowBlur = 50; }
      ctx.beginPath(); ctx.arc(cx, cy, R, a0 + 0.02, a0 + Math.max(0.02, span - 0.02)); ctx.stroke(); ctx.shadowBlur = 0;
      a0 += span;
    });
    ctx.restore();
    K.number(`${Math.round(ags[0].share * 100)}%`, cx, cy + 50, 150, t - 0.6, out);
    ags.forEach((a, k) => K.label(`${a.name}  ${Math.round(a.share * 100)}%`, M, 1420 + k * 56, t - 1.0 - k * 0.1, out, { color: k === 0 ? L.ink : L.sub, size: 34 }));
    K.caption(s.caption, 1660, t - 1.5, out);
  },

  project(K, t, out, s, story) {
    const p = story.stats.projects;
    K.label('Your #1 project', M, 340, t, out);
    K.ink((c, dx, dy) => drawGlyphs(K.ctx, p[0].name, { x: M + dx, y: 560 + dy, size: Math.min(150, 1500 / Math.max(6, p[0].name.length)) * (K.L.display.scale || 1), t: t - 0.2, out, color: c, family: K.L.display.family, weight: K.L.display.weight, stagger: 0.04 }));
    K.label(`${fmt(p[0].prompts)} prompts · ${fmt(p[0].activeHours)} hours`, M, 660, t - 0.7, out, { color: K.L.ink });
    K.bars(p.slice(0, 5), 800, t - 0.9, out, { valueKey: 'prompts' });
    K.caption(s.caption, 1560, t - 1.8, out);
  },

  clock(K, t, out, s, story) {
    const { ctx, L, A } = K; const st = story.stats, hrs = st.hours, max = Math.max(...hrs);
    K.label('Your peak hour', M, 300, t, out);
    K.ink((c, dx, dy) => drawGlyphs(ctx, hourLabel(story.derived.peak), { x: M + dx, y: 470 + dy, size: 170 * (L.display.scale || 1), t: t - 0.1, out, color: c, family: L.display.family, weight: L.display.weight }));
    const cx = W / 2, cy = 1020, r0 = 150, rMax = 330, q = ease.exit(out);
    ctx.save(); ctx.translate(cx, cy); ctx.globalAlpha = 1 - q; ctx.scale(1 - q * 0.08, 1 - q * 0.08);
    hrs.forEach((v, h) => {
      const a = -Math.PI / 2 + (h / 24) * Math.PI * 2;
      const p = spring(Math.max(0, t - 0.35 - h * 0.035), { freq: 1.6, damp: 0.6 });
      const len = (v / max) * (rMax - r0) * p + 10;
      const night = h >= 21 || h < 5, peak = h === story.derived.peak;
      ctx.save(); ctx.rotate(a);
      ctx.fillStyle = L.faint; ctx.globalAlpha = (1 - q) * ease.glide(seg(t, 0.2 + h * 0.02, 0.6));
      ctx.beginPath(); ctx.roundRect(r0, -15, rMax - r0, 30, 15); ctx.fill();
      ctx.globalAlpha = (1 - q) * (night && !peak ? 0.8 : 1);
      ctx.fillStyle = peak || night ? A : L.riso ? L.ink : L.glow ? 'rgba(255,255,255,.62)' : 'rgba(27,25,21,.82)';
      if (peak && L.glow) { ctx.shadowColor = A; ctx.shadowBlur = 50; }
      ctx.beginPath(); ctx.roundRect(r0, -15, len, 30, 15); ctx.fill();
      ctx.restore();
    });
    const [lh, lm] = st.latestPrompt.time.split(':').map(Number);
    const target = ((lh + lm / 60) / 24) * Math.PI * 2, hp = spring(Math.max(0, t - 1.3), { freq: 0.9, damp: 0.62 });
    ctx.rotate(-Math.PI / 2 + target * hp - (1 - hp) * 0.6);
    ctx.strokeStyle = L.ink; ctx.lineWidth = 6; ctx.lineCap = 'round'; ctx.globalAlpha = (1 - q) * ease.glide(seg(t, 1.2, 0.4));
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(r0 - 40, 0); ctx.stroke();
    ctx.fillStyle = A; ctx.beginPath(); ctx.arc(0, 0, 14, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
    font(ctx, 28, L.label.family, L.label.weight); ctx.textAlign = 'center'; ctx.fillStyle = L.sub;
    ctx.save(); ctx.globalAlpha = ease.glide(seg(t, 0.6, 0.8)) * (1 - q);
    [['12 AM', 0], ['6 AM', 6], ['NOON', 12], ['6 PM', 18]].forEach(([lab, h]) => { const a = -Math.PI / 2 + (h / 24) * Math.PI * 2; ctx.fillText(lab, cx + Math.cos(a) * (rMax + 55), cy + Math.sin(a) * (rMax + 55) + 10); });
    ctx.restore(); ctx.textAlign = 'left';
    const lt = st.latestPrompt.time.split(':').map(Number);
    K.label(`Latest prompt · ${((lt[0] + 11) % 12) + 1}:${String(lt[1]).padStart(2, '0')} ${lt[0] < 12 ? 'AM' : 'PM'}`, W / 2, 1530, t - 1.6, out, { align: 'center', color: L.ink });
    K.caption(s.caption, 1660, t - 1.9, out);
  },

  busiest(K, t, out, s, story) {
    const { ctx, L, A } = K; const b = story.stats.busiestDay;
    K.label('Your busiest day', M, 340, t, out);
    const [y, m, d] = b.date.split('-').map(Number);
    font(ctx, 150 * (L.display.scale || 1), L.display.family, L.display.weight);
    const fit = Math.min(150, 150 * (W - 2 * M) / (ctx.measureText(niceDate(b.date)).width / (L.display.scale || 1) * (L.display.scale || 1) + 1));
    K.title(niceDate(b.date), M, 540, fit, t, out, { mark: false, maxW: 4000 });
    K.label(b.holiday && !/^a /.test(b.holiday) ? `${b.weekday} · ${b.holiday}` : b.weekday, M, 640, t - 0.5, out, { color: L.ink });
    // month calendar with the day pulsing
    const first = new Date(y, m - 1, 1), dim = new Date(y, m, 0).getDate(), off = (first.getDay() + 6) % 7;
    const cs = 116, gx = M + 10, gy = 800, q = ease.exit(clamp(out * 1.2));
    font(ctx, 28, L.label.family, L.label.weight); ctx.fillStyle = L.sub;
    ctx.save(); ctx.globalAlpha = (1 - q) * ease.glide(seg(t, 0.4, 0.6));
    WEEK.forEach((w, k) => ctx.fillText(w[0], gx + k * cs + 44, gy - 26)); ctx.restore();
    for (let day = 1; day <= dim; day++) {
      const idx = off + day - 1, cx = gx + (idx % 7) * cs, cy = gy + Math.floor(idx / 7) * cs;
      const p = ease.glide(seg(t, 0.5 + idx * 0.012, 0.5)); if (p <= 0) continue;
      const hit = day === d, pulse = hit ? spring(Math.max(0, t - 1.3), { freq: 1.5, damp: 0.45 }) : 0;
      ctx.save(); ctx.globalAlpha = p * (1 - q); ctx.translate(cx + 50, cy + 50); ctx.scale(1 + pulse * 0.25 * (hit ? 1 : 0), 1 + pulse * 0.25 * (hit ? 1 : 0));
      ctx.fillStyle = hit ? A : L.faint; if (hit && L.glow) { ctx.shadowColor = A; ctx.shadowBlur = 60; }
      ctx.beginPath(); ctx.roundRect(-48, -48, 96, 96, 26); ctx.fill(); ctx.shadowBlur = 0;
      font(ctx, 34, L.body.family, hit ? 800 : 500); ctx.fillStyle = hit ? L.ink : L.sub; ctx.textAlign = 'center';
      ctx.fillText(String(day), 0, 12); ctx.restore(); ctx.textAlign = 'left';
    }
    K.caption(s.caption, 1600, t - 1.6, out);
  },

  marathon(K, t, out, s, story) {
    const st = story.stats, ls = st.longestSession;
    K.label('Longest session', M, 420, t, out);
    K.number(`${Math.floor(ls.minutes / 60)}h ${String(ls.minutes % 60).padStart(2, '0')}m`, M, 700, 240, t, out, { align: 'left' });
    K.label(`${niceDate(ls.date)} · ${fmt(ls.prompts)} prompts`, M, 800, t - 0.6, out, { color: K.L.ink });
    if (st.streak?.days) {
      K.label('Longest streak', M, 1040, t - 0.8, out);
      K.number(st.streak.days, M, 1300, 240, t - 0.9, out, { align: 'left' });
      K.word('days in a row', M + 40 + String(st.streak.days).length * 150 * (K.L.display.scale || 1), 1300, 90, t - 1.2, out, { align: 'left' });
    }
    K.caption(s.caption, 1600, t - 1.6, out);
  },

  tools(K, t, out, s, story) {
    K.label('What your agents did', M, 300, t, out);
    K.number(story.stats.totals.toolCalls, M, 540, 190, t, out, { align: 'left' });
    K.word('actions', M, 650, 90, t - 0.4, out, { align: 'left' });
    K.bars(story.stats.tools.slice(0, 6), 760, t - 0.7, out, { rowH: 112 });
    K.caption(s.caption, 1580, t - 1.8, out);
  },

  files(K, t, out, s, story) {
    K.label('Most-edited files', M, 340, t, out);
    K.title(`${fmt(story.stats.totals.edits)} *edits.*`, M, 520, 140, t, out);
    K.bars(story.stats.files.slice(0, 5), 700, t - 0.6, out, { valueKey: 'edits' });
    K.caption(s.caption, 1500, t - 1.7, out);
  },

  tokens(K, t, out, s, story) {
    const st = story.stats, { ctx, L, A } = K;
    K.label('Tokens processed', W / 2, 560, t, out, { align: 'center' });
    K.number(compact(st.totals.tokens.total), W / 2, 860, 300, t, out);
    // cache ring
    const p = ease.glide(seg(t, 0.8, 1.4)) * st.totals.cacheReadShare, q = ease.exit(clamp(out * 1.2));
    const cx = W / 2, cy = 1170, R = 120;
    ctx.save(); ctx.globalAlpha = (1 - q) * ease.glide(seg(t, 0.6, 0.5)); ctx.lineWidth = 34; ctx.lineCap = 'round';
    ctx.strokeStyle = L.faint; ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.stroke();
    ctx.strokeStyle = A; if (L.glow) { ctx.shadowColor = A; ctx.shadowBlur = 40; }
    ctx.beginPath(); ctx.arc(cx, cy, R, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * p); ctx.stroke(); ctx.restore();
    K.number(`${Math.round(st.totals.cacheReadShare * 100)}%`, cx, cy + 24, 70, t - 1.0, out);
    K.label('read from cache', W / 2, 1360, t - 1.1, out, { align: 'center' });
    K.caption(s.caption, 1560, t - 1.6, out);
  },

  subagents(K, t, out, s, story) {
    const { ctx, L, A } = K; const n = story.stats.totals.subagents;
    K.label('Delegation level', M, 360, t, out);
    K.number(n, M, 680, 300, t, out, { align: 'left' });
    K.word('sub-agents hired', M, 820, 100, t - 0.4, out, { align: 'left' });
    // a swarm of little dots fanning out
    const q = ease.exit(clamp(out * 1.2)), cnt = Math.min(240, n);
    ctx.save(); ctx.globalAlpha = 1 - q;
    for (let k = 0; k < cnt; k++) {
      const p = ease.glide(seg(t, 0.6 + k * 0.004, 1.1));
      const a = hash(k) * Math.PI * 2, r = 80 + hash(k + 99) * 380;
      const x = W / 2 + Math.cos(a) * r * p + Math.sin(t * 1.3 + k) * 6, y = 1180 + Math.sin(a) * r * 0.55 * p + Math.cos(t * 1.1 + k) * 6;
      ctx.fillStyle = k % 9 === 0 ? A : L.ink; ctx.globalAlpha = (1 - q) * p * (k % 9 === 0 ? 1 : 0.55);
      ctx.beginPath(); ctx.arc(x, y, k % 9 === 0 ? 10 : 6, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
    K.caption(s.caption, 1580, t - 1.4, out);
  },

  words(K, t, out, s, story) {
    const { ctx, L, A } = K; const ws = story.stats.words.slice(0, 9), max = ws[0].count;
    K.label('Your words of the year', M, 300, t, out);
    let y = 470;
    ws.forEach((w, k) => {
      const size = Math.round((k === 0 ? 150 : 58 + 70 * Math.sqrt(w.count / max)) * (L.display.scale || 1));
      const lt = t - 0.15 - k * 0.08, p = ease.glide(seg(lt, 0, 0.9)), q = ease.exit(clamp(out * 1.4 - k * 0.04));
      const x = M;
      if (p > 0) {
        ctx.save(); ctx.globalAlpha = p * (1 - q); const yy = y + (1 - p) * 50 - q * 50;
        const fam = k === 0 ? L.em : L.display;
        font(ctx, size, fam.family, k === 0 ? fam.weight : Math.round(fam.weight * 0.85), fam.style || 'normal');
        const ww = ctx.measureText(w.word).width;
        if (k === 0) K.ink((c, dx, dy) => { font(ctx, size, fam.family, fam.weight, fam.style || 'normal'); ctx.fillStyle = L.glow ? A : c; ctx.fillText(w.word, x + dx, yy + dy); });
        else { ctx.fillStyle = L.ink; ctx.globalAlpha *= 0.4 + 0.6 * Math.sqrt(w.count / max); ctx.fillText(w.word, x, yy); }
        ctx.globalAlpha = p * (1 - q); font(ctx, 32, L.label.family, L.label.weight); ctx.fillStyle = k === 0 ? L.ink : L.sub;
        ctx.textAlign = 'right'; ctx.fillText(`×${fmt(w.count)}`, W - M, yy - (k === 0 ? size * 0.3 : 4)); ctx.textAlign = 'left';
        ctx.restore();
      }
      y += k === 0 ? size * 1.0 : size * 1.12;
    });
    K.caption(s.caption, 1640, t - 1.8, out);
  },

  typos(K, t, out, s, story) {
    const { ctx, L, A } = K; const ty = story.stats.typos.slice(0, 5);
    K.label('Typo hall of fame', M, 340, t, out);
    ty.forEach((x, k) => {
      const y = 560 + k * 175, lt = t - 0.2 - k * 0.12, p = ease.glide(seg(lt, 0, 0.8)), q = ease.exit(clamp(out * 1.4 - k * 0.05));
      if (p <= 0) return;
      ctx.save(); ctx.globalAlpha = p * (1 - q); ctx.translate((1 - p) * -60, -q * 60);
      K.ink((c, dx, dy) => { font(ctx, 104 * (L.display.scale || 1), L.display.family, L.display.weight); ctx.fillStyle = c; ctx.fillText(x.typo, M + dx, y + dy); });
      // strike-through draws on
      font(ctx, 104 * (L.display.scale || 1), L.display.family, L.display.weight);
      const tw = ctx.measureText(x.typo).width, sp = ease.snap(seg(lt, 0.45, 0.4));
      ctx.strokeStyle = A; ctx.lineWidth = 12; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(M - 6, y - 34); ctx.lineTo(M - 6 + (tw + 12) * sp, y - 40); ctx.stroke();
      font(ctx, 40, L.body.family, 600); ctx.fillStyle = L.sub;
      ctx.globalAlpha = p * (1 - q) * ease.glide(seg(lt, 0.6, 0.5));
      ctx.fillText(`→ ${x.fix}   ×${fmt(x.count)}`, M + tw + 40, y - 20);
      ctx.restore();
    });
    K.caption(s.caption, 1520, t - 1.6, out);
  },

  pushback(K, t, out, s, story) {
    const pb = story.stats.pushback, { ctx, L, A } = K;
    K.label('Times you pushed back', M, 380, t, out);
    K.number(pb.total, M, 680, 300, t, out, { align: 'left' });
    const chips = [['“no”', pb.no], ['“don’t” / “stop”', pb.dont], ['interrupted', pb.interrupts], ['rejected a tool', pb.rejections]].filter((c) => c[1] > 0);
    let x = M, y = 800;
    chips.forEach(([label, n], k) => {
      const p = spring(Math.max(0, t - 0.8 - k * 0.1), { freq: 1.6, damp: 0.6 }), q = ease.exit(clamp(out * 1.3));
      font(ctx, 40, L.body.family, 600); const txt = `${label}  ${fmt(n)}`, w = ctx.measureText(txt).width + 56;
      if (x + w > W - M) { x = M; y += 96; }
      ctx.save(); ctx.globalAlpha = clamp(p) * (1 - q); ctx.translate(x + w / 2, y + 36); ctx.scale(clamp(p, 0, 1.2), clamp(p, 0, 1.2));
      ctx.fillStyle = k === 0 ? A : L.faint; ctx.beginPath(); ctx.roundRect(-w / 2, -36, w, 72, 36); ctx.fill();
      ctx.fillStyle = L.ink; ctx.fillText(txt, -w / 2 + 28, 14); ctx.restore();
      x += w + 18;
    });
    K.caption(s.caption, 1180, t - 1.3, out);
    if (s.polite) K.caption(s.polite, 1520, t - 2.4, out);
  },

  teaser(K, t, out, s) {
    K.label('One more thing', W / 2, 760, t, out, { align: 'center' });
    K.title(s.caption, M, 940, 120, t - 0.2, out, { align: 'center', stagger: 0.08 });
  },

  personality(K, t, out, s, story) {
    const { ctx, L, A } = K; const pz = s.personality;
    K.label('Your AI personality', W / 2, 300, t, out, { align: 'center' });
    if (story.aura) drawAura(ctx, story.aura, W / 2, 760, 330, t, out, A, L);
    else drawSpirit(ctx, W / 2, 760, 300, t, out, A, L, story.seed + pz.id.length, K.pointer);
    // the name stays on one line (it wrapped into the caption for long names like "The Token Whale")
    const sc = L.display.scale || 1; let ts = 130;
    font(ctx, ts * sc, L.display.family, L.display.weight);
    while (ctx.measureText(pz.name).width > (W - 2 * M) * 0.97 && ts > 70) { ts -= 4; font(ctx, ts * sc, L.display.family, L.display.weight); }
    K.title(pz.name, M, 1240, ts, t - 1.0, out, { align: 'center', mark: false });
    K.caption(`*${s.earn}.*`, 1440, t - 1.8, out);
    K.caption(s.caption, 1660, t - 2.4, out, { size: 44 });
  },

  summary(K, t, out, s, story) {
    const { ctx, L, A } = K; const st = story.stats;
    K.label(`Your AI Wrapped · ${(st.range.end || '').slice(0, 4)}`, M, 250, t, out);
    K.title(`*${s.personality.name}.*`, M, 400, 100, t, out, { mark: true });
    const cells = [
      ['Prompts', fmt(st.totals.prompts)], ['Hours', fmt(st.totals.activeHours)],
      ['Peak hour', hourLabel(story.derived.peak)], ['Tokens', compact(st.totals.tokens.total)],
      story.hide?.includes('project') ? ['Longest streak', `${fmt(st.streak?.days || 0)} days`] : ['Top project', st.projects?.[0]?.name || '-'],
      story.hide?.includes('words') ? ['Sessions', fmt(st.totals.sessions)] : ['Word of the year', st.words?.[0]?.word || '-'],
    ];
    cells.forEach(([k, v], i) => {
      const cx = M + (i % 2) * 450, cy = 560 + Math.floor(i / 2) * 250, p = ease.glide(seg(t, 0.4 + i * 0.08, 0.8)), q = ease.exit(clamp(out * 1.3));
      if (p <= 0) return;
      ctx.save(); ctx.globalAlpha = p * (1 - q); ctx.translate(0, (1 - p) * 50);
      ctx.fillStyle = L.faint; ctx.beginPath(); ctx.roundRect(cx, cy, 430, 220, 36); ctx.fill();
      font(ctx, 28, L.label.family, L.label.weight); ctx.fillStyle = L.sub; if ('letterSpacing' in ctx) ctx.letterSpacing = '4px';
      ctx.fillText(k.toUpperCase(), cx + 36, cy + 64); if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
      let size = 88 * (L.display.scale || 1); font(ctx, size, L.display.family, L.display.weight);
      while (ctx.measureText(v).width > 360 && size > 30) { size -= 4; font(ctx, size, L.display.family, L.display.weight); }
      ctx.fillStyle = i === 0 ? (L.glow ? A : L.ink) : L.ink; ctx.fillText(v, cx + 36, cy + 170); ctx.restore();
    });
    // invitation
    const p = ease.glide(seg(t, 1.4, 0.9)), q = ease.exit(out);
    ctx.save(); ctx.globalAlpha = p * (1 - q);
    font(ctx, 46, L.em.family, L.em.weight, L.em.style || 'normal'); ctx.fillStyle = L.ink; ctx.textAlign = 'center';
    ctx.fillText('Make yours →', W / 2, 1450);
    font(ctx, 38, L.body.family, 650); ctx.fillText('github.com/thegreatLUCY/your-ai-wrapped', W / 2, 1515);
    font(ctx, 30, L.body.family, 500); ctx.fillStyle = L.sub; ctx.fillText('by @psychedelicflyn', W / 2, 1572);
    ctx.textAlign = 'left'; ctx.restore();
    if (st.demo) K.label('Demo data · not a real person', W / 2, 1760, t - 1.6, out, { align: 'center', size: 24 });
  },
};

// Airbrushed "AI spirit": multi-stop gradient body with a grainy dissolving rim
// and glowing white eyes that blink and look toward the pointer.
export function drawSpirit(ctx, x, y, R, t, out, accent, L, seed, pointer) {
  const p = spring(Math.max(0, t), { freq: 0.9, damp: 0.55 }), q = ease.exit(clamp(out * 1.2));
  if (p <= 0.001) return;
  const r = R * p * (1 - q * 0.3), bob = Math.sin(t * 1.6) * 14;
  ctx.save(); ctx.translate(x, y + bob); ctx.globalAlpha = 1 - q;
  // halo
  const halo = ctx.createRadialGradient(0, 0, r * 0.3, 0, 0, r * 1.7);
  halo.addColorStop(0, accent + 'AA'); halo.addColorStop(1, accent + '00');
  ctx.fillStyle = halo; ctx.beginPath(); ctx.arc(0, 0, r * 1.7, 0, Math.PI * 2); ctx.fill();
  // wobbly body
  const body = ctx.createRadialGradient(-r * 0.3, -r * 0.4, r * 0.1, 0, 0, r * 1.1);
  body.addColorStop(0, '#FFFFFF'); body.addColorStop(0.25, accent); body.addColorStop(0.75, L.glow ? '#1A1030' : L.ink); body.addColorStop(1, (L.glow ? '#1A1030' : L.ink) + '00');
  ctx.fillStyle = body; ctx.beginPath();
  for (let k = 0; k <= 64; k++) {
    const a = (k / 64) * Math.PI * 2, wob = 1 + 0.06 * Math.sin(a * 3 + t * 1.7 + seed) + 0.04 * Math.sin(a * 5 - t * 1.3);
    const px = Math.cos(a) * r * wob, py = Math.sin(a) * r * wob * 1.06; k ? ctx.lineTo(px, py) : ctx.moveTo(px, py);
  }
  ctx.fill();
  // dissolving grain rim
  for (let k = 0; k < 700; k++) {
    const a = hash(k + seed) * Math.PI * 2, d = r * (0.85 + hash(k * 3 + seed) * 0.45);
    ctx.globalAlpha = (1 - q) * (1 - (d / r - 0.85) / 0.45) * 0.55;
    ctx.fillStyle = k % 3 ? accent : '#fff'; ctx.fillRect(Math.cos(a) * d, Math.sin(a) * d * 1.06, 3, 3);
  }
  ctx.globalAlpha = 1 - q;
  // eyes
  const look = pointer ? [(pointer.x - 0.5) * 30, (pointer.y - 0.4) * 24] : [Math.sin(t * 0.7) * 16, 0];
  const blink = (t % 3.7) > 3.55 ? 0.15 : 1;
  for (const sx of [-1, 1]) {
    const ex = sx * r * 0.32 + look[0], ey = -r * 0.08 + look[1];
    const g = ctx.createRadialGradient(ex, ey, 0, ex, ey, r * 0.28);
    g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.35, 'rgba(255,255,255,.9)'); g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g; ctx.beginPath(); ctx.ellipse(ex, ey, r * 0.28, r * 0.28 * blink, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.ellipse(ex, ey, r * 0.075, r * 0.11 * blink, 0, 0, Math.PI * 2); ctx.fill();
  }
  ctx.restore();
}

// Generated aura portrait: masked into a soft circle that blooms in with a glow.
export function drawAura(ctx, img, x, y, R, t, out, accent, L) {
  const p = spring(Math.max(0, t), { freq: 0.9, damp: 0.6 }), q = ease.exit(clamp(out * 1.2));
  if (p <= 0.001) return;
  const r = R * clamp(p, 0, 1.15) * (1 - q * 0.2), bob = Math.sin(t * 1.6) * 10;
  ctx.save(); ctx.translate(x, y + bob); ctx.globalAlpha = 1 - q;
  const halo = ctx.createRadialGradient(0, 0, r * 0.6, 0, 0, r * 1.6);
  halo.addColorStop(0, accent + '99'); halo.addColorStop(1, accent + '00');
  ctx.fillStyle = halo; ctx.beginPath(); ctx.arc(0, 0, r * 1.6, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.clip();
  ctx.drawImage(img, -r, -r, r * 2, r * 2);
  ctx.restore();
}
