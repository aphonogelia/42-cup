import { useEffect, useRef, useState } from 'react';

/*
 * <AchievementLayer events={[{ key, kind, meta }]} onShown={(key) => ...} onBusyChange={(busy) => ...} />
 *
 * kind / meta:
 *   words         { count }          100, 200, 300, ... (every 100)
 *   streak        { days }           7, 14, 30, 50, 75, ... (+50 after 200)
 *   month_rank    { rank, month }    rank 1..3, month = "November"
 *   fastest_word  { time }           "0:18"
 *   fastest_day   { time }           "6:42"
 *   one_try       { time }           word found on the 1st guess
 *   two_try       { time }           word found on the 2nd guess
 *
 * Mount once at the app root. Append new events whenever the backend returns them.
 * Dedupe across sessions/devices is the backend's job; this component only dedupes
 * by key within the page session.
 *
 * onShown(key)        fires when an achievement's toast appears.
 * onBusyChange(busy)  true as soon as an event is accepted (before its animation starts),
 *                     false once the last queued animation has finished. Use it to hide or
 *                     disable the "next word" button while an animation plays.
 *
 * Colors come from CSS variables (with fallbacks):
 *   --amber --good --crimson --muted --surface --text   (existing)
 *   --cyan --orange --pink                              (new accents)
 */

const MONO = "'JetBrains Mono', ui-monospace, Menlo, Consolas, monospace";
const R = Math.random;
const RM = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

const bounce = (t) => {
  const n = 7.5625, d = 2.75;
  if (t < 1 / d) return n * t * t;
  if (t < 2 / d) return n * (t -= 1.5 / d) * t + 0.75;
  if (t < 2.5 / d) return n * (t -= 2.25 / d) * t + 0.9375;
  return n * (t -= 2.625 / d) * t + 0.984375;
};
const ease = (t) => 1 - Math.pow(1 - Math.min(1, Math.max(0, t)), 3);

const hex = (h, f) => (/^#[0-9a-f]{6}$/i.test(h) ? h : f);
const mix = (a, b, t) => {
  const x = [1, 3, 5].map((i) => parseInt(a.slice(i, i + 2), 16));
  const y = [1, 3, 5].map((i) => parseInt(b.slice(i, i + 2), 16));
  return `rgb(${x.map((v, i) => Math.round(v + (y[i] - v) * t)).join(',')})`;
};

const rgba = (h, a) => `rgba(${[1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)).join(',')},${a})`;

const colors = () => {
  const s = getComputedStyle(document.documentElement);
  const g = (v, f) => s.getPropertyValue(v).trim() || f;
  return {
    amber: g('--amber', '#eaec61'), good: g('--good', '#0fbd49'), crimson: g('--crimson', '#EF476F'),
    cyan: g('--cyan', '#4CC9F0'), orange: g('--orange', '#FF9F43'), pink: g('--pink', '#FF6FA3'),
  };
};

const ART = {
  crown: (r) => ['  _   _   _  ', ' | \\_/ \\_/ | ', ` |    ${r}    | `, ' |_________| '],
  plane: [' \\\\ ', '=={>', ' // '],
  flame: ['    (    ', '   ) )   ', '  ( ( )  ', '  ) \\_/( ', ' (  )  )  ', '  \\_____/ '],
  // Lightning bolt ASCII art by Gilo94 (signature line left out); 21 columns wide, tip at the bottom left.
  bolt: [
    '             zeeeeee-',
    '            z$$$$$$"',
    '           d$$$$$$"',
    '          d$$$$$P',
    '         d$$$$$P',
    '        $$$$$$"',
    '      .$$$$$$"',
    '     .$$$$$$"',
    '    4$$$$$$$$$$$$$"',
    '   z$$$$$$$$$$$$$"',
    '   """""""3$$$$$"',
    '         z$$$$P',
    '        d$$$$"',
    '      .$$$$$"',
    '     z$$$$$"',
    '    z$$$$P',
    '   d$$$$$$$$$$"',
    '  *******$$$"',
    '       .$$$"',
    '      .$$"',
    '     4$P"',
    '    z$"',
    '   zP',
    '  z"',
  ],
  // clover: all lines are 15 chars, stem on column 7
  clover: ['    .-. .-.    ', '   (   |   )   ', ' .-.:  |  ;,-. ', "(_ __`.|.'_ __)", '(    ./Y\\.    )', " `-.-' | `-.-' ", '       |       ', '       |       '],
};

// Sprite builders. ctx = { W, H, c, P }; P(x, y, char, color, vx, vy, gravity, life, size) spawns a particle.
const A = {
  crown: ({ W, H, c, P }, rank) => {
    const col = { 1: c.amber, 2: c.cyan, 3: c.orange }[rank] || c.amber;
    return [{
      lines: ART.crown(rank), size: 34, color: col, dur: 2600,
      pos: (p) => [W / 2, -80 + (H * 0.38 + 80) * bounce(Math.min(1, p * 1.6))],
      emit: (x, y, p) => {
        if (p > 0.35 && R() < 0.5) {
          const a = R() * 6.28, q = 60 + R() * 70;
          P(x + Math.cos(a) * q, y + Math.sin(a) * q * 0.6 + 20, R() < 0.5 ? '*' : '+', R() < 0.5 ? col : c.pink, 0, -0.4, 0, 30, 14 + R() * 10);
        }
      },
    }];
  },

  vformation: ({ W, H, c, P }) => {
    const cs = [c.amber, c.orange, c.orange, c.pink, c.pink];
    return [[0, 0], [-70, -46], [-70, 46], [-140, -92], [-140, 92]].map((o, i) => ({
      lines: ART.plane, size: 24, color: cs[i], dur: 3400,
      pos: (p) => [-120 + (W + 300) * p + o[0], H * 0.4 + o[1] + Math.sin(p * 6) * 20],
      emit: (x, y) => { if (R() < 0.5) P(x - 40, y + 14, '·', cs[i], -0.6, 0, 0, 30, 14); },
    }));
  },

  // The ASCII bolt, fixed on the page. It is redrawn every frame as single-glyph particles,
  // so it can flicker: flash, dark, flash, a short afterglow, a long flickering hold, then it dies out.
  // Sparks burst from the tip (bottom left) on each of the first three flashes.
  bolt: ({ W, H, c, P }) => {
    const n = ART.bolt.length;
    const lh = Math.max(16, Math.min(33, (H * 0.7) / n)), sz = lh / 1.1, cw = sz * 0.6;
    const Am = hex(c.amber, '#eaec61'), Cy = hex(c.cyan, '#4CC9F0');
    const left = W / 2 - (21 * cw) / 2, top = H * 0.12;
    const fired = [false, false, false];
    const vis = (p) => {
      if (p < 0.06) return 1;
      if (p < 0.12) return 0;
      if (p < 0.18) return 1;
      if (p < 0.24) return 0.12;
      if (p < 0.62) return R() < 0.85 ? 1 : 0.35;
      return Math.max(0, 1 - (p - 0.62) / 0.38) * (R() < 0.6 ? 1 : 0.25);
    };
    return [{
      lines: [], size: sz, color: '#000', dur: 1700,
      pos: () => [0, 0],
      emit: (x0, y0, p) => {
        const a = vis(p), j = a < 1 ? (R() - 0.5) * 6 : 0;
        [0, 0.12, 0.24].forEach((t, i) => {
          if (p >= t && !fired[i]) {
            fired[i] = true;
            for (let k = 0; k < 18; k++) {
              P(left + 2 * cw, top + n * lh, R() < 0.5 ? '*' : '+', R() < 0.5 ? c.amber : c.orange,
                (R() - 0.5) * 7, -1 - R() * 5, 0.25, 30, 14 + R() * 8);
            }
          }
        });
        if (a < 0.03) return;
        ART.bolt.forEach((l, r) => {
          for (let i = 0; i < l.length; i++) {
            if (l[i] !== ' ') P(left + i * cw + j, top + (r + 1) * lh, l[i], rgba(Am, l[i] === '$' ? a * 0.8 : a), 0, 0, 0, 2, sz);
          }
        });
        if (a > 0.5) {
          for (let g = 0; g < 6; g++) {
            const r = (R() * n) | 0, l = ART.bolt[r], first = l.search(/\S/), last = l.length - 1;
            P(left + (R() < 0.5 ? first - 1 - R() * 2 : last + 1 + R() * 2) * cw + j, top + (r + 1) * lh, '·', rgba(Cy, a * 0.6), 0, 0, 0, 2, 20);
          }
        }
      },
    }];
  },

  flame: ({ W, H, c, P }) => [{
    lines: ART.flame, size: 36, color: c.crimson, dur: 2800,
    pos: (p) => {
      const e = 1 - Math.pow(1 - Math.min(1, p * 1.5), 3);
      return [W / 2 + Math.sin(p * 14) * 6, H + 60 - H * 0.62 * e + (p > 0.7 ? (p - 0.7) * H * 0.9 : 0)];
    },
    emit: (x, y) => {
      for (let i = 0; i < 2; i++) {
        P(x + (R() - 0.5) * 90, y + R() * 30, ["^", "'", '.', '*'][(R() * 4) | 0], [c.amber, c.orange, c.crimson][(R() * 3) | 0],
          (R() - 0.5) * 1.2, -1.4 - R() * 1.6, 0.02, 50, 14 + R() * 8);
      }
    },
  }],

  // Appears in the center, grows while spinning ~2 turns, settles upright, holds, shrinks away.
  // The clover is redrawn every frame as single-glyph particles so it can rotate; sparkles go blue -> green.
  clover: ({ W, H, c, P }) => {
    const sz = 28, cw = sz * 0.6, lh = sz * 1.12;
    const C = hex(c.cyan, '#4CC9F0'), G = hex(c.good, '#0fbd49');
    return [{
      lines: [], size: sz, color: '#000', dur: 3600,
      pos: () => [W / 2, H * 0.4],
      emit: (x, y, p) => {
        const ang = (1 - ease(p / 0.45)) * 12.57;
        const k = Math.max(0.01, (p > 0.85 ? 1 - (p - 0.85) / 0.15 : 1) * ease(p / 0.3));
        const ca = Math.cos(ang), sa = Math.sin(ang);
        ART.clover.forEach((l, r) => {
          for (let i = 0; i < l.length; i++) {
            const ch = l[i];
            if (ch === ' ') continue;
            const lx = (i - 7) * cw * k, ly = (r - 3.5) * lh * k;
            P(x + lx * ca - ly * sa - (cw * k) / 2, y + lx * sa + ly * ca + sz * k * 0.3, ch, c.good, 0, 0, 0, 2, sz * k);
          }
        });
        if (p > 0.1 && R() < 0.6) {
          for (let i = 0; i < 2; i++) {
            const a = R() * 6.28, rr = 70 + R() * 100;
            P(x + Math.cos(a) * rr * k, y + Math.sin(a) * rr * 0.85 * k, ['*', '+', '·'][(R() * 3) | 0], mix(C, G, R()),
              (R() - 0.5) * 0.4, -0.4 - R() * 0.4, 0, 30 + R() * 20, 12 + R() * 10);
          }
        }
      },
    }];
  },
};
const late = (a, d) => a.map((s) => ({ ...s, delay: (s.delay || 0) + d }));
const big = (a) => a.map((s) => ({ ...s, size: s.size * 1.4 }));

// The accent is the toast border and title colour: it follows the art that plays,
// so the announcement and the animation read as one thing. CSS variables, not
// resolved colours, so a theme change reaches the toast too.
const ACCENT = {
  amber: 'var(--amber, #eaec61)',
  good: 'var(--good, #0fbd49)',
  crimson: 'var(--crimson, #EF476F)',
  cyan: 'var(--cyan, #4CC9F0)',
  orange: 'var(--orange, #FF9F43)',
};

// Event -> toast text, tier (queue priority), accent and art.
function describe(e) {
  const m = e.meta || {};
  switch (e.kind) {
    case 'words':
      return {
        t: `${m.count} WORDS SOLVED`, u: 'since you joined',
        tier: m.count >= 1500 ? 3 : 2, accent: ACCENT.amber, art: A.vformation,
      };
    case 'streak': {
      const n = m.days;
      return {
        t: `${n} DAY STREAK`, u: 'all words played', tier: n >= 300 ? 3 : 2, accent: ACCENT.crimson,
        art: (x) => n >= 300 ? [...big(A.flame(x)), ...late(A.vformation(x), 1800)] : n >= 100 ? big(A.flame(x)) : A.flame(x),
      };
    }
    case 'month_rank':
      return {
        t: `#${m.rank} IN ${String(m.month || '').toUpperCase()}`, u: 'monthly leaderboard',
        tier: m.rank === 1 ? 3 : 2, accent: { 1: ACCENT.amber, 2: ACCENT.cyan, 3: ACCENT.orange }[m.rank] || ACCENT.amber,
        art: (x) => A.crown(x, m.rank),
      };
    case 'fastest_word':
      return { t: 'NEW FASTEST WORD', u: m.time || '', tier: 2, accent: ACCENT.amber, art: A.bolt };
    case 'fastest_day':
      return { t: 'NEW FASTEST DAY', u: m.time || '', tier: 3, accent: ACCENT.amber, art: A.bolt };
    case 'one_try':
      return { t: 'SOLVED IN 1 TRY', u: m.time || '', tier: 3, accent: ACCENT.good, art: A.clover };
    case 'two_try':
      return { t: 'SOLVED IN 2 TRIES', u: m.time || '', tier: 2, accent: ACCENT.good, art: A.clover };
    default:
      return null;
  }
}

const CSS = `
@keyframes ach-in{from{transform:translate(-50%,160%)}to{transform:translate(-50%,0)}}
@keyframes ach-out{to{transform:translate(-50%,160%)}}
.ach-toast{position:fixed;left:50%;bottom:calc(28px + env(safe-area-inset-bottom,0px));z-index:1000;transform:translate(-50%,0);
background:var(--surface,#2f2f2f);color:var(--text,#f1efe6);border:2px dashed var(--ach-accent,var(--amber,#eaec61));border-radius:6px;
padding:14px 22px;min-width:240px;max-width:92vw;text-align:center;font-family:${MONO};cursor:pointer;
animation:ach-in .35s cubic-bezier(.2,1.2,.4,1),ach-out .3s ease-in var(--ach-out,4.5s) forwards}
.ach-toast .t{font-weight:700;font-size:1.15rem;color:var(--ach-accent,var(--amber,#eaec61));letter-spacing:.02em}
.ach-toast .s{font-size:.78rem;color:var(--muted,#a9a79d);margin-top:4px}
@media (prefers-reduced-motion:reduce){.ach-toast{animation:ach-out .3s ease-in var(--ach-out,4.5s) forwards}}`;

export default function AchievementLayer({ events = [], onShown, onBusyChange }) {
  const cv = useRef(null);
  const st = useRef({ W: 0, H: 0, sprites: [], parts: [], raf: 0, queue: [], busy: false, busyOn: false, seen: new Set(), timer: 0 });
  const shown = useRef(onShown);
  const busyCb = useRef(onBusyChange);
  useEffect(() => {
    shown.current = onShown;
    busyCb.current = onBusyChange;
  }, [onShown, onBusyChange]);
  const [toast, setToast] = useState(null);

  // Canvas engine
  useEffect(() => {
    const s = st.current, canvas = cv.current, cx = canvas.getContext('2d');
    const resize = () => {
      const d = window.devicePixelRatio || 1;
      s.W = innerWidth; s.H = innerHeight;
      canvas.width = s.W * d; canvas.height = s.H * d;
      cx.setTransform(d, 0, 0, d, 0, 0);
    };
    resize();
    addEventListener('resize', resize);

    const tick = (now) => {
      cx.clearRect(0, 0, s.W, s.H);
      s.sprites = s.sprites.filter((sp) => {
        const p = (now - sp.t0) / sp.dur;
        if (p < 0) return true;
        if (p > 1) return false;
        const [x, y] = sp.pos(p);
        cx.font = `${sp.size}px ${MONO}`; cx.fillStyle = sp.color; cx.globalAlpha = 1;
        const w = Math.max(0, ...sp.lines.map((l) => cx.measureText(l).width));
        sp.lines.forEach((l, i) => cx.fillText(l, x - w / 2, y + i * sp.size * 1.12));
        sp.emit?.(x, y, p);
        return true;
      });
      s.parts = s.parts.filter((q) => {
        if (--q.l <= 0) return false;
        q.x += q.vx; q.y += q.vy; q.vy += q.g;
        cx.globalAlpha = Math.min(1, (q.l / q.m) * 1.6);
        cx.fillStyle = q.c; cx.font = `${q.s}px ${MONO}`; cx.fillText(q.ch, q.x, q.y);
        return true;
      });
      cx.globalAlpha = 1;
      s.raf = s.sprites.length || s.parts.length ? requestAnimationFrame(tick) : 0;
      if (!s.raf) cx.clearRect(0, 0, s.W, s.H);
    };

    // Starts an animation and returns how long it lasts (ms).
    s.play = (art) => {
      const P = (x, y, ch, c, vx, vy, g, l, size) => s.parts.push({ x, y, ch, c, vx, vy, g, l, m: l, s: size || 16 });
      const t = performance.now();
      const list = art({ W: s.W, H: s.H, c: colors(), P });
      list.forEach((sp) => s.sprites.push({ ...sp, t0: t + (sp.delay || 0) }));
      if (!s.raf) s.raf = requestAnimationFrame(tick);
      return Math.max(0, ...list.map((sp) => (sp.delay || 0) + sp.dur));
    };
    // StrictMode re-runs this effect after cancelling the frame above. Sprites
    // queued by an earlier play() are still in the ref, so pick the loop back up.
    if (s.sprites.length || s.parts.length) s.raf = requestAnimationFrame(tick);

    return () => {
      removeEventListener('resize', resize);
      cancelAnimationFrame(s.raf);
      // StrictMode runs this cleanup once on mount and re-runs the effect: a
      // stale handle here would stop s.play() from ever scheduling a frame.
      s.raf = 0;
      // s.timer belongs to the queue, not to this effect: clearing it here killed
      // the queue right after the first toast whenever the effect re-ran.
    };
  }, []);

  // Queue: biggest tier first, one at a time
  useEffect(() => {
    const s = st.current;
    const notify = (v) => {
      if (s.busyOn !== v) { s.busyOn = v; busyCb.current?.(v); }
    };
    const fresh = events.filter((e) => e?.key && !s.seen.has(e.key) && describe(e));
    if (!fresh.length) return;
    fresh.forEach((e) => s.seen.add(e.key));
    s.queue.push(...fresh.map((e) => ({ e, d: describe(e) })));
    s.queue.sort((a, b) => b.d.tier - a.d.tier);
    notify(true);

    const pump = () => {
      if (s.busy || !s.queue.length) return;
      s.busy = true;
      const { e, d } = s.queue.shift();
      const id = e.key;
      const ms = RM() ? 3200 : s.play(d.art);
      setToast({ id, t: d.t, u: d.u, accent: d.accent, ms });
      shown.current?.(e.key);
      setTimeout(() => setToast((cur) => (cur && cur.id === id ? null : cur)), ms + 900);
      s.timer = setTimeout(() => {
        s.busy = false;
        if (s.queue.length) pump();
        else notify(false);
      }, ms);
    };
    // Exposed so the toast can be clicked through: skip the current card and
    // start the next one now instead of waiting for its timer.
    s.pump = pump;
    s.notify = notify;
    pump();
  }, [events]);

  const skipToast = () => {
    const s = st.current;
    clearTimeout(s.timer);
    s.busy = false;
    setToast(null);
    if (s.queue.length) s.pump?.();
    else s.notify?.(false);
  };

  return (
    <>
      <style>{CSS}</style>
      <canvas ref={cv} aria-hidden="true" style={{ position: 'fixed', inset: 0, width: '100%', height: '100%', pointerEvents: 'none', zIndex: 999 }} />
      {toast && (
        <div key={toast.id} className="ach-toast" role="status" aria-live="polite"
          style={{ '--ach-accent': toast.accent, '--ach-out': `${(toast.ms + 600) / 1000}s` }} onClick={skipToast}
          title="Skip to the next achievement">
          <div className="t">{toast.t}</div>
          {toast.u && <div className="s">{toast.u}</div>}
        </div>
      )}
    </>
  );
}
