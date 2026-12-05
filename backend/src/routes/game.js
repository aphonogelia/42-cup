import { supabase } from '../supabase.js';
import { computeFeedback, isWin } from '../lib/wordel.js';
import { isAllowedGuess } from '../lib/dictionary.js';
import { validateHardMode } from '../lib/hardMode.js';
import { config } from '../config.js';
import { ensureDailyDraw, getBerlinDateKey, DEFAULT_DRAW_COUNT } from '../lib/dailyDraw.js';
import { invalidateLeaderboard, invalidateWordTimes } from '../lib/leaderboardCache.js';
import { checkPlayerForCheating } from '../lib/cheatDetection.js';
import { checkAchievements } from '../lib/achievements.js';
import { resolveSubmissionId, SubmissionIdError } from '../lib/submissionId.js';

function visibleStartedAt(result) {
  // Treat started_at as unset until the user has made a first guess.
  if (!result || !result.nb_tries) return null;
  return result.started_at;
}

let dailyWordsCache = null;
let dailyWordsCacheDate = null;

async function getWordResult(fastify, userId, wordId) {
  const started = performance.now();

  const { data: existing, error } = await supabase
    .from('word_results')
    .select('*, guesses(guess, feedback, created_at)')
    .eq('user_id', userId)
    .eq('word_id', wordId)
    .order('created_at', { referencedTable: 'guesses' })
    .maybeSingle();

  fastify.log.info(
    { ms: Math.round(performance.now() - started) },
    'word result lookup'
  );

  if (error) throw error;
  return existing ?? null;
}

export default async function gameRoutes(fastify) {
  fastify.addHook('preHandler', fastify.requireAuth);

  async function getActiveDraw() {
    const drawDate = getBerlinDateKey();

    if (dailyWordsCacheDate === drawDate && dailyWordsCache) {
      return { drawDate, words: dailyWordsCache };
    }

    const words = await ensureDailyDraw({ drawDate });


    dailyWordsCache = words;
    dailyWordsCacheDate = drawDate;

    return { drawDate, words };
  }

  // Returns the ordered word list (metadata only, never the answer) plus
  // this user's progress on each, so the frontend can render a map/list.
  fastify.get('/api/game/progress', async (request, reply) => {
    let words;
    try {
      ({ words } = await getActiveDraw());
    } catch (error) {
      fastify.log.error(error);
      return reply.code(500).send({ error: 'Failed to load words' });
    }

    const { data: results, error: resErr } = await supabase
      .from('word_results')
      .select('word_id, status, nb_tries, time_seconds, started_at')
      .eq('user_id', request.user.id);
    if (resErr) return reply.code(500).send({ error: 'Failed to load progress' });

    const byWordId = Object.fromEntries(results.map((r) => [r.word_id, r]));
    return words.map((w) => ({
      word_id: w.id,
      order_index: w.order_index,
      length: w.length,
      status: byWordId[w.id]?.status ?? 'not_started',
      nb_tries: byWordId[w.id]?.nb_tries ?? 0,
      time_seconds: byWordId[w.id]?.time_seconds ?? null,
      started_at: visibleStartedAt(byWordId[w.id]),
    }));
  });

  // Starts (or resumes) a specific word by its order_index (1..draw size).
  // Timer starts on first guess; started_at stays hidden before that.
  fastify.post('/api/game/start', async (request, reply) => {
    const { order_index } = request.body ?? {};
    if (!order_index) return reply.code(400).send({ error: 'order_index required' });

    const drawDate = getBerlinDateKey();
    const { data: word, error: wordErr } = await supabase
      .from('words')
      .select('id, order_index, length, draw_date, answer')
      .eq('draw_date', drawDate)
      .eq('order_index', order_index)
      .single();

    let currentWord = word;

    if (wordErr || !word) {
      try {
        const words = await ensureDailyDraw({ drawDate });
        currentWord = words.find((item) => item.order_index === order_index);
        if (!currentWord) return reply.code(404).send({ error: 'Word not found' });
      } catch (error) {
        fastify.log.error(error);
        return reply.code(500).send({ error: 'Failed to load daily draw' });
      }
    }

    const result = await getWordResult(fastify, request.user.id, currentWord.id);
    const status = result?.status ?? 'not_started';

    return {
      word_id: currentWord.id,
      length: currentWord.length,
      nb_tries: result?.nb_tries ?? 0,
      max_tries: config.game.maxTries,
      status,
      started_at: visibleStartedAt(result),
      guesses: result?.guesses ?? [],
      // Same rule as the guess endpoint: the answer is only revealed once the
      // word is over, so a resumed finished word can show its result panel.
      answer: status === 'solved' || status === 'failed' ? currentWord.answer : undefined,
    };
  });

  // Returns full guess history + timing for today, for share-image generation.
  fastify.get('/api/game/share', async (request, reply) => {
    let words;
    try {
      ({ words } = await getActiveDraw());
    } catch (error) {
      fastify.log.error(error);
      return reply.code(500).send({ error: 'Failed to load words' });
    }

    const { data: results, error } = await supabase
      .from('word_results')
      .select('word_id, status, time_seconds, guesses(feedback, created_at)')
      .eq('user_id', request.user.id)
      .order('created_at', { referencedTable: 'guesses' });

    if (error) return reply.code(500).send({ error: 'Failed to load share data' });

    const byWordId = Object.fromEntries(results.map((r) => [r.word_id, r]));
    const data = words
      .slice()
      .sort((a, b) => a.order_index - b.order_index)
      .map((w) => {
        const r = byWordId[w.id];
        return {
          order_index: w.order_index,
          status: r?.status ?? 'not_started',
          time_seconds: r?.time_seconds ?? null,
          guesses: (r?.guesses ?? []).map((g) => g.feedback),
        };
      });

    return { date: getBerlinDateKey(), words: data };
  });


  // Submits a guess for the word currently in progress.
  fastify.post('/api/game/guess', async (request, reply) => {
    const requestStarted = performance.now();
    const { word_id, guess, submission_id } = request.body ?? {};
    if (!word_id || !guess) return reply.code(400).send({ error: 'word_id and guess required' });

    // Idempotency key: generated by the client and reused when a request is
    // retried, so a lost response cannot turn one guess into two outcomes.
    let submissionId;
    try {
      submissionId = resolveSubmissionId(submission_id);
    } catch (error) {
      if (error instanceof SubmissionIdError) {
        return reply.code(400).send({ error: error.message });
      }
      throw error;
    }

    const { drawDate, words } = await getActiveDraw();
    const word = words.find((item) => item.id === word_id);
    if (!word) return reply.code(404).send({ error: 'Word not found' });

    if (guess.length !== word.length) {
      return reply.code(400).send({ error: `Guess must be ${word.length} letters` });
    }
    if (!isAllowedGuess(guess)) {
      return reply.code(400).send({ error: 'Not a recognized word' });
    }

    // Hard mode still needs prior guesses, so fetch them read-only first
    // (the actual write path is atomic in the DB regardless of what happens here).
    if (config.game.hardMode) {
      const existing = await getWordResult(fastify, request.user.id, word.id);
      const check = validateHardMode(guess.toLowerCase(), existing?.guesses ?? []);
      if (!check.valid) return reply.code(400).send({ error: check.error });
    }

    const feedback = computeFeedback(guess, word.answer);
    const win = isWin(feedback);

    const rpcStarted = performance.now();
    const { data: rpc, error: rpcErr } = await supabase.rpc('submit_guess', {
      p_user_id: request.user.id,
      p_word_id: word.id,
      p_submission_id: submissionId,
      p_guess: guess.toLowerCase(),
      p_feedback: feedback,
      p_is_win: win,
      p_max_tries: config.game.maxTries,
    });
    fastify.log.info({ ms: Math.round(performance.now() - rpcStarted) }, 'submit_guess rpc');

    if (rpcErr) {
      // A reused submission id, sequential or concurrent, is a client bug, not
      // a server failure. The RPC raises WD002; 23505 is kept as a fallback in
      // case the unique guard fires first. The transaction was rolled back.
      if (rpcErr.code === 'WD002' || rpcErr.code === '23505') {
        return reply.code(409).send({
          error: 'submission_id already used for another guess',
          code: 'submission_conflict',
        });
      }
      fastify.log.error(rpcErr, 'submit_guess rpc failed');
      return reply.code(500).send({ error: 'Failed to save guess' });
    }

    const outcome = rpc.outcome;
    const updated = rpc.result;

    if (outcome === 'accepted' && (updated.status === 'solved' || updated.status === 'failed')){
      // Count only today's words; a lifetime count would fire the check on
      // every guess after the first day.
      const wordIds = words.map((item) => item.id);
      const { count: completedCount, error: completedError } = await supabase
        .from('word_results')
        .select('id', { count: 'exact', head: true })
        .eq('user_id', request.user.id)
        .in('word_id', wordIds)
        .in('status', ['solved', 'failed']);

      if (!completedError && completedCount >= DEFAULT_DRAW_COUNT) {
        try {
          await checkPlayerForCheating(
            request.user.id,
            drawDate,
            request.user.login,
            DEFAULT_DRAW_COUNT
          );
        } catch (error) {
          fastify.log.error(error, 'Failed to check player for cheating');
        }
      }
    }

    // Only an accepted guess changes any leaderboard input.
    if (outcome === 'accepted') {
      invalidateLeaderboard(drawDate);
      invalidateWordTimes(request.user.id, drawDate);
    }

    fastify.log.info({ ms: Math.round(performance.now() - requestStarted) }, 'guess request');

    // Awarded on the write path, not by a follow-up client call: a solve whose
    // tab closes before the achievement check still earns its milestones.
    let achievements = [];
    if (
      outcome === 'accepted' &&
      (updated.status === 'solved' || updated.status === 'failed')
    ) {
      try {
        achievements = await checkAchievements({
          userId: request.user.id,
          trigger: 'solve',
          wordId: updated.status === 'solved' ? String(word.id) : undefined,
          isGuest: request.user.guest,
        });
      } catch (error) {
        fastify.log.error(error, 'achievement check failed');
      }
    }

    return {
      outcome,
      feedback: rpc.feedback,
      nb_tries: updated.nb_tries,
      status: updated.status,
      time_seconds: updated.time_seconds,
      started_at: updated.started_at,
      guesses: rpc.guesses,
      achievements,
      answer: updated.status !== 'in_progress' ? word.answer : undefined,
    };
  });
}
