import { supabase } from '../src/supabase.js';
import { getBerlinDateKey } from '../src/lib/dailyDraw.js';
import { fetchAll } from '../src/lib/fetchAll.js';
import { fetchMonthlyBoardRows } from '../src/routes/leaderboard.js';
import { previousMonthKey } from '../src/lib/achievements.js';

// One-time backfill for the monthly podium lines: one month_rank row per
// player who finished an old month in the top 3. The rows are seeded, so the
// achievement engine never announces them, and ON CONFLICT DO NOTHING keeps the
// script idempotent. Months after the run are recorded by monthRankAchievement
// on the player's first open of the next month.
//
// The rank comes from fetchMonthlyBoardRows, the same function the monthly board
// and the achievements check use, so the scoring rule cannot drift.
//
//   node scripts/backfill-month-ranks.js [--dry]

const DRY = process.argv.includes('--dry');
const BATCH_SIZE = 500;

const today = getBerlinDateKey();
console.log(`today ${today}${DRY ? ' (dry run)' : ''}`);

const dateRows = await fetchAll(() =>
  supabase.from('words').select('draw_date').order('draw_date', { ascending: true })
);

// The previous month is deliberately left out: monthRankAchievement records it
// on each player's first open after the month ends, so a top-3 finish is still
// announced once. The backfill only covers months that engine will never revisit.
const previousMonth = previousMonthKey(today);

const months = [...new Set(dateRows.map((row) => row.draw_date.slice(0, 7)))]
  .filter((month) => month < previousMonth)
  .sort();

if (months.length === 0) {
  console.log('no closed month to backfill');
  process.exit(0);
}

const rows = [];

for (const month of months) {
  const { rows: board } = await fetchMonthlyBoardRows(month, { scope: '42', today });
  const podium = board.filter((row) => row.rank != null && row.rank <= 3);

  for (const row of podium) {
    rows.push({
      user_id: row.user_id,
      key: `month_${month}`,
      kind: 'month_rank',
      meta: { rank: row.rank },
      seeded: true,
    });
  }

  console.log(
    `${month}: ${board.length} on the board, ${podium.length} top-3 ` +
      `(${podium.map((row) => row.rank).join(', ') || 'none'})`
  );
}

console.log(`${months.length} month(s), ${rows.length} row(s)`);

if (DRY || rows.length === 0) process.exit(0);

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
