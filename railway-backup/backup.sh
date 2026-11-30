#!/usr/bin/env bash
set -Eeuo pipefail

: "${DATABASE_URL:?DATABASE_URL is required}"
: "${BACKUP_BUCKET:?BACKUP_BUCKET is required}"
: "${AWS_S3_ENDPOINT_URL:?AWS_S3_ENDPOINT_URL is required}"
: "${AWS_ACCESS_KEY_ID:?AWS_ACCESS_KEY_ID is required}"
: "${AWS_SECRET_ACCESS_KEY:?AWS_SECRET_ACCESS_KEY is required}"

timestamp="$(date -u +%Y%m%dT%H%M%SZ)"
object="${BACKUP_PREFIX:-postgres}/ledger-${timestamp}.dump"
tmp_file="/tmp/ledger-${timestamp}.dump"

cleanup() {
  rm -f "$tmp_file"
}
trap cleanup EXIT

echo "Creating PostgreSQL backup: ${object}"
pg_dump "$DATABASE_URL" --format=custom --no-owner --no-acl --file "$tmp_file"

echo "Uploading backup to private object storage"
aws s3 cp "$tmp_file" "s3://${BACKUP_BUCKET}/${object}" \
  --endpoint-url "$AWS_S3_ENDPOINT_URL" \
  --region "${AWS_S3_REGION_NAME:-iad}" \
  --only-show-errors

echo "Backup completed: ${object}"
