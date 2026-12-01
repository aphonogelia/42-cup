import Fastify from 'fastify';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import { config } from './config.js';
import authPlugin from './plugins/auth-plugin.js';
import authRoutes from './routes/auth.js';
import gameRoutes from './routes/game.js';
import leaderboardRoutes from './routes/leaderboard.js';
import handleRoutes from './routes/handles.js';
import { ensureDailyDraw, getBerlinDateKey, getNextBerlinMidnightDelayMs } from './lib/dailyDraw.js';
import wordResultsRoutes from './routes/wordResults.js';
import statsRoutes from './routes/stats.js';
import guestRoutes from './routes/guest.js';
import publicStatsRoutes from './routes/publicStats.js';
import achievementsRoutes from './routes/achievements.js';


const fastify = Fastify({ logger: true, trustProxy: true });

const allowedOrigins = new Set(config.frontendUrls);


await fastify.register(cors, {
  origin: (origin, cb) => {
    if (!origin || allowedOrigins.has(origin)) {
      cb(null, true);
      return;
    }
    cb(new Error('Not allowed by CORS'), false);
  },
  credentials: true,
});


await fastify.register(rateLimit, {
  max: 100,
  timeWindow: '1 minute',
});

await fastify.register(authPlugin);
await fastify.register(authRoutes);
await fastify.register(gameRoutes);
await fastify.register(leaderboardRoutes);
await fastify.register(handleRoutes);
await fastify.register(wordResultsRoutes);
await fastify.register(statsRoutes);
await fastify.register(guestRoutes);
await fastify.register(publicStatsRoutes);
await fastify.register(achievementsRoutes);

async function refreshDailyDraw() {
  await ensureDailyDraw({ drawDate: getBerlinDateKey() });
}

function scheduleDailyDrawRefresh() {
  const delay = getNextBerlinMidnightDelayMs();
  const timer = setTimeout(() => {
    refreshDailyDraw()
      .catch((error) => fastify.log.error(error))
      .finally(() => scheduleDailyDrawRefresh());
  }, delay);

  timer.unref();
}

await refreshDailyDraw();
scheduleDailyDrawRefresh();

fastify.get('/api/health', async () => ({ ok: true }));

try {
  await fastify.listen({ port: config.port, host: '0.0.0.0' });
} catch (err) {
  fastify.log.error(err);
  process.exit(1);
}
