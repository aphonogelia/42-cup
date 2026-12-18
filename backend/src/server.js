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


const bootStarted = performance.now();
const fastify = Fastify({ logger: true, trustProxy: true });

fastify.log.info({
  pid: process.pid,
  node: process.version,
  port: config.port,
  nodeEnv: process.env.NODE_ENV ?? 'unset',
  frontendUrls: config.frontendUrls.length,
  supabaseHost: new URL(config.supabase.url).host,
}, 'boot: config loaded');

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
fastify.log.info('boot: routes registered');

fastify.setErrorHandler((error, request, reply) => {
  const statusCode = error.statusCode ?? 500;
  const entry = {
    err: error,
    reqId: request.id,
    method: request.method,
    url: request.url,
    statusCode,
  };
  if (statusCode >= 500) fastify.log.error(entry, 'request failed');
  else fastify.log.warn(entry, 'request failed');
  reply.send(error);
});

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

fastify.log.info({ drawDate: getBerlinDateKey() }, 'boot: ensuring daily draw');
try {
  await refreshDailyDraw();
} catch (err) {
  fastify.log.fatal({ err, drawDate: getBerlinDateKey() }, 'boot: daily draw failed; aborting start');
  throw err;
}
scheduleDailyDrawRefresh();
fastify.log.info({ ms: Math.round(performance.now() - bootStarted) }, 'boot: daily draw ready');

fastify.get('/api/health', async () => ({ ok: true }));
fastify.get('/health', async () => ({ ok: true }));
fastify.get('/', async () => ({ ok: true }));

try {
  await fastify.listen({ port: config.port, host: '0.0.0.0' });
  fastify.log.info({ ms: Math.round(performance.now() - bootStarted), port: config.port }, 'boot: listening');
} catch (err) {
  fastify.log.fatal({ err, port: config.port }, 'boot: listen failed');
  process.exit(1);
}
