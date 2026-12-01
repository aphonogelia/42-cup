import { supabase } from '../src/supabase.js';
import { getBerlinDateKey } from '../src/lib/dailyDraw.js';
import { computeStats } from '../src/lib/stats.js';
import { fetchAll } from '../src/lib/fetchAll.js';
import {
  wordThresholds,
  streakThresholds,
  wordKey,
  streakKey,
} from '../src/lib/achievements.js';

// One-time backfill: every milestone a player had already reached is stored
// with seeded = true, so the first call to /api/achievements/check cannot pop
// history they earned before the feature existed. The previous month is NOT
// seeded on purpose: it is announced on each player's first open after deploy.
//
// Idempotent: rows are inserted with ON CONFLICT DO NOTHING, so re-running only
// fills what is still missing. Nothing is ever returned to a client from here.
//
//   node scripts/seed-achievements.js [--dry]

const DRY = process.argv.includes('--dry');
const BATCH_SIZE = 500;

const today = getBerlinDateKey();
console.log(`today ${today}${DRY ? ' (dry run)' : ''}`);

const [users, dateRows, results, flags] = await Promise.all([
  fetchAll(() => supabase.from('users').select('id, is_guest').order('id')),
  fetchAll(() =>
    supabase.from('words').select('draw_date').order('draw_date', { ascending: true }).order('id')
  ),
  fetchAll(() =>
    supabase
      .from('valid_results')
      .select('user_id, is_guest, word_result_id, status, nb_tries, time_seconds, draw_date, order_index, answer')
      .order('user_id')
      .order('word_result_id')
  ),
  fetchAll(() => supabase.from('flagged_users').select('user_id').order('id')),
]);

const countsMap = new Map();
for (const row of dateRows) {
  countsMap.set(row.draw_date, (countsMap.get(row.draw_date) ?? 0) + 1);
}
const dateCounts = [...countsMap.entries()]
  .map(([draw_date, total]) => ({ draw_date, total }))
  .sort((a, b) => a.draw_date.localeCompare(b.draw_date));

const resultsByUser = new Map();
for (const row of results) {
  if (!resultsByUser.has(row.user_id)) resultsByUser.set(row.user_id, []);
  resultsByUser.get(row.user_id).push(row);
}

const flagged = new Set(flags.map((row) => row.user_id));

const rows = [];
let seededUsers = 0;
let skippedFlagged = 0;

for (const user of users) {
  if (user.is_guest) continue;
  if (flagged.has(user.id)) {
    skippedFlagged++;
    continue;
  }

  const stats = computeStats(resultsByUser.get(user.id) ?? [], dateCounts, today);

  for (const count of wordThresholds(stats.wordsFound)) {
    rows.push({
      user_id: user.id,
      key: wordKey(count),
      kind: 'words',
      meta: { count },
      seeded: true,
    });
  }

  for (const days of streakThresholds(stats.streakPlayed.longest)) {
    rows.push({
      user_id: user.id,
      key: streakKey(days),
      kind: 'streak',
      meta: { days },
      seeded: true,
    });
  }

  // The month being ranked is deliberately not seeded: the first open after
  // deploy computes it once and announces a top-3 finish.
  seededUsers++;
}

console.log(
  `${users.length} users, ${seededUsers} to seed, ${rows.length} rows, ` +
  `${skippedFlagged} flagged user(s) skipped`
);

if (DRY) process.exit(0);

for (let index = 0; index < rows.length; index += BATCH_SIZE) {
  const batch = rows.slice(index, index + BATCH_SIZE);
  const { error } = await supabase
    .from('user_achievements')
    .upsert(batch, { onConflict: 'user_id,key', ignoreDuplicates: true });

  if (error) {
    console.error('insert failed', error.message);
    process.exit(1);
  }
  console.log(`inserted batch ${index / BATCH_SIZE + 1} (${batch.length} rows)`);
}

console.log('done');
process.exit(0);
