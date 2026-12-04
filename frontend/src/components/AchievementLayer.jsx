import { useEffect, useRef, useState } from 'react';

/*
 * <AchievementLayer events={[{ key, kind, meta }]} onShown={(key) => ...} />
 *
 * kind / meta:
 *   words         { count }          100, 200, 500, 1000, 1500, ...
 *   streak        { days }           30, 100, 200, 300, 365, 500, ...
 *   month_rank    { rank, month }    rank 1..3, month = "November"
 *   fastest_word  { time }           "00:18"
 *   fastest_day   { time }           "06:42"
 *
 * Mount once at the app root. Append new events whenever the backend returns them.
 * Dedupe across sessions/devices is the backend's job; this component only dedupes
 * by key within the page session. onShown fires when an achievement's toast appears.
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
  // rocket is drawn in 3 aligned layers (all lines are 13 chars) so each part gets its own color
  rocketBody: ['      __     ', '     / _\\__  ', '    <[_  _]>>', '     \\__/    '],
  rocketExhaust: ['             ', '=====        ', '====         ', '             '],
  rocketLabel: ['             ', '             ', '       WD    ', '             '],
};

// Sprite builders. ctx = { W, H, c, P }; P(x, y, char, color, vx, vy, gravity, life, size) spawns a particle.
const A = {
  rocket: ({ W, H, c, P }) => {
    const pos = (p) => [-160 + (W + 320) * p, H * 0.4 + Math.sin(p * 9) * 45];
    const mk = (lines, color, emit) => ({ lines, size: 30, color, dur: 3000, pos, emit });
    return [
      mk(ART.rocketBody, c.amber, (x, y) => {
        for (let i = 0; i < 2; i++) {
          P(x - 125, y + 22 + R() * 36, R() < 0.6 ? '·' : '∙', [c.orange, c.orange, c.crimson, c.pink][(R() * 4) | 0],
            -1 - R() * 1.5, (R() - 0.5) * 0.8, 0, 40, 18);
        }
        if (R() < 0.12) {
          P(x + (R() - 0.5) * 260, y + (R() - 0.5) * 200, R() < 0.5 ? '+' : '*', R() < 0.5 ? c.cyan : c.good, 0, -0.3, 0, 35, 16);
        }
      }),
      mk(ART.rocketExhaust, c.orange),
      mk(ART.rocketLabel, c.cyan),
    ];
  },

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
};
const late = (a, d) => a.map((s) => ({ ...s, delay: (s.delay || 0) + d }));
const big = (a) => a.map((s) => ({ ...s, size: s.size * 1.4 }));

// Event -> toast text, tier (queue priority) and art.
function describe(e) {
  const m = e.meta || {};
  switch (e.kind) {
    case 'words':
      return { t: `${m.count} WORDS`, u: 'solved since you joined', tier: m.count >= 1500 ? 3 : 2, art: A.rocket };
    case 'streak': {
      const n = m.days;
      return { t: `${n} DAY STREAK`, u: 'all words played', tier: n >= 300 ? 3 : 2,
        art: (x) => n >= 300 ? [...big(A.flame(x)), ...late(A.vformation(x), 1800)] : n >= 100 ? big(A.flame(x)) : A.flame(x) };
    }
    case 'month_rank':
      return { t: `#${m.rank} OF ${String(m.month || '').toUpperCase()}`, u: 'monthly leaderboard', tier: m.rank === 1 ? 3 : 2,
        art: (x) => A.crown(x, m.rank) };
    case 'fastest_word':
      return { t: 'NEW FASTEST WORD', u: m.time || '', tier: 2, art: A.vformation };
    case 'fastest_day':
      return { t: 'NEW FASTEST DAY', u: m.time || '', tier: 3, art: A.vformation };
    case 'one_try':
      return { t: 'SOLVED IN 1 TRY', u: m.time || '', tier: 3, art: A.vformation };
    case 'two_try':
      return { t: 'SOLVED IN 2 TRIES', u: m.time || '', tier: 2, art: A.vformation };
    default:
      return null;
  }
}

const CSS = `
@keyframes ach-in{from{transform:translate(-50%,160%)}to{transform:translate(-50%,0)}}
@keyframes ach-out{to{transform:translate(-50%,160%)}}
.ach-toast{position:fixed;left:50%;bottom:calc(28px + env(safe-area-inset-bottom,0px));z-index:1000;transform:translate(-50%,0);
background:var(--surface,#2f2f2f);color:var(--text,#f1efe6);border:2px dashed var(--amber,#eaec61);border-radius:6px;
padding:14px 22px;min-width:240px;max-width:92vw;text-align:center;font-family:${MONO};cursor:pointer;
animation:ach-in .35s cubic-bezier(.2,1.2,.4,1),ach-out .3s ease-in 4.5s forwards}
.ach-toast .t{font-weight:700;font-size:1.15rem;color:var(--amber,#eaec61);letter-spacing:.02em}
.ach-toast .s{font-size:.78rem;color:var(--muted,#a9a79d);margin-top:4px}
@media (prefers-reduced-motion:reduce){.ach-toast{animation:ach-out .3s ease-in 4.5s forwards}}`;

export default function AchievementLayer({ events = [], onShown }) {
  const cv = useRef(null);
  const st = useRef({ W: 0, H: 0, sprites: [], parts: [], raf: 0, queue: [], busy: false, seen: new Set(), timer: 0 });
  const shown = useRef(onShown);
  useEffect(() => {
    shown.current = onShown;
  }, [onShown]);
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

    s.play = (art) => {
      const P = (x, y, ch, c, vx, vy, g, l, size) => s.parts.push({ x, y, ch, c, vx, vy, g, l, m: l, s: size || 16 });
      const t = performance.now();
      art({ W: s.W, H: s.H, c: colors(), P }).forEach((sp) => s.sprites.push({ ...sp, t0: t + (sp.delay || 0) }));
      if (!s.raf) s.raf = requestAnimationFrame(tick);
    };
    return () => { removeEventListener('resize', resize); cancelAnimationFrame(s.raf); clearTimeout(s.timer); };
  }, []);

  // Queue: biggest tier first, one at a time
  useEffect(() => {
    const s = st.current;
    const fresh = events.filter((e) => e?.key && !s.seen.has(e.key) && describe(e));
    if (!fresh.length) return;
    fresh.forEach((e) => s.seen.add(e.key));
    s.queue.push(...fresh.map((e) => ({ e, d: describe(e) })));
    s.queue.sort((a, b) => b.d.tier - a.d.tier);

    const pump = () => {
      if (s.busy || !s.queue.length) return;
      s.busy = true;
      const { e, d } = s.queue.shift();
      const id = e.key;
      setToast({ id, t: d.t, u: d.u });
      shown.current?.(e.key);
      if (!RM()) s.play(d.art);
      setTimeout(() => setToast((cur) => (cur && cur.id === id ? null : cur)), 4900);
      s.timer = setTimeout(() => { s.busy = false; pump(); }, 4200);
    };
    pump();
  }, [events]);

  return (
    <>
      <style>{CSS}</style>
      <canvas ref={cv} aria-hidden="true" style={{ position: 'fixed', inset: 0, width: '100%', height: '100%', pointerEvents: 'none', zIndex: 999 }} />
      {toast && (
        <div key={toast.id} className="ach-toast" role="status" aria-live="polite" onClick={() => setToast(null)}>
          <div className="t">{toast.t}</div>
          {toast.u && <div className="s">{toast.u}</div>}
        </div>
      )}
    </>
  );
}
