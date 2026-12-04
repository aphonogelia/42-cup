#!/usr/bin/env bash
# Point the Supabase CLI at the project that matches the current branch.
# main -> prod, every other branch -> dev. Link only, never applies migrations.
# Called by .githooks/post-checkout; run it by hand after `supabase login` too.
set -euo pipefail

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$DIR/.." && pwd)"
PROD_REF="bocxptqhzejredyvhlwx"
DEV_REF="rhognulkgsnxdajdffar"

branch=$(git -C "$ROOT" symbolic-ref --quiet --short HEAD) || exit 0
if [ "$branch" = "main" ]; then
  ref=$PROD_REF
  name=prod
else
  ref=$DEV_REF
  name=dev
fi

# Already linked to the right project: nothing to do.
state="$DIR/.temp/linked-project.json"
if [ -f "$state" ] && grep -q "\"ref\": *\"$ref\"" "$state"; then
  exit 0
fi

if command -v supabase >/dev/null 2>&1; then
  cli=supabase
elif [ -x "$ROOT/node_modules/.bin/supabase" ]; then
  cli="$ROOT/node_modules/.bin/supabase"
else
  echo "link-branch: supabase CLI not found, branch '$branch' wants $name ($ref)" >&2
  echo "link-branch: run 'npm install' at the repo root, or install the CLI" >&2
  exit 1
fi

if "$cli" link --project-ref "$ref" --yes </dev/null >/dev/null 2>&1; then
  echo "supabase: linked $name ($ref) for branch $branch"
else
  echo "link-branch: 'link --project-ref $ref' failed, check 'supabase login'" >&2
  exit 1
fi
