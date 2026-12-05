/**
 * Creates (or reuses) a fake 42 player and prints a session token for it, so the
 * browser can act as a logged-in player without going through 42 OAuth.
 *
 * Use it against a dev database only: the row is a normal user row, so it shows
 * up on the 42 leaderboard like a real account.
 *
 *   node scripts/dev-user.js                          # dev_fake, intra_id 999999
 *   node scripts/dev-user.js --login alice            # a second fake player
 *   node scripts/dev-user.js --login alice --token-only  # token for an existing row
 *   node scripts/dev-user.js --intra-id 4242
 *   node scripts/dev-user.js --force                  # allow NODE_ENV=production
 *
 * The token is signed with JWT_SECRET by the same plugin the API uses, so it has
 * exactly the shape `issueSession` produces (30 days, no guest flag).
 */
import Fastify from 'fastify';
import authPlugin from '../src/plugins/auth-plugin.js';
import { config } from '../src/config.js';
import { supabase } from '../src/supabase.js';

const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const value = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  if (i === -1) return fallback;
  const next = args[i + 1];
  if (!next || next.startsWith('--')) {
    console.error(`--${name} expects a value`);
    process.exit(1);
  }
  return next;
};

const login = value('login', 'dev_fake');
// 42 intra ids are small integers; the default is far above anything real.
const intraId = Number(value('intra-id', 999999));
const tokenOnly = flag('token-only');
const force = flag('force');

if (!/^[A-Za-z0-9_.-]{2,32}$/.test(login)) {
  console.error('login must be 2-32 chars of [A-Za-z0-9_.-]');
  process.exit(1);
}
if (!Number.isInteger(intraId) || intraId <= 0) {
  console.error('--intra-id must be a positive integer');
  process.exit(1);
}

// Writing a fake player into the production database is never the intent.
if (config.isProd && !force) {
  console.error('refusing: NODE_ENV=production. Re-run with --force if you really mean it.');
  process.exit(1);
}

const host = new URL(config.supabase.url).host;
const FIELDS = 'id, login, intra_id, handle, global_opt_in, privacy_enabled';

async function findUser() {
  const { data, error } = await supabase
    .from('users')
    .select(FIELDS)
    .eq(tokenOnly ? 'login' : 'intra_id', tokenOnly ? login : intraId)
    .maybeSingle();
  if (error) throw error;
  return data;
}

async function createOrReuse() {
  const { data, error } = await supabase
    .from('users')
    .insert({ login, intra_id: intraId })
    .select(FIELDS)
    .single();
  if (!error) return data;

  // 23505: the login or the intra_id is already taken.
  if (error.code === '23505') {
    const existing = await findUser();
    if (existing) return existing;

    const { data: byLogin, error: byLoginError } = await supabase
      .from('users')
      .select(FIELDS)
      .eq('login', login)
      .maybeSingle();
    if (byLoginError) throw byLoginError;
    if (byLogin) {
      console.error(
        `login "${login}" belongs to intra_id ${byLogin.intra_id}, not ${intraId}. ` +
          'Pick another --login, or use --token-only to use that account.'
      );
      process.exit(1);
    }
  }

  throw error;
}

const user = tokenOnly ? await findUser() : await createOrReuse();

if (!user) {
  console.error(
    tokenOnly
      ? `no user with login "${login}"`
      : `could not create/find the user (login ${login}, intra_id ${intraId})`
  );
  process.exit(1);
}
if (user.login !== login) {
  console.log(`reusing intra_id ${user.intra_id} as "${user.login}" (ignoring login "${login}")`);
}

const app = Fastify({ logger: false });
await app.register(authPlugin);
const token = app.issueSession(user);
await app.close();

console.log(`target: ${host} (dev database only)`);
console.log(
  `user  : ${user.login}  ${user.id}  ` +
    `handle=${user.handle ?? 'null'} open_opt_in=${user.global_opt_in} ` +
    `privacy=${user.privacy_enabled}`
);
if (!user.global_opt_in) {
  console.log('note  : not on the open board yet; join it from the UI if you need that board.');
}
console.log('');
console.log('browser console:');
console.log(`  localStorage.setItem('auth_token', '${token}')`);
console.log('');
console.log('curl:');
console.log(`  curl -H "Authorization: Bearer ${token}" http://localhost:${config.port}/api/auth/me`);
process.exit(0);
