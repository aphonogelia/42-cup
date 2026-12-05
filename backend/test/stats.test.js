import test from 'node:test';
import assert from 'node:assert/strict';
import { computeStats, quantile } from '../src/lib/stats.js';

// A solved word on 2026-01-01/02. `time_seconds` is what feeds the percentiles.
function result(overrides = {}) {
  return {
    word_result_id: 'w',
    status: 'solved',
    nb_tries: 1,
    time_seconds: 10,
    draw_date: '2026-01-01',
    order_index: 1,
    answer: 'apple',
    ...overrides,
  };
}

test('quantile interpolates between sorted values', () => {
  assert.equal(quantile([], 0.5), null);
  assert.equal(quantile([42], 0.9), 42);

  const values = [10, 20, 30, 40, 50];
  assert.equal(quantile(values, 0.1), 14);
  assert.equal(quantile(values, 0.25), 20);
  assert.equal(quantile(values, 0.5), 30);
  assert.equal(quantile(values, 0.75), 40);
  assert.equal(quantile(values, 0.9), 46);
});

test('computeStats keeps the word-time percentiles, including the deciles', () => {
  const dateCounts = [
    { draw_date: '2026-01-01', total: 2 },
    { draw_date: '2026-01-02', total: 2 },
  ];
  const results = [
    result({ word_result_id: '1', nb_tries: 1, time_seconds: 10, answer: 'apple' }),
    result({ word_result_id: '2', nb_tries: 2, time_seconds: 20, answer: 'berry' }),
    result({ word_result_id: '3', draw_date: '2026-01-02', nb_tries: 3, time_seconds: 30, answer: 'crane' }),
    result({
      word_result_id: '4',
      draw_date: '2026-01-02',
      status: 'failed',
      nb_tries: 6,
      time_seconds: 40,
      answer: 'dwell',
    }),
  ];

  const stats = computeStats(results, dateCounts, '2026-01-03');

  assert.deepEqual(stats.wordTimePercentiles, {
    d1: 12,
    q1: 15,
    median: 20,
    q3: 25,
    d9: 28,
  });

  // The failed word is played (started) but not found, and never enters a time bucket.
  assert.equal(stats.wordsFound, 3);
  assert.equal(stats.wordsStarted, 4);
  assert.deepEqual(stats.guessDistribution, { 1: 1, 2: 1, 3: 1, 4: 0, 5: 0, 6: 0 });

  assert.deepEqual(stats.fastestSolve, {
    time_seconds: 10,
    draw_date: '2026-01-01',
    order_index: 1,
    answer: 'apple',
  });
  assert.deepEqual(stats.fastestDay, { draw_date: '2026-01-01', total_time: 30 });

  assert.deepEqual(stats.streakPlayed, { current: 2, longest: 2 });
  assert.deepEqual(stats.streakSolved, { current: 0, longest: 1 });
});

test('percentiles are null before the first solved word', () => {
  const stats = computeStats([], [{ draw_date: '2026-01-01', total: 2 }], '2026-01-03');

  assert.deepEqual(stats.wordTimePercentiles, {
    d1: null,
    q1: null,
    median: null,
    q3: null,
    d9: null,
  });
  assert.equal(stats.fastestDay, null);
  assert.equal(stats.fastestSolve, null);
});
