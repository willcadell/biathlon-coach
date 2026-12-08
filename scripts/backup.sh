#!/usr/bin/env bash
# A manual backup of the linked Supabase project: the database (pg_dump) and the
# stored files, which a database dump does not contain. See docs/backups.md.
#
#   npm run backup              full backup into ~/545-backups
#   npm run backup -- --check   prove the tools work, without any athlete data
#
# The result holds names, email addresses and training records. It is written
# readable only by you, outside this (public) repository.
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."

CHECK=0
[ "${1:-}" = "--check" ] && CHECK=1
DEST="${BACKUP_DIR:-$HOME/545-backups}"

PG_DUMP="$(command -v pg_dump || echo /opt/homebrew/opt/libpq/bin/pg_dump)"
PG_RESTORE="$(dirname "$PG_DUMP")/pg_restore"
[ -x "$PG_DUMP" ] || { echo "pg_dump not found. Install it with: brew install libpq" >&2; exit 1; }

case "$(mkdir -p "$DEST" && cd "$DEST" && pwd -P)/" in
  "$(pwd -P)"/*) echo "Refusing to put a backup inside the repository." >&2; exit 1 ;;
esac

# The CLI makes a short-lived database login for the linked project. Take its
# connection settings from its dry run, without ever printing them.
settings="$(npx supabase db dump --linked --dry-run 2>/dev/null | grep -E '^export PG(HOST|PORT|USER|PASSWORD|DATABASE)=' || true)"
while IFS= read -r line; do
  line="${line#export }"
  value="${line#*=}"
  value="${value%\"}"
  export "${line%%=*}=${value#\"}"
done <<< "$settings"
[ -n "${PGHOST:-}" ] || { echo "Could not get a database login. Try: npx supabase login, then npx supabase link" >&2; exit 1; }

stamp="$(date +%Y-%m-%d-%H%M)"
work="$(mktemp -d "$DEST/.incomplete-XXXXXX")"
trap 'rm -rf "$work"' EXIT

echo "Dumping the database..."
extra=()
[ "$CHECK" = 1 ] && extra=(--schema-only)
"$PG_DUMP" --role=postgres --format=custom --file="$work/database.dump" \
  --schema=public --schema=auth --schema=storage --schema=supabase_migrations \
  ${extra[@]+"${extra[@]}"}
"$PG_RESTORE" --list "$work/database.dump" > "$work/contents.txt"
tables=$(grep -c ' TABLE public ' "$work/contents.txt" || true)
[ "$tables" -gt 0 ] || { echo "The dump has no tables in it." >&2; exit 1; }

echo "Copying stored files..."
mkdir "$work/files"
buckets=(target-photos club-logos)
# The check copies only the club logos, which are public anyway.
[ "$CHECK" = 1 ] && buckets=(club-logos)
for bucket in "${buckets[@]}"; do
  npx supabase storage cp --recursive --jobs 4 --linked --experimental "ss:///$bucket" "$work/files/" >/dev/null
done
files=$(find "$work/files" -type f | wc -l | tr -d ' ')

if [ "$CHECK" = 1 ]; then
  echo "Check passed: $tables tables readable, $files public file(s) copied. Nothing kept."
  exit 0
fi

for needed in 'TABLE DATA auth users' 'TABLE DATA public workouts'; do
  grep -q " $needed " "$work/contents.txt" || { echo "The dump is missing: $needed" >&2; exit 1; }
done
mv "$work" "$DEST/$stamp"
trap - EXIT
echo "Done: $DEST/$stamp ($(du -sh "$DEST/$stamp" | cut -f1 | tr -d ' '), $tables tables, $files files)"
echo "Keep a second copy somewhere other than this Mac."
