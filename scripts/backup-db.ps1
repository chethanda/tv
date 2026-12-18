param(
  [string]$BackupDir = ".\backups",
  [int]$RetentionDays = 14,
  [switch]$DryRun
)

$ErrorActionPreference = "Stop"

# Required Neon Backup Role & Permissions (execute backups via DIRECT_URL, never -pooler):
#   - Role privileges: LOGIN, CONNECT ON DATABASE, USAGE ON SCHEMA public,
#     SELECT ON ALL TABLES IN SCHEMA public, SELECT ON ALL SEQUENCES IN SCHEMA public
#     (separate from app role so statement_timeout=15000 does not abort pg_dump).
#
# Restore command reference:
#   pg_restore --clean --if-exists --no-owner --dbname="$env:DIRECT_URL" <backup_file.dump>

$rawDirect = $env:DIRECT_URL
if ([string]::IsNullOrWhiteSpace($rawDirect) -or $rawDirect.Trim() -eq '${DATABASE_URL}') {
  Write-Error "Explicit DIRECT_URL environment variable is required (must not fall back to DATABASE_URL)."
  exit 1
}

try {
  $uri = [System.Uri]$rawDirect
} catch {
  Write-Error "DIRECT_URL is not a valid PostgreSQL connection string."
  exit 1
}

if ($uri.Scheme -ne 'postgres' -and $uri.Scheme -ne 'postgresql') {
  Write-Error "DIRECT_URL must use postgres:// or postgresql:// scheme."
  exit 1
}

$hostName = $uri.Host
if ([string]::IsNullOrWhiteSpace($hostName)) {
  Write-Error "DIRECT_URL is missing a hostname."
  exit 1
}

if ($hostName -imatch '-pooler') {
  Write-Error "DIRECT_URL hostname ($hostName) must NOT point to a pooled '-pooler' endpoint."
  exit 1
}

$timestamp = Get-Date -Format "yyyyMMdd_HHmmss"
$backupFile = Join-Path $BackupDir "cable_tv_db_$timestamp.dump"

if ($DryRun) {
  Write-Host "DRY_RUN: Verified non-pooled DIRECT_URL host ($hostName)."
  Write-Host "DRY_RUN: Would execute: pg_dump <DIRECT_URL_REDACTED> --format=custom --compress=9 --no-owner --no-acl --file=`"$backupFile`""
  Write-Host "DRY_RUN: Restore command template: pg_restore --clean --if-exists --no-owner --dbname=<DIRECT_URL_REDACTED> `"$backupFile`""
  Write-Host "DRY_RUN: Retention policy: delete backups older than $RetentionDays days in $BackupDir"
  exit 0
}

New-Item -ItemType Directory -Force -Path $BackupDir | Out-Null
Write-Host "Starting PostgreSQL backup from direct host ($hostName) -> $backupFile"
pg_dump $rawDirect --format=custom --compress=9 --no-owner --no-acl --file="$backupFile"
if ($LASTEXITCODE -ne 0) {
  throw "pg_dump failed with exit code $LASTEXITCODE"
}

$cutoff = (Get-Date).AddDays(-$RetentionDays)
Get-ChildItem -Path $BackupDir -Filter "cable_tv_db_*.dump" |
  Where-Object { $_.LastWriteTime -lt $cutoff } |
  Remove-Item -Force

Write-Host "Backup completed successfully: $backupFile"
