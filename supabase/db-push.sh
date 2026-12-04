#!/usr/bin/env bash
# Apply supabase/migrations to the dev or the prod database.
#
# Always targets a full connection URL from supabase/backup.env, so the CLI never
# falls back to its temporary login role, which dials db.<ref>.supabase.co: that
# host is IPv6-only and unreachable on some networks. The URLs use the session
# pooler (port 5432), which is IPv4 and keeps the session migrations need.
#
#   bash supabase/db-push.sh dev          # apply, no prompt
#   bash supabase/db-push.sh prod         # show pending, then ask for the ref
#   bash supabase/db-push.sh prod --yes   # skip the prompt (CI)
set -euo pipefail

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$DIR/.." && pwd)"
ENV_FILE="$DIR/backup.env"

PROD_REF="bocxptqhzejredyvhlwx"
DEV_REF="rhognulkgsnxdajdffar"

die() { echo "ERROR: $*" >&2; exit 1; }

target=${1:-}
shift || true
assume_yes=0
for arg in "$@"; do
  case "$arg" in
    --yes|-y) assume_yes=1 ;;
    *) die "unknown argument: $arg" ;;
  esac
done

case "$target" in
  dev)  ref=$DEV_REF;  url=${DEV_DB_URL:-} ;;
  prod) ref=$PROD_REF; url=${PROD_DB_URL:-} ;;
  *) die "usage: db-push.sh dev|prod [--yes]" ;;
esac

[ -f "$ENV_FILE" ] || die "$ENV_FILE not found (copy backup.env.example)"
set -a; source "$ENV_FILE"; set +a
case "$target" in
  dev)  url=${DEV_DB_URL:-} ;;
  prod) url=${PROD_DB_URL:-} ;;
esac
[ -n "$url" ] || die "$target URL is not set in $ENV_FILE"

# Same guard as backup.sh: the URL must carry its own ref, and dev must never
# carry the prod one, whatever the variables say.
[[ "$url" == *"$ref"* ]] || die "$target URL does not contain $ref"
if [ "$target" = "dev" ]; then
  [[ "$url" != *"$PROD_REF"* ]] || die "dev URL points at prod, refusing"
fi

if command -v supabase >/dev/null 2>&1; then
  cli=supabase
elif [ -x "$ROOT/node_modules/.bin/supabase" ]; then
  cli="$ROOT/node_modules/.bin/supabase"
else
  die "supabase CLI not found; run 'npm install' at the repo root"
fi

echo "==> pending migrations for $target ($ref)"
"$cli" db push --remote "$url" --dry-run

if [ "$target" = "prod" ] && [ "$assume_yes" -ne 1 ]; then
  [ -t 0 ] || die "prod needs confirmation; re-run with --yes when not interactive"
  printf 'Type the prod ref (%s) to apply: ' "$ref"
  read -r answer
  [ "$answer" = "$ref" ] || die "aborted"
fi

echo "==> applying to $target"
"$cli" db push --remote "$url"
echo "==> done"
