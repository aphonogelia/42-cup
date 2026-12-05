import test from 'node:test';
import assert from 'node:assert/strict';

process.env.JWT_SECRET ??= 'test-secret';
process.env.FORTYTWO_CLIENT_ID ??= 'test';
process.env.FORTYTWO_CLIENT_SECRET ??= 'test';
process.env.FORTYTWO_CALLBACK_URL ??= 'http://localhost/callback';
process.env.SUPABASE_URL ??= 'http://127.0.0.1:54321';
process.env.SUPABASE_SERVICE_ROLE_KEY ??= 'test';

const {
  wordThresholds,
  streakThresholds,
  previousMonthKey,
  monthLabel,
  formatClock,
  checkAchievements,
} = await import('../src/lib/achievements.js');

const TODAY = '2026-12-01'; // previous month is 2026-11
const USER = 'u-1';

// --- pure rules ---------------------------------------------------------------

test('word milestones: every 100 from 100, forever', () => {
  assert.deepEqual(wordThresholds(0), []);
  assert.deepEqual(wordThresholds(99), []);
  assert.deepEqual(wordThresholds(100), [100]);
  assert.deepEqual(wordThresholds(499), [100, 200, 300, 400]);
  assert.deepEqual(wordThresholds(500), [100, 200, 300, 400, 500]);
  assert.deepEqual(wordThresholds(1000).at(-1), 1000);
  assert.deepEqual(wordThresholds(3600).at(-1), 3600);
});

test('streak milestones: 7 14 30 50 75 100 150 200, then every 50', () => {
  assert.deepEqual(streakThresholds(6), []);
  assert.deepEqual(streakThresholds(7), [7]);
  assert.deepEqual(streakThresholds(14), [7, 14]);
  assert.deepEqual(streakThresholds(200), [7, 14, 30, 50, 75, 100, 150, 200]);
  assert.deepEqual(streakThresholds(349), [7, 14, 30, 50, 75, 100, 150, 200, 250, 300]);
  assert.deepEqual(streakThresholds(640), [7, 14, 30, 50, 75, 100, 150, 200, 250, 300, 350, 400, 450, 500, 550, 600]);
});

test('previous month key and its English label stay on the Berlin calendar', () => {
  assert.equal(previousMonthKey('2026-12-01'), '2026-11');
  assert.equal(previousMonthKey('2026-01-15'), '2025-12');
  assert.equal(previousMonthKey('2026-03-31'), '2026-02');
  assert.equal(monthLabel('2026-11'), 'November');
});

test('formatClock matches the existing frontend clock format', () => {
  assert.equal(formatClock(18), '0:18');
  assert.equal(formatClock(402), '6:42');
  assert.equal(formatClock(65), '1:05');
  assert.equal(formatClock(59.6), '1:00');
});

// --- fake PostgREST -----------------------------------------------------------

function createFakeDb({ words = [], results = [], flags = [], periodRows = [], achievements = [] } = {}) {
  const tables = {
    words,
    valid_results: results,
    flagged_users: flags,
    user_achievements: achievements,
  };
  const calls = { monthly: 0 };

  function builder(table) {
    const filters = [];
    let limit = null;
    let operation = null;

    const selectRows = () => {
      const rows = tables[table].filter((row) => filters.every((match) => match(row)));
      return limit == null ? rows : rows.slice(0, limit);
    };

    const run = () => {
      if (!operation) return { data: selectRows(), error: null };

      if (operation.kind === 'upsert') {
        const conflictCols = operation.onConflict.split(',');
        const inserted = [];
        for (const row of operation.rows) {
          const exists = tables[table].some((existing) =>
            conflictCols.every((column) => existing[column] === row[column])
          );
          if (exists && operation.ignoreDuplicates) continue;
          const stored = { meta: {}, seeded: false, ...row };
          tables[table].push(stored);
          inserted.push(stored);
        }
        return { data: inserted, error: null };
      }

      const rows = selectRows();
      for (const row of rows) Object.assign(row, operation.patch);
      return { data: rows, error: null };
    };

    const api = {
      select() { return api; },
      eq(column, value) { filters.push((row) => row[column] === value); return api; },
      in(column, values) { filters.push((row) => values.includes(row[column])); return api; },
      like(column, pattern) {
        const body = pattern
          .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
          .replace(/%/g, '.*');
        const re = new RegExp(`^${body}$`);
        filters.push((row) => re.test(String(row[column])));
        return api;
      },
      order() { return api; },
      limit(count) { limit = count; return api; },
      range(from, to) {
        return Promise.resolve({ data: selectRows().slice(from, to + 1), error: null });
      },
      maybeSingle() {
        return Promise.resolve({ data: selectRows()[0] ?? null, error: null });
      },
      upsert(rows, options = {}) {
        operation = {
          kind: 'upsert',
          rows,
          onConflict: options.onConflict,
          ignoreDuplicates: Boolean(options.ignoreDuplicates),
        };
        return api;
      },
      update(patch) { operation = { kind: 'update', patch }; return api; },
      then(resolve, reject) { return Promise.resolve(run()).then(resolve, reject); },
    };

    return api;
  }

  return {
    tables,
    calls,
    from(table) { return builder(table); },
    rpc() {
      calls.monthly++;
      return Promise.resolve({ data: periodRows, error: null });
    },
  };
}

const word = (id, drawDate, orderIndex) => ({ id, draw_date: drawDate, order_index: orderIndex });
const solved = (wordId, drawDate, timeSeconds, orderIndex = 1, nbTries = 3) => ({
  user_id: USER,
  word_id: wordId,
  word_result_id: `wr-${wordId}`,
  status: 'solved',
  nb_tries: nbTries,
  time_seconds: timeSeconds,
  draw_date: drawDate,
  order_index: orderIndex,
  answer: 'tests',
});

const check = (db, options = {}) =>
  checkAchievements({ db, userId: USER, today: TODAY, ...options });

// --- solve / personal bests ---------------------------------------------------

test('the very first solve returns nothing (no previous word or day)', async () => {
  const db = createFakeDb({
    words: [word(1, '2026-12-01', 1)],
    results: [solved(1, '2026-12-01', 20)],
  });

  assert.deepEqual(await check(db, { trigger: 'solve', wordId: '1' }), []);
  // The month marker is written silently; no personal-best row is.
  assert.deepEqual(
    db.tables.user_achievements.filter((row) => row.kind.startsWith('fastest_')),
    []
  );
});

test('beating the previous best word returns fastest_word once', async () => {
  const db = createFakeDb({
    words: [word(1, '2026-11-30', 1), word(2, '2026-12-01', 1), word(3, '2026-12-01', 2)],
    results: [solved(1, '2026-11-30', 30), solved(2, '2026-12-01', 20)],
  });

  // Day 2026-12-01 has 2 words, only one solved: no fastest_day.
  const first = await check(db, { trigger: 'solve', wordId: '2' });
  assert.deepEqual(first, [{ key: 'fastest_word_2', kind: 'fastest_word', meta: { time: '0:20' } }]);

  // A retry / second device / reload returns nothing.
  assert.deepEqual(await check(db, { trigger: 'solve', wordId: '2' }), []);
});

test('matching (not beating) the best word returns nothing', async () => {
  const db = createFakeDb({
    words: [word(1, '2026-11-30', 1), word(2, '2026-12-01', 1), word(3, '2026-12-01', 2)],
    results: [solved(1, '2026-11-30', 20), solved(2, '2026-12-01', 20)],
  });

  assert.deepEqual(await check(db, { trigger: 'solve', wordId: '2' }), []);
});

test('a one-try solve returns one_try, a two-try solve returns two_try', async () => {
  const db = createFakeDb({
    words: [
      word(1, '2026-11-30', 1), word(2, '2026-12-01', 1), word(3, '2026-12-01', 2),
    ],
    // 1 was solved in 5 tries, 2 on the first try, 3 on the second.
    results: [
      solved(1, '2026-11-30', 40, 1, 5),
      solved(2, '2026-12-01', 20, 1, 1),
      solved(3, '2026-12-01', 30, 2, 2),
    ],
  });

  const firstTry = await check(db, { trigger: 'solve', wordId: '2' });
  assert.deepEqual(firstTry.find((a) => a.kind === 'one_try'), {
    key: 'one_try_2', kind: 'one_try', meta: { time: '0:20' },
  });

  const secondTry = await check(db, { trigger: 'solve', wordId: '3' });
  assert.deepEqual(secondTry.find((a) => a.kind === 'two_try'), {
    key: 'two_try_3', kind: 'two_try', meta: { time: '0:30' },
  });

  // The claim is per word: re-checking the same word never repeats it.
  assert.equal((await check(db, { trigger: 'solve', wordId: '3' })).filter((a) => a.kind === 'two_try').length, 0);
});

test('completing a day faster than every previous day returns fastest_day', async () => {
  const db = createFakeDb({
    words: [
      word(1, '2026-11-30', 1), word(2, '2026-11-30', 2),
      word(3, '2026-12-01', 1), word(4, '2026-12-01', 2),
    ],
    // 2026-11-30: 20 + 30 = 50. 2026-12-01: 21 + 22 = 43.
    // The last word (22s) is not faster than the best word (20s), so the only
    // achievement is the day.
    results: [
      solved(1, '2026-11-30', 20, 1), solved(2, '2026-11-30', 30, 2),
      solved(3, '2026-12-01', 21, 1), solved(4, '2026-12-01', 22, 2),
    ],
  });

  assert.deepEqual(
    await check(db, { trigger: 'solve', wordId: '4' }),
    [{ key: 'fastest_day_2026-12-01', kind: 'fastest_day', meta: { time: '0:43' } }]
  );
  assert.deepEqual(await check(db, { trigger: 'solve', wordId: '4' }), []);
});

// --- milestones ---------------------------------------------------------------

function manySolved(count) {
  const words = [];
  const results = [];
  for (let day = 0; day < count; day++) {
    const date = new Date(Date.UTC(2026, 0, 1 + day)).toISOString().slice(0, 10);
    const first = day * 2 + 1;
    words.push(word(first, date, 1), word(first + 1, date, 2));
    // one of two words solved: the day is never complete, so the streak stays 0
    results.push(solved(first, date, 40, 1));
  }
  return { words, results };
}

test('crossing two word milestones stores the lower one seeded and returns only the highest', async () => {
  const db = createFakeDb(manySolved(200));

  const earned = await check(db, { trigger: 'open' });
  assert.deepEqual(earned, [{ key: 'words_200', kind: 'words', meta: { count: 200 } }]);

  const rows = db.tables.user_achievements;
  assert.equal(rows.find((row) => row.key === 'words_100').seeded, true);
  assert.equal(rows.find((row) => row.key === 'words_200').seeded, false);

  assert.deepEqual(await check(db, { trigger: 'open' }), []);
});

test('a missing lower milestone is repaired silently when the highest one is already stored', async () => {
  const db = createFakeDb({
    ...manySolved(600),
    achievements: [
      { user_id: USER, key: 'words_600', kind: 'words', meta: { count: 600 }, seeded: false },
    ],
  });

  // thresholds are 100..600; the one the counter sits on is already stored, so
  // every missing lower milestone is a silent repair, not a new achievement.
  assert.deepEqual(await check(db, { trigger: 'open' }), []);
  for (const n of [100, 200, 300, 400, 500]) {
    assert.equal(db.tables.user_achievements.find((row) => row.key === `words_${n}`).seeded, true);
  }
});

test('after the backfill, a long-time player gets nothing on open', async () => {
  // 40 consecutive complete days (2 words each) followed by 440 days where only
  // one of two words was solved: 520 solved words, best streak 40.
  const words = [];
  const results = [];
  let wordId = 1;

  for (let day = 0; day < 40; day++) {
    const date = new Date(Date.UTC(2025, 0, 1 + day)).toISOString().slice(0, 10);
    words.push(word(wordId, date, 1), word(wordId + 1, date, 2));
    results.push(solved(wordId, date, 40, 1), solved(wordId + 1, date, 50, 2));
    wordId += 2;
  }
  for (let day = 0; day < 440; day++) {
    const date = new Date(Date.UTC(2025, 2, 1 + day)).toISOString().slice(0, 10);
    words.push(word(wordId, date, 1), word(wordId + 1, date, 2));
    results.push(solved(wordId, date, 40, 1));
    wordId += 2;
  }

  // Same rows the backfill writes. The previous month is deliberately not
  // seeded: it is announced on the first open.
  const seededRows = [
    ...wordThresholds(520).map((count) => ({
      user_id: USER, key: `words_${count}`, kind: 'words', meta: { count }, seeded: true,
    })),
    ...streakThresholds(40).map((days) => ({
      user_id: USER, key: `streak_${days}`, kind: 'streak', meta: { days }, seeded: true,
    })),
  ];

  // The player is not on November's board in this fixture.
  const db = createFakeDb({
    words,
    results,
    achievements: seededRows,
    periodRows: periodRows.filter((row) => row.user_id !== USER),
  });
  const before = db.tables.user_achievements.length;

  assert.deepEqual(await check(db, { trigger: 'open' }), []);

  // The only new row is the silent month marker, written once.
  assert.equal(db.tables.user_achievements.length, before + 1);
  const marker = db.tables.user_achievements.find((row) => row.key === 'month_2026-11');
  assert.equal(marker.seeded, true);
  assert.deepEqual(marker.meta, { rank: null });
});

test('a word milestone below the current count is stored silently, never replayed', async () => {
  // 560 solved words, no backfill rows: 500 is history, not a new event.
  const db = createFakeDb(manySolved(560));

  assert.deepEqual(await check(db, { trigger: 'open' }), []);

  for (const key of ['words_100', 'words_200', 'words_500']) {
    assert.equal(db.tables.user_achievements.find((row) => row.key === key).seeded, true);
  }
});

test('a streak milestone below the best streak is stored silently, never replayed', async () => {
  // 40 consecutive complete days: best streak 40, 80 solved words (no word
  // milestone yet).
  const words = [];
  const results = [];
  for (let day = 0; day < 40; day++) {
    const date = new Date(Date.UTC(2026, 0, 1 + day)).toISOString().slice(0, 10);
    words.push(word(day * 2 + 1, date, 1), word(day * 2 + 2, date, 2));
    results.push(solved(day * 2 + 1, date, 40, 1), solved(day * 2 + 2, date, 50, 2));
  }

  const db = createFakeDb({ words, results });
  assert.deepEqual(await check(db, { trigger: 'open' }), []);

  assert.equal(db.tables.user_achievements.find((row) => row.key === 'streak_30').seeded, true);
  assert.equal(db.tables.user_achievements.some((row) => row.kind === 'words'), false);
});

// --- monthly rank -------------------------------------------------------------

const periodRows = [
  { user_id: 'a', score: 10, median_time: 5, days_complete: 30, qualified: true },
  { user_id: USER, score: 20, median_time: 6, days_complete: 30, qualified: true },
  { user_id: 'c', score: 30, median_time: 7, days_complete: 30, qualified: true },
  { user_id: 'd', score: 40, median_time: 8, days_complete: 30, qualified: true },
];

test('rank 2 in the previous month returns month_rank once', async () => {
  const db = createFakeDb({ periodRows });

  assert.deepEqual(await check(db, { trigger: 'open' }), [
    { key: 'month_2026-11', kind: 'month_rank', meta: { rank: 2, month: 'November' } },
  ]);
  assert.equal(db.calls.monthly, 1);
  assert.deepEqual(await check(db, { trigger: 'open' }), []);
  assert.equal(db.calls.monthly, 1);
});

test('a second check in the same month does not query the monthly board again', async () => {
  const db = createFakeDb({ periodRows });

  await check(db, { trigger: 'open' });
  assert.equal(db.calls.monthly, 1);

  await check(db, { trigger: 'open' });
  assert.equal(db.calls.monthly, 1);

  await check(db, { trigger: 'solve', wordId: '999' });
  assert.equal(db.calls.monthly, 1);
});

test('rank 4 is stored silently and never returned', async () => {
  const rows = periodRows.map((row) => (row.user_id === USER ? { ...row, score: 45 } : row));
  rows.push({ user_id: 'e', score: 50, median_time: 9, days_complete: 30, qualified: true });

  const db = createFakeDb({ periodRows: rows });
  assert.deepEqual(await check(db, { trigger: 'open' }), []);

  const stored = db.tables.user_achievements.find((row) => row.key === 'month_2026-11');
  assert.equal(stored.seeded, true);
  assert.deepEqual(stored.meta, { rank: 4 });
});

test('an unqualified month leaves a silent marker and is computed only once', async () => {
  const db = createFakeDb({
    periodRows: [
      { user_id: USER, score: 10, median_time: 5, days_complete: 2, qualified: false },
      { user_id: 'a', score: 20, median_time: 6, days_complete: 30, qualified: true },
    ],
  });

  assert.deepEqual(await check(db, { trigger: 'open' }), []);
  assert.equal(db.calls.monthly, 1);

  const marker = db.tables.user_achievements.find((row) => row.key === 'month_2026-11');
  assert.equal(marker.seeded, true);
  assert.deepEqual(marker.meta, { rank: null });

  assert.deepEqual(await check(db, { trigger: 'open' }), []);
  assert.equal(db.calls.monthly, 1);
});

test('a guest skips the 42 monthly board and gets no marker', async () => {
  const db = createFakeDb({ periodRows });

  assert.deepEqual(await check(db, { trigger: 'open', isGuest: true }), []);
  assert.equal(db.calls.monthly, 0);
  assert.equal(db.tables.user_achievements.length, 0);
});

test('a guest still earns word milestones', async () => {
  const db = createFakeDb(manySolved(100));

  assert.deepEqual(await check(db, { trigger: 'open', isGuest: true }), [
    { key: 'words_100', kind: 'words', meta: { count: 100 } },
  ]);
  assert.equal(db.calls.monthly, 0);
});

// --- excluded users -----------------------------------------------------------

test('a flagged user gets nothing and nothing is written', async () => {
  const db = createFakeDb({
    ...manySolved(200),
    flags: [{ user_id: USER, draw_date: '2026-11-30' }],
    periodRows,
  });

  assert.deepEqual(await check(db, { trigger: 'open' }), []);
  assert.equal(db.tables.user_achievements.length, 0);
});

// --- route ---------------------------------------------------------------------

test('a real user solve goes through the route schema and returns the payload shape', async (t) => {
  const { default: Fastify } = await import('fastify');
  const { default: authPlugin } = await import('../src/plugins/auth-plugin.js');
  const { default: achievementsRoutes } = await import('../src/routes/achievements.js');

  const db = createFakeDb({
    words: [word(1, '2026-12-01', 1)],
    results: [solved(1, '2026-12-01', 20)],
  });
  const app = Fastify();
  await app.register(authPlugin);
  await app.register(achievementsRoutes, { db });
  await app.ready();
  t.after(() => app.close());

  const res = await app.inject({
    method: 'POST',
    url: '/api/achievements/check',
    headers: {
      authorization: `Bearer ${app.issueSession({ id: USER, login: 'real_login' })}`,
    },
    payload: { trigger: 'solve', wordId: '1' },
  });

  assert.equal(res.statusCode, 200);
  // First ever solve: no previous word, no previous day.
  assert.deepEqual(res.json(), { achievements: [] });

  const bad = await app.inject({
    method: 'POST',
    url: '/api/achievements/check',
    headers: {
      authorization: `Bearer ${app.issueSession({ id: USER, login: 'real_login' })}`,
    },
    payload: { trigger: 'solve', wordId: '1abc' },
  });
  assert.equal(bad.statusCode, 400);
});

test('a guest earns personal achievements but never a month rank', async (t) => {
  const { default: Fastify } = await import('fastify');
  const { default: authPlugin } = await import('../src/plugins/auth-plugin.js');
  const { default: achievementsRoutes } = await import('../src/routes/achievements.js');

  const guestId = 'g-1';
  const db = createFakeDb({
    words: [word(1, '2026-12-01', 1)],
    results: [{
      user_id: guestId,
      word_id: 1,
      word_result_id: 'wr-1',
      status: 'solved',
      nb_tries: 1,
      time_seconds: 20,
      draw_date: '2026-12-01',
      order_index: 1,
      answer: 'tests',
    }],
    periodRows,
  });
  const app = Fastify();
  await app.register(authPlugin);
  await app.register(achievementsRoutes, { db });
  await app.ready();
  t.after(() => app.close());

  const headers = {
    authorization: `Bearer ${app.issueGuestSession({ id: guestId, login: 'guest_ab12cd34' })}`,
  };

  const res = await app.inject({
    method: 'POST',
    url: '/api/achievements/check',
    headers,
    payload: { trigger: 'solve', wordId: '1' },
  });

  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.json(), {
    achievements: [{ key: 'one_try_1', kind: 'one_try', meta: { time: '0:20' } }],
  });
  // The monthly rank is 42-only; a guest must not even query that board.
  assert.equal(db.calls.monthly, 0);
  assert.equal(db.tables.user_achievements.some((row) => row.kind === 'month_rank'), false);

  // The list endpoint returns the guest's rows instead of short-circuiting.
  const list = await app.inject({ method: 'GET', url: '/api/achievements', headers });
  assert.equal(list.statusCode, 200);
  assert.deepEqual(
    list.json().achievements.map((row) => [row.key, row.kind]),
    [['one_try_1', 'one_try']]
  );
});
