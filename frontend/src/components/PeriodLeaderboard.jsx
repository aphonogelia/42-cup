import { useEffect, useState } from 'react';
import { api, isJoinRequired } from '../api.js';
import { formatClock } from '../lib/formatTime.js';
import AlertModal from './AlertModal.jsx';
import './Leaderboard.css';

const fetchPeriod = (isMonthly, month, scope) =>
  isMonthly ? api.leaderboardMonthly(month, scope) : api.leaderboardGlobal(scope);

function monthLabel(monthKey) {
  const [y, m] = monthKey.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
}

const formatPct = (v) => (v == null ? '—' : `${Number(v).toFixed(1)}%`);
const formatTries = (v) => (v == null ? '—' : Number(v).toFixed(1));
// The score is a plain number (seconds / 60, lower is better), not a clock time.
const formatScore = (v) => (v == null ? '—' : (Number(v) / 60).toFixed(2));

function NavArrow({ direction }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <polyline points={direction === 'left' ? '15 18 9 12 15 6' : '9 18 15 12 9 6'} />
    </svg>
  );
}

export default function PeriodLeaderboard({ mode, viewerId, scope, me, refreshToken, onJoinRequired, scopeSwitch }) {
  const isMonthly = mode === 'monthly';
  const isOpen = scope === 'open';
  const [months, setMonths] = useState(null); // monthly board only, newest first
  const [month, setMonth] = useState(null); // null = whatever the server defaults to
  // The payload is tagged with the scope it was fetched for. Open rows carry no
  // login/user_id and 42 rows carry no handle, so rendering one scope's rows
  // under the other scope's flag blanks the player column and collides the keys.
  const [payload, setPayload] = useState(null);
  const data = payload?.scope === scope ? payload.value : null;
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [retryToken, setRetryToken] = useState(0);

  // One request, no prerequisite: the monthly board carries the months the
  // picker may list, so nothing has to load before the board does.
  useEffect(() => {
    let cancelled = false;

    setLoading(true);
    setError('');

    fetchPeriod(isMonthly, month, scope)
      .then((d) => {
        if (cancelled) return;
        setPayload({ scope, value: d });
        setError('');
        if (isMonthly) setMonths(d.months ?? null);
        setLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setLoading(false);
        if (isJoinRequired(err)) {
          onJoinRequired();
          return;
        }
        setError(err.message);
      });

    // Quiet refresh on focus and every 2 minutes. Same endpoint, so the picker
    // picks up a month that reached the threshold while the tab stayed open.
    const refresh = () => {
      if (document.visibilityState !== 'visible') return;
      fetchPeriod(isMonthly, month, scope)
        .then((d) => {
          if (cancelled) return;
          setPayload({ scope, value: d });
          setError('');
          if (isMonthly) setMonths(d.months ?? null);
        })
        .catch((err) => {
          if (!cancelled && isJoinRequired(err)) onJoinRequired();
        });
    };

    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    const intervalId = window.setInterval(refresh, 120_000);

    return () => {
      cancelled = true;
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
      window.clearInterval(intervalId);
    };
  }, [isMonthly, month, scope, refreshToken, retryToken, onJoinRequired]);

  // The picker's selection. Before the user picks a month the server chooses it
  // and returns it in the payload, so nothing has to be written back to state
  // (writing it back would refetch the same board).
  const activeMonth = isMonthly ? month ?? data?.month ?? null : null;
  const monthIdx = months && activeMonth ? months.indexOf(activeMonth) : -1;
  const olderMonth = monthIdx !== -1 ? months[monthIdx + 1] ?? null : null;
  const newerMonth = monthIdx > 0 ? months[monthIdx - 1] : null;

  const rows = data?.rows ?? [];
  const thresholds = data?.thresholds;
  // Players below the day threshold come back from the API with rank null; they are not shown.
  const ranked = rows.filter((r) => r.rank != null);

  const loader = (
    <div className="ledger-loading" aria-busy="true">
      <div className="loader" aria-label="Loading" role="status" />
    </div>
  );

  let body;
  if (!data && error) {
    // Cold failure: there are no rows to keep, so the error replaces the
    // spinner instead of spinning forever behind a toast.
    body = (
      <div className="empty-state" role="alert">
        <p className="period-error">{error}</p>
        <button
          type="button"
          className="info-btn"
          onClick={() => setRetryToken((n) => n + 1)}
        >
          Retry
        </button>
      </div>
    );
  } else if (!data) {
    body = loader;
  } else if (ranked.length === 0) {
    body =
      rows.length === 0 ? (
        <div className="empty-state">
          {isMonthly && thresholds?.minDays
            ? `The monthly ledger opens once a month has ${thresholds.minDays} days.`
            : 'No entries yet. Be the first.'}
        </div>
      ) : (
        <p className="period-note">
          Nobody has reached {thresholds?.minDays} complete days yet.
        </p>
      );
  } else {
    body = (
      <div className={`period-list${loading ? ' is-refreshing' : ''}`}>
        <div className="period-head" aria-hidden="true">
          <span />
          <span>Player</span>
          <span title="Solve rate">Solved</span>
          <span title="Average tries">Tries</span>
          <span title="Median time per solved word">Median</span>
          <span title="Score, lower is better">Score</span>
        </div>

        {ranked.map((row) => {
          // Open rows carry no user_id: "me" is the handle from /api/auth/me.
          const isYou = isOpen
            ? Boolean(me?.handle) && row.handle?.toLowerCase() === me.handle.toLowerCase()
            : Boolean(viewerId) && row.user_id === viewerId;
          const rowKey = isOpen ? row.handle : row.user_id;
          const classes = ['period-row'];
          if (isYou) classes.push('is-you');

          return (
            <div className={classes.join(' ')} key={rowKey}>
              <span className="rank">{row.rank}</span>
              <span className="login">
                {!isOpen && row.avatar_url ? (
                  <img className="leaderboard-avatar" src={row.avatar_url} alt="" referrerPolicy="no-referrer" />
                ) : null}
                <span className="login-name">{isOpen ? row.handle : row.login}</span>
              </span>
              <span className="period-num">{formatPct(row.solve_rate)}</span>
              <span className="period-num">{formatTries(row.avg_tries)}</span>
              <span className="period-num">{formatClock(row.median_time)}</span>
              <span className="period-score">{formatScore(row.score)}</span>
            </div>
          );
        })}
      </div>
    );
  }

  return (
    <div>
      <AlertModal message={data ? error : ''} onClose={() => setError('')} />

      {isMonthly ? (
        // Same controls row as the daily board: switch left, month picker right.
        // Always mounted so the switch never disappears while months load.
        <div className="ledger-date-picker ledger-date-picker-controls">
          {scopeSwitch}
          {months && months.length > 0 && activeMonth && (
            <div className="ledger-date-picker-nav">
              {/* aria-disabled instead of disabled so keyboard focus isn't dropped */}
              <button
                type="button"
                className="ledger-date-nav"
                onClick={() => olderMonth && setMonth(olderMonth)}
                aria-disabled={!olderMonth}
                aria-label="Previous month"
                title="Previous month"
              >
                <NavArrow direction="left" />
              </button>

              <span className="ledger-month-label" aria-live="polite">
                {monthLabel(activeMonth)}
              </span>

              <button
                type="button"
                className="ledger-date-nav"
                onClick={() => newerMonth && setMonth(newerMonth)}
                aria-disabled={!newerMonth}
                aria-label="Next month"
                title="Next month"
              >
                <NavArrow direction="right" />
              </button>
            </div>
          )}
        </div>
      ) : (
        scopeSwitch && <div className="ledger-switch-row">{scopeSwitch}</div>
      )}

      {body}
    </div>
  );
}