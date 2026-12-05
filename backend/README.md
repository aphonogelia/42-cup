# wordel competition backend (Fastify)

Server-authoritative: the answer word never reaches the client, only
per-letter feedback (`correct` / `present` / `absent`). Timing and try counts
are computed from server timestamps, not trusted from the client.

## Setup

```bash
npm install
cp .env.example .env   # fill in the values, see below
```

### 1. 42 OAuth app
Register at https://profile.intra.42.fr/oauth/applications
- Redirect URI: `http://localhost:3000/api/auth/42/callback` (match `FORTYTWO_CALLBACK_URL`)
- Copy the UID/Secret into `FORTYTWO_CLIENT_ID` / `FORTYTWO_CLIENT_SECRET`

### 2. Supabase
- `SUPABASE_URL`: project URL
- `SUPABASE_SERVICE_ROLE_KEY`: **service role** key (Settings -> API). Never expose this
  to any frontend code — it bypasses RLS entirely, which is exactly why only this
  backend should hold it.

### 3. Database for daily draws

Apply all migrations in [`../supabase/migrations`](../supabase/migrations) with
the Supabase CLI (`npx supabase db push` from the repo root). They add
`words.draw_date` and the per-day unique key on `(draw_date, order_index)`,
which lets the backend store a new draw every day while keeping past draws.

Deploy order for a migration that removes a column (for example
`20261126130000_drop_display_name.sql`): feature migrations first, then the
backend that no longer reads or writes the column, then the column-drop
migration, then the frontend. The drop is irreversible, and the GDPR data
export no longer contains the removed field.

### 4. Seed the daily draw
`data/competition-words.txt` is your full word **pool** (one word per line;
blank lines and `#` comments ignored) — not the 5 answers directly. Put as
many words in there as you like.

The backend draws 5 words from the pool (via Node's `crypto.randomInt`, not
`Math.random`) and writes them into the `words` table for the active Berlin
date. The backend selects the current draw by `Europe/Berlin` calendar day,
so a new set becomes active at midnight Berlin time while older draws stay
stored in the database.

Guess validation is a separate file: `data/guesses.txt`, loaded by
`src/lib/dictionary.js`. A guess is accepted only if it appears there, not if it
appears in the answer pool.

### Entropy bot experiment

The standalone entropy experiment analyzes random target words without
connecting to the application or database. It prints every calculation step
and writes the full data to JSON:

```bash
npm run analyze:entropy -- --targets 3 --report /tmp/entropy-report.json
```

For each step, the report includes global letter entropy, entropy for every
letter position, the top candidate guesses with their score contributions,
feedback, and the remaining possible answers.

## Run

```bash
npm run dev     # local dev, auto-restart
npm start       # production
```

### Fake dev user

`npm run dev:user` creates (or reuses) a fake 42 player in the dev database and
prints a 30-day token, so you can test logged-in paths without OAuth:

```bash
npm run dev:user                                  # dev_fake / intra_id 999999
npm run dev:user -- --login alice                 # another fake player
npm run dev:user -- --login alice --token-only    # token for an existing row
```

Paste the printed line in the browser console
(`localStorage.setItem('auth_token', '<token>')`) and reload. This is a regular
user row, not a guest: the ledger and the 42 board apply. Guests get
achievements too, except the 42 monthly rank. It
writes to whatever `SUPABASE_URL` points at, so keep it on the dev project; the
script refuses to run with `NODE_ENV=production` unless you pass `--force`.

## Deploy (Render)

- New Web Service, connect the repo
- Build command: `npm install`
- Start command: `npm start`
- Add all `.env` vars in the Render dashboard
- Set `FORTYTWO_CALLBACK_URL` to `https://<your-render-domain>/api/auth/42/callback`
  and update the same redirect URI on the 42 OAuth app
- Set `FRONTEND_URL` to your deployed Vercel frontend URL (comma-separated
  values are allowed, e.g. the main app and the stats site). `NODE_ENV` does not
  change auth behavior; the frontend stores the JWT itself.

## Manual checks

Data-level behaviour that unit tests cannot reach (needs a migrated dev DB):

1. Play a guest until all five words of a day are finished (or insert the
   `word_results` rows), then trip a cheat rule, e.g. two guesses less than a
   second apart. Expect a `flagged_users` row for that guest.
2. Flag every day that guest played:
   `INSERT INTO flagged_users (user_id, draw_date, reason) SELECT wr.user_id, w.draw_date, 'manual test' FROM word_results wr JOIN words w ON w.id = wr.word_id WHERE wr.user_id = '<guest uuid>' ON CONFLICT DO NOTHING;`
3. `GET /api/leaderboard?scope=open`, `/monthly?scope=open` and `/global?scope=open`:
   the guest is gone from all three boards.
4. Repeat on a 42 player against the three `scope=42` boards.

## API summary

| Route | Auth | Description |
|---|---|---|
| `GET /api/auth/42` | - | Redirects to 42 login |
| `GET /api/auth/42/callback` | - | OAuth callback, redirects with a JWT in the URL fragment |
| `POST /api/auth/logout` | - | No-op; the frontend drops the stored token |
| `POST /api/auth/guest` | - | Creates a guest user and returns a JWT |
| `GET /api/auth/me` | required | Current user profile |
| `GET /api/auth/export` | required | GDPR Art. 15 export: account, results, guesses and flags as JSON |
| `DELETE /api/auth/me` | required | GDPR Art. 17 erasure: account, game data, flags and mirrored avatar |
| `GET /api/game/progress` | required | Status of all words for this user |
| `POST /api/game/start` | required | `{ order_index }` -> resumes/starts a word |
| `POST /api/game/guess` | required | `{ word_id, guess, submission_id? }` -> `outcome` + feedback/status/guesses |
| `GET /api/leaderboard` | real user | Daily leaderboard, ranked per tier |

`submission_id` is a client-generated UUID (the same one reused when a request
is retried). `outcome` is `accepted`, `duplicate_guess` or `word_finished`;
only `accepted` consumes a try. A reused id with a different guess or word is
`409 submission_conflict`. Clients that omit the id still work, but without
retry idempotency.