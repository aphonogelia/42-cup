import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { formatTime } from '../lib/formatTime.js';
import './Stats.css';

function formatDateLabel(dateStr) {
  return new Date(`${dateStr}T00:00:00`).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
  });
}

function StatGroup({ title, children, bare = false, className = '' }) {
  return (
    <div className={`stats-group${className ? ` ${className}` : ''}`}>
      <p className="stats-group-title">{title}</p>
      {bare ? children : <div className="stats-cols">{children}</div>}
    </div>
  );
}

function StatBlock({ value, label, sub }) {
  return (
    <div className="stat-block">
      <span className="stat-block-value">{value}</span>
      <span className="stat-block-label">{label}</span>
      {sub && <span className="stat-block-sub">{sub}</span>}
    </div>
  );
}

function GeneralCard({ data }) {
  const solved = data.wordsFound ?? 0;
  const counts = [1, 2, 3, 4, 5, 6].map((n) => data.guessDistribution?.[n] ?? 0);
  const tries = counts.reduce((sum, count, i) => sum + count * (i + 1), 0);
  const avgTries = solved > 0 ? tries / solved : null;

  return (
    <StatGroup title="General" className="stats-area-general">
      <StatBlock
        value={avgTries != null ? avgTries.toFixed(1) : '—'}
        label="Average tries"
      />
      <StatBlock
        value={data.fastestDay ? formatTime(data.fastestDay.total_time) : '—'}
        label="Fastest day"
        sub={data.fastestDay ? `All 5 · ${formatDateLabel(data.fastestDay.draw_date)}` : null}
      />
      <StatBlock
        value={data.fastestSolve ? formatTime(data.fastestSolve.time_seconds) : '—'}
        label="Fastest word"
        sub={data.fastestSolve ? data.fastestSolve.answer : null}
      />
    </StatGroup>
  );
}

// The median anchors the spread; deciles and quartiles stay small so long
// values like "4m 10s" still fit on one line in a half-width card.
const TIME_MARKS = [
  { key: 'd1', label: 'd1' },
  { key: 'q1', label: 'q1' },
  { key: 'median', label: 'median' },
  { key: 'q3', label: 'q3' },
  { key: 'd9', label: 'd9' },
];

// Deploy-window fallback: an older backend still returns the quartiles only.
function timePercentiles(data) {
  if (data.wordTimePercentiles) return data.wordTimePercentiles;
  const quartiles = data.wordTimeQuartiles ?? {};
  return { d1: null, q1: quartiles.q1, median: quartiles.q2, q3: quartiles.q3, d9: null };
}

function TimeCard({ data }) {
  const times = timePercentiles(data);

  return (
    <StatGroup title="Time per word" bare className="stats-area-time">
      <div className="time-marks">
        {TIME_MARKS.map(({ key, label }) => (
          <div className={`time-mark${key === 'median' ? ' time-mark--median' : ''}`} key={key}>
            <span className="time-mark-value">{formatTime(times[key])}</span>
            <span className="time-mark-label">{label}</span>
          </div>
        ))}
      </div>
    </StatGroup>
  );
}

function DistributionCard({ data }) {
  const solved = data.wordsFound ?? 0;
  const played = data.wordsStarted ?? 0;
  const missed = Math.max(0, played - solved);
  const counts = [1, 2, 3, 4, 5, 6].map((n) => data.guessDistribution?.[n] ?? 0);
  const max = Math.max(...counts, missed, 1);
  const solvedPct = played > 0 ? (solved / played) * 100 : null;
  // Keep a non-zero bar visible: one word out of hundreds is still a sliver.
  const barWidth = (count) => (count > 0 ? Math.max((count / max) * 100, 2) : 0);
  let cumulative = 0;

  return (
    <StatGroup title="Guess distribution" bare className="stats-area-distri">
      <div className="distribution-head">
        <span className="distribution-pct">
          {solvedPct != null ? `${solvedPct.toFixed(1)}%` : '—'}
        </span>
        <span className="distribution-sub">{solved} of {played} words solved</span>
      </div>

      <div className="guesses-list">
        {counts.map((count, i) => {
          const freq = played > 0 ? (count / played) * 100 : 0;
          cumulative += count;
          const cum = played > 0 ? (cumulative / played) * 100 : 0;

          return (
            <div className="guess-row" key={i + 1}>
              <span className="guess-n">{i + 1}</span>
              <div className="guess-track">
                <div className="guess-bar" style={{ width: `${barWidth(count)}%` }} />
              </div>
              <span className="guess-count">{count}</span>
              <span className="guess-pct" title="Share of played words">{freq.toFixed(0)}%</span>
              <span className="guess-cum" title="Cumulative share">{cum.toFixed(0)}%</span>
            </div>
          );
        })}

        <div className="guess-row guess-row--missed">
          <span className="guess-n">{"404"}</span>
          <div className="guess-track">
            <div className="guess-bar" style={{ width: `${barWidth(missed)}%` }} />
          </div>
          <span className="guess-count">{missed}</span>
          <span className="guess-pct" title="Share of played words">
            {played > 0 ? ((missed / played) * 100).toFixed(0) : 0}%
          </span>
          <span className="guess-cum" title="Cumulative share">100%</span>
        </div>
      </div>
    </StatGroup>
  );
}

function StreaksCard({ data }) {
  const rows = [
    { key: 'played', label: 'Played', streak: data.streakPlayed },
    { key: 'solved', label: 'All solved', streak: data.streakSolved },
  ];

  return (
    <StatGroup title="Streaks" bare className="stats-area-streaks">
      <div className="streak-table">
        <div className="streak-head">
          <span />
          <span>Current</span>
          <span>Best</span>
        </div>
        {rows.map(({ key, label, streak }) => (
          <div className="streak-row" key={key}>
            <span className="streak-name">{label}</span>
            <span className="streak-number">{streak?.current ?? 0}</span>
            <span className="streak-number">{streak?.longest ?? 0}</span>
          </div>
        ))}
      </div>
    </StatGroup>
  );
}

const ORDINALS = { 1: '1st', 2: '2nd', 3: '3rd' };

function monthName(month) {
  return new Date(`${month}-01T00:00:00`).toLocaleDateString(undefined, {
    month: 'long',
    year: 'numeric',
  });
}

// Daily counts as three centered stats, then one line per monthly top-3 finish.
function PodiumLines({ top1, top3, top5, monthlyRanks, total }) {
  const daily = [
    { rank: 1, count: top1 },
    { rank: 3, count: top3 },
    { rank: 5, count: top5 },
  ].filter((line) => line.count > 0);

  if (monthlyRanks.length === 0 && daily.length === 0) {
    return <p className="podium-empty">No podium finishes yet.</p>;
  }

  return (
    <div className="podium-lines">
      {daily.length > 0 && (
        <div className="podium-section">
          <p className="podium-section-label">Daily</p>
          <div className="podium-summary">
            {daily.map(({ rank, count }) => (
              <div className="podium-stat" key={rank}>
                <span className="podium-stat-count">{count}×</span>
                <span className="podium-stat-label">Top {rank}</span>
                {total > 0 && (
                  <span className="podium-stat-pct">{Math.round((count / total) * 100)}%</span>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {monthlyRanks.length > 0 && (
        <div className="podium-section">
          <p className="podium-section-label">Monthly</p>
          {monthlyRanks.map(({ month, rank }) => (
            <p className="podium-month" key={month}>
              You ranked <span className="podium-month-rank">{ORDINALS[rank]}</span> in {monthName(month)}
            </p>
          ))}
        </div>
      )}
    </div>
  );
}

// Dev-only: ?stats=demo paints the cards with sample numbers, so the layout can
// be checked without waiting on a real account. Never in a build.
const DEMO_STATS = import.meta.env.DEV
  ? {
      wordsFound: 590,
      wordsStarted: 625,
      guessDistribution: { 1: 1, 2: 23, 3: 96, 4: 191, 5: 182, 6: 97 },
      fastestDay: { total_time: 133, draw_date: '2026-09-30' },
      fastestSolve: { time_seconds: 0, answer: 'stare' },
      wordTimePercentiles: { d1: 8, q1: 30, median: 55, q3: 115, d9: 250 },
      top1: 7,
      top3: 33,
      top5: 57,
      monthlyRanks: [
        { month: '2026-11', rank: 1 },
        { month: '2026-09', rank: 3 },
      ],
      daysStarted: 125,
      streakPlayed: { current: 124, longest: 124 },
      streakSolved: { current: 3, longest: 10 },
    }
  : null;

const DEMO_MODE =
  Boolean(DEMO_STATS) && new URLSearchParams(window.location.search).get('stats') === 'demo';

export default function Stats({ isGuest = false }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (DEMO_MODE) {
      setData(DEMO_STATS);
      return;
    }

    let cancelled = false;
    api
      .stats()
      .then((d) => !cancelled && setData(d))
      .catch((err) => !cancelled && setError(err.message));
    return () => {
      cancelled = true;
    };
  }, []);

  if (error) return <div className="stats-error">{error}</div>;
  if (!data) {
    return (
      <div className="ledger-loading" aria-busy="true">
        <div className="loader" aria-label="Loading" role="status" />
      </div>
    );
  }

  return (
    <div className="stats-page">
      <div className="stats-col">
        <GeneralCard data={data} />

        <TimeCard data={data} />

        {(!isGuest || DEMO_MODE) && (
          <StatGroup title="Podium finishes" bare className="stats-area-podium">
            <PodiumLines
              top1={data.top1}
              top3={data.top3}
              top5={data.top5}
              monthlyRanks={data.monthlyRanks ?? []}
              total={data.daysStarted ?? 0}
            />
          </StatGroup>
        )}
      </div>

      <div className="stats-col">
        <DistributionCard data={data} />

        <StreaksCard data={data} />
      </div>
    </div>
  );
}
