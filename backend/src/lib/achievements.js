import { supabase } from '../supabase.js';
import { getBerlinDateKey } from './dailyDraw.js';
import { computeStats } from './stats.js';
import { fetchAll } from './fetchAll.js';
import { monthlyRankForUser } from '../routes/leaderboard.js';

// Milestones are stored as rows in user_achievements and are earned once: the
// insert is the claim. Everything in here works on the same definitions as the
// stats API (valid_results + computeStats), never on a second counting rule.

export const WORDS_MILESTONES = [100];
export const WORDS_STEP = 100;
export const STREAK_MILESTONES = [7, 14, 30, 50, 75, 100, 150, 200];
export const STREAK_STEP = 50;

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

// All milestones <= value: the fixed ones first, then every `step`.
export function thresholdsUpTo(value, milestones, step) {
  if (!Number.isFinite(value) || value <= 0) return [];

  const reached = [];
  for (const milestone of milestones) {
    if (milestone > value) break;
    reached.push(milestone);
  }

  const last = milestones[milestones.length - 1] ?? 0;
  for (let next = last + step; next <= value; next += step) reached.push(next);

  return reached;
}

export const wordThresholds = (solved) => thresholdsUpTo(solved, WORDS_MILESTONES, WORDS_STEP);
export const streakThresholds = (days) => thresholdsUpTo(days, STREAK_MILESTONES, STREAK_STEP);

export const wordKey = (count) => `words_${count}`;
export const streakKey = (days) => `streak_${days}`;
export const monthKey = (month) => `month_${month}`;
export const fastestWordKey = (wordId) => `fastest_word_${wordId}`;
export const fastestDayKey = (drawDate) => `fastest_day_${drawDate}`;
export const oneTryKey = (wordId) => `one_try_${wordId}`;
export const twoTryKey = (wordId) => `two_try_${wordId}`;

// 'YYYY-MM-DD' -> the 'YYYY-MM' of the month before it (Berlin date key in).
export function previousMonthKey(dateKey) {
  const [year, month] = dateKey.split('-').map(Number);
  const prevYear = month === 1 ? year - 1 : year;
  const prevMonth = month === 1 ? 12 : month - 1;
  return `${prevYear}-${String(prevMonth).padStart(2, '0')}`;
}

export function monthLabel(month) {
  const index = Number(month.slice(5, 7)) - 1;
  return MONTH_NAMES[index] ?? '';
}

// Seconds -> "1:05". Same compact clock as formatClock() in the frontend.
export function formatClock(seconds) {
  const total = Math.round(Number(seconds));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

// The same numbers GET /api/stats/me sees: valid_results (flagged days gone,
// unfinished past words = failed) plus the per-day word totals from `words`.
// `words` only changes when a day is drawn, so its per-day count is cached for
// a few minutes: without it every achievement check scans the whole draw table,
// which grows by 5 rows a day forever.
const DAY_COUNTS_TTL_MS = 5 * 60_000;
const dayCountsCache = new WeakMap(); // db -> { value, expiresAt }

async function loadDateCounts(db) {
  const cached = dayCountsCache.get(db);
  if (cached && cached.expiresAt > Date.now()) return cached.value;

  const dateRows = await fetchAll(() =>
    db.from('words').select('draw_date').order('draw_date', { ascending: true }).order('id')
  );

  const countsMap = new Map();
  for (const row of dateRows) {
    countsMap.set(row.draw_date, (countsMap.get(row.draw_date) ?? 0) + 1);
  }
  const dateCounts = [...countsMap.entries()]
    .map(([draw_date, total]) => ({ draw_date, total }))
    .sort((a, b) => a.draw_date.localeCompare(b.draw_date));

  dayCountsCache.set(db, { value: dateCounts, expiresAt: Date.now() + DAY_COUNTS_TTL_MS });
  return dateCounts;
}

export async function loadUserStats(db, userId, todayKey = getBerlinDateKey()) {
  const [dateCounts, results] = await Promise.all([
    loadDateCounts(db),
    fetchAll(() =>
      db
        .from('valid_results')
        .select(
          'word_result_id, word_id, status, nb_tries, time_seconds, draw_date, order_index, answer'
        )
        .eq('user_id', userId)
        .order('word_result_id')
    ),
  ]);

  return { results, dateCounts, stats: computeStats(results, dateCounts, todayKey) };
}

// "Faster than every previous solved word" is strictly faster, and needs at
// least one previous solve. Returns seconds or null.
export function fastestWordSeconds(results, current) {
  if (!current || current.status !== 'solved' || current.time_seconds == null) return null;

  let best = Infinity;
  let previousCount = 0;
  for (const row of results) {
    if (row.word_id === current.word_id) continue;
    if (row.status !== 'solved' || row.time_seconds == null) continue;
    previousCount++;
    best = Math.min(best, Number(row.time_seconds));
  }

  if (previousCount === 0) return null;

  const time = Number(current.time_seconds);
  return time < best ? time : null;
}

// A completed day is every word of that day solved (same rule as
// computeStats.fastestDay). The comparison excludes the current day entirely,
// so the just-finished day is never compared to itself.
export function fastestDaySeconds(results, dateCounts, drawDate, todayKey) {
  const total = dateCounts.find((day) => day.draw_date === drawDate)?.total ?? 0;
  if (total === 0) return null;

  const dayResults = results.filter((row) => row.draw_date === drawDate);
  if (dayResults.filter((row) => row.status === 'solved').length !== total) return null;

  const time = dayResults.reduce((sum, row) => sum + (Number(row.time_seconds) || 0), 0);

  const previous = computeStats(
    results.filter((row) => row.draw_date !== drawDate),
    dateCounts.filter((day) => day.draw_date !== drawDate),
    todayKey
  ).fastestDay;

  if (!previous) return null;
  return time < Number(previous.total_time) ? time : null;
}

async function isFlaggedUser(db, userId) {
  const { data, error } = await db
    .from('flagged_users')
    .select('user_id')
    .eq('user_id', userId)
    .limit(1)
    .maybeSingle();

  if (error) throw error;
  return Boolean(data);
}

async function existingKeys(db, userId, prefix) {
  const { data, error } = await db
    .from('user_achievements')
    .select('key')
    .eq('user_id', userId)
    .like('key', `${prefix}%`);

  if (error) throw error;
  return new Set((data ?? []).map((row) => row.key));
}

// "insert ... on conflict do nothing returning *": PostgREST's
// resolution=ignore-duplicates is exactly that, and it returns only the rows
// this request actually inserted. Two devices racing produce one winner and one
// empty result, which is the one-time guarantee.
async function insertNewRows(db, rows) {
  if (rows.length === 0) return [];

  const { data, error } = await db
    .from('user_achievements')
    .upsert(rows, { onConflict: 'user_id,key', ignoreDuplicates: true })
    .select('key, kind, meta, seeded');

  if (error) throw error;
  return data ?? [];
}

// Insert every missing milestone. Only the one the counter sits on exactly is
// an event: a missing milestone below the current value was passed while no
// check ran (backfill not run, day played elsewhere), so it is written with
// seeded = true instead of replaying old history. Lower silent repairs never
// suppress a real crossing.
async function insertMilestone({ db, userId, kind, value, thresholds, keyFor, metaFor, prefix }) {
  if (thresholds.length === 0) return null;

  const known = await existingKeys(db, userId, prefix);
  const missing = thresholds.filter((threshold) => !known.has(keyFor(threshold)));
  if (missing.length === 0) return null;

  const reached = thresholds[thresholds.length - 1] === value ? value : null;
  const rows = missing.map((threshold) => ({
    user_id: userId,
    key: keyFor(threshold),
    kind,
    meta: metaFor(threshold),
    seeded: threshold !== reached,
  }));

  const inserted = await insertNewRows(db, rows);
  if (reached == null) return null;

  const event = inserted.find((row) => row.seeded === false && row.key === keyFor(reached));
  return event ? { key: event.key, kind: event.kind, meta: event.meta } : null;
}

// Rank of the previous month, computed once per user per month. The first check
// always leaves the row behind — a rank 1-3 as the event, anything else
// (rank 4+, unqualified, never on the board) as a silent marker — so the
// monthly board is never queried again for that month. A month that is not the
// previous one is never looked at. The rank comes from the 42 board, which has
// no guest rows, so guests skip this step entirely.
async function monthRankAchievement({ db, userId, today }) {
  const previous = previousMonthKey(today);
  const key = monthKey(previous);

  const known = await existingKeys(db, userId, 'month_');
  // existingKeys is prefix-filtered; the exact key test keeps it independent of
  // anything else stored under month_.
  if (known.has(key)) return null;

  const rank = await monthlyRankForUser(userId, previous, { db, today });
  const seeded = rank == null || rank > 3;

  const inserted = await insertNewRows(db, [
    { user_id: userId, key, kind: 'month_rank', meta: { rank: rank ?? null }, seeded },
  ]);

  if (inserted.length === 0 || seeded) return null;
  return { key, kind: 'month_rank', meta: { rank, month: monthLabel(previous) } };
}

export async function checkAchievements({
  db = supabase,
  userId,
  trigger,
  wordId,
  isGuest = false,
  today = getBerlinDateKey(),
}) {
  const [flagged, data] = await Promise.all([
    isFlaggedUser(db, userId),
    loadUserStats(db, userId, today),
  ]);

  if (flagged) return [];

  const achievements = [];

  const words = await insertMilestone({
    db,
    userId,
    kind: 'words',
    value: data.stats.wordsFound,
    thresholds: wordThresholds(data.stats.wordsFound),
    keyFor: wordKey,
    metaFor: (count) => ({ count }),
    prefix: 'words_',
  });
  if (words) achievements.push(words);

  const streak = await insertMilestone({
    db,
    userId,
    kind: 'streak',
    value: data.stats.streakPlayed.longest,
    thresholds: streakThresholds(data.stats.streakPlayed.longest),
    keyFor: streakKey,
    metaFor: (days) => ({ days }),
    prefix: 'streak_',
  });
  if (streak) achievements.push(streak);

  const numericWordId = Number(wordId);
  const current =
    trigger === 'solve' && Number.isInteger(numericWordId)
      ? data.results.find((row) => row.word_id === numericWordId)
      : null;

  if (current?.status === 'solved') {
    // Solved on the first or second try, keyed by word: every occurrence is its
    // own event, and the key stops a retried request from repeating it.
    if (current.nb_tries === 1 || current.nb_tries === 2) {
      const oneTry = current.nb_tries === 1;
      const key = oneTry ? oneTryKey(current.word_id) : twoTryKey(current.word_id);
      const [row] = await insertNewRows(db, [
        {
          user_id: userId,
          key,
          kind: oneTry ? 'one_try' : 'two_try',
          meta: { time: formatClock(current.time_seconds) },
        },
      ]);
      if (row) achievements.push({ key: row.key, kind: row.kind, meta: row.meta });
    }

    const fastestWord = fastestWordSeconds(data.results, current);
    if (fastestWord != null) {
      const key = fastestWordKey(current.word_id);
      const [row] = await insertNewRows(db, [
        { user_id: userId, key, kind: 'fastest_word', meta: { time: formatClock(fastestWord) } },
      ]);
      if (row) achievements.push({ key: row.key, kind: row.kind, meta: row.meta });
    }

    const fastestDay = fastestDaySeconds(data.results, data.dateCounts, current.draw_date, today);
    if (fastestDay != null) {
      const key = fastestDayKey(current.draw_date);
      const [row] = await insertNewRows(db, [
        { user_id: userId, key, kind: 'fastest_day', meta: { time: formatClock(fastestDay) } },
      ]);
      if (row) achievements.push({ key: row.key, kind: row.kind, meta: row.meta });
    }
  }

  if (!isGuest) {
    const month = await monthRankAchievement({ db, userId, today });
    if (month) achievements.push(month);
  }

  return achievements;
}
