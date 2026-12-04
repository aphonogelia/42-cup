#!/usr/bin/env bash
# Wordel backup: dump prod (public schema, data only) to a dated .sql.gz,
# then wipe dev's public tables and restore the dump into dev.
# Needs: pg_dump + psql, PROD_DB_URL and DEV_DB_URL in supabase/backup.env.
set -euo pipefail
umask 077

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ENV_FILE="$DIR/backup.env"
if [ -f "$ENV_FILE" ]; then set -a; source "$ENV_FILE"; set +a; fi

PROD_REF="bocxptqhzejredyvhlwx"
DEV_REF="rhognulkgsnxdajdffar"
BACKUP_DIR="$DIR/backups"
KEEP=5

die() { echo "ERROR: $*" >&2; exit 1; }

for bin in pg_dump psql gzip; do
  command -v "$bin" >/dev/null || die "$bin not found"
done

: "${PROD_DB_URL:?PROD_DB_URL not set}"
: "${DEV_DB_URL:?DEV_DB_URL not set}"

# Guard: never wipe anything but dev.
[[ "$PROD_DB_URL" == *"$PROD_REF"* ]] || die "PROD_DB_URL does not contain the prod ref"
[[ "$DEV_DB_URL"  == *"$DEV_REF"*  ]] || die "DEV_DB_URL does not contain the dev ref"
[[ "$DEV_DB_URL"  != *"$PROD_REF"* ]] || die "DEV_DB_URL points at prod, aborting"

mkdir -p "$BACKUP_DIR"
OUT="$BACKUP_DIR/wordel-$(date +%F-%H%M).sql.gz"
trap 'rm -f "$OUT.tmp"' EXIT

echo "==> dumping prod"
pg_dump "$PROD_DB_URL" --data-only --schema=public --no-owner --no-privileges | gzip > "$OUT.tmp"
mv "$OUT.tmp" "$OUT"
echo "    $OUT ($(du -h "$OUT" | cut -f1))"

echo "==> wiping + restoring dev"
TABLES=$(psql "$DEV_DB_URL" -Atc "select string_agg(format('%I.%I', schemaname, tablename), ', ') from pg_tables where schemaname = 'public'")
[ -n "$TABLES" ] || die "no public tables found in dev (migrations applied?)"
{
  echo "SET session_replication_role = replica;"
  echo "TRUNCATE $TABLES RESTART IDENTITY CASCADE;"
  gunzip -c "$OUT"
} | psql "$DEV_DB_URL" -v ON_ERROR_STOP=1 -1 -q -o /dev/null -f -

echo "==> row counts"
bad=0
printf '%-30s %10s %10s\n' table prod dev
for t in $(psql "$DEV_DB_URL" -Atc "select tablename from pg_tables where schemaname = 'public' order by 1"); do
  p=$(psql "$PROD_DB_URL" -Atc "select count(*) from public.\"$t\"")
  d=$(psql "$DEV_DB_URL"  -Atc "select count(*) from public.\"$t\"")
  flag=""
  if [ "$p" != "$d" ]; then flag="  <-- DIFF"; bad=1; fi
  printf '%-30s %10s %10s%s\n' "$t" "$p" "$d" "$flag"
done

# Keep the last $KEEP dumps.
ls -1t "$BACKUP_DIR"/wordel-*.sql.gz | tail -n +$((KEEP + 1)) | xargs -r rm --

if [ "$bad" -ne 0 ]; then
  echo "WARNING: count mismatch (live writes during the dump can cause small drift on guesses); re-run to confirm" >&2
  exit 1
fi
echo "==> done"
