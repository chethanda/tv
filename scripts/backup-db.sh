#!/usr/bin/env sh
set -eu

# PostgreSQL Automated Backup Script for Cable TV System (POSIX sh compatible)
#
# Required Neon Backup Role & Permissions (execute backups via DIRECT_URL, never -pooler):
#   - Role privileges: LOGIN, CONNECT ON DATABASE, USAGE ON SCHEMA public,
#     SELECT ON ALL TABLES IN SCHEMA public, SELECT ON ALL SEQUENCES IN SCHEMA public
#     (separate from app role so statement_timeout=15000 does not abort pg_dump).
#
# Usage:
#   ./scripts/backup-db.sh [--dry-run] [backup_dir]
#
# Restore command reference (never run against production without snapshot/maintenance):
#   pg_restore --clean --if-exists --no-owner --dbname="$DIRECT_URL" <backup_file.dump>

DRY_RUN=false
if [ "${1:-}" = "--dry-run" ]; then
  DRY_RUN=true
  shift
fi

BACKUP_DIR="${1:-./backups}"
TIMESTAMP="$(date +%Y%m%d_%H%M%S)"
RETENTION_DAYS="${RETENTION_DAYS:-14}"

DIRECT_VAL="${DIRECT_URL:-}"
if [ -z "$DIRECT_VAL" ] || [ "$DIRECT_VAL" = '${DATABASE_URL}' ]; then
  echo "ERROR: Explicit DIRECT_URL environment variable is required (must not fall back to DATABASE_URL)." >&2
  exit 1
fi

# Extract host using POSIX awk + sed (no GNU /I flag) without printing credentials.
LOWER_SCHEME_URL="$(printf '%s' "$DIRECT_VAL" | awk '{ idx=index($0,"://"); if (idx>0) printf "%s%s", tolower(substr($0,1,idx-1)), substr($0,idx); else print $0 }')"
PARSED_HOST="$(printf '%s' "$LOWER_SCHEME_URL" | sed -nE 's|^postgres(ql)?://([^/@]+@)?([^/:?#]+).*|\3|p')"
if [ -z "$PARSED_HOST" ] || [ "$PARSED_HOST" = "$DIRECT_VAL" ]; then
  echo "ERROR: DIRECT_URL is not a valid PostgreSQL connection string." >&2
  exit 1
fi

if printf '%s' "$PARSED_HOST" | grep -qi -- '-pooler'; then
  echo "ERROR: DIRECT_URL hostname ($PARSED_HOST) must NOT point to a pooled '-pooler' endpoint." >&2
  exit 1
fi

BACKUP_FILE="$BACKUP_DIR/cable_tv_db_$TIMESTAMP.dump"

if [ "$DRY_RUN" = true ]; then
  echo "DRY_RUN: Verified non-pooled DIRECT_URL host ($PARSED_HOST)."
  echo "DRY_RUN: Would execute: pg_dump <DIRECT_URL_REDACTED> --format=custom --compress=9 --no-owner --no-acl --file=\"$BACKUP_FILE\""
  echo "DRY_RUN: Restore command template: pg_restore --clean --if-exists --no-owner --dbname=<DIRECT_URL_REDACTED> \"$BACKUP_FILE\""
  echo "DRY_RUN: Retention policy: delete backups older than $RETENTION_DAYS days in $BACKUP_DIR"
  exit 0
fi

mkdir -p "$BACKUP_DIR"
echo "Starting PostgreSQL backup from direct host ($PARSED_HOST) -> $BACKUP_FILE"
pg_dump "$DIRECT_URL" --format=custom --compress=9 --no-owner --no-acl --file="$BACKUP_FILE"

echo "Pruning backups older than $RETENTION_DAYS days..."
find "$BACKUP_DIR" -type f -name "cable_tv_db_*.dump" -mtime +"$RETENTION_DAYS" -delete

echo "Backup completed successfully: $BACKUP_FILE"
