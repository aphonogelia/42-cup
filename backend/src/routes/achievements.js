import { supabase } from '../supabase.js';
import { checkAchievements } from '../lib/achievements.js';

// trigger 'solve' carries the word that just finished; 'open' is the app-load
// check that also delivers a monthly rank on the first open of a new month.
const CHECK_SCHEMA = {
  body: {
    type: 'object',
    properties: {
      trigger: { type: 'string', enum: ['solve', 'open'] },
      wordId: { type: 'string', pattern: '^[0-9]{1,12}$' },
    },
    required: ['trigger'],
  },
};

export function makeAchievementsHandler({ db = supabase } = {}) {
  return async function achievementsHandler(request, reply) {
    // Guests own nothing and are never ranked; flagged players earn nothing.
    if (request.user.guest) return { achievements: [] };

    try {
      const achievements = await checkAchievements({
        db,
        userId: request.user.id,
        trigger: request.body.trigger,
        wordId: request.body.wordId,
      });
      return { achievements };
    } catch (err) {
      request.log.error(err, 'achievement check failed');
      return reply.code(500).send({ error: 'Failed to check achievements' });
    }
  };
}

// What the player already owns, newest first. Rows written by the backfill have
// seeded = true: they were real milestones, just never announced with a toast.
// Month markers stored for an unranked month (meta.rank null) are bookkeeping,
// not achievements, so they are filtered out.
export function makeAchievementsListHandler({ db = supabase } = {}) {
  return async function achievementsListHandler(request, reply) {
    if (request.user.guest) return { achievements: [] };

    const { data, error } = await db
      .from('user_achievements')
      .select('key, kind, meta, created_at')
      .eq('user_id', request.user.id)
      .order('created_at', { ascending: false })
      .limit(200);

    if (error) {
      request.log.error(error, 'achievement list failed');
      return reply.code(500).send({ error: 'Failed to load achievements' });
    }

    const achievements = (data ?? []).filter(
      (row) => !(row.kind === 'month_rank' && row.meta?.rank == null)
    );
    return { achievements };
  };
}

export default async function achievementsRoutes(fastify, options = {}) {
  fastify.post(
    '/api/achievements/check',
    {
      preHandler: [fastify.requireAuth],
      schema: CHECK_SCHEMA,
      config: { rateLimit: { max: 60, timeWindow: '1 minute' } },
    },
    makeAchievementsHandler({ db: options.db ?? supabase })
  );

  fastify.get(
    '/api/achievements',
    { preHandler: [fastify.requireAuth] },
    makeAchievementsListHandler({ db: options.db ?? supabase })
  );
}
