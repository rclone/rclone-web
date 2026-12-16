#!/usr/bin/env bash
# Backup open-box runtime state to the central backup bucket.
#
# Captures the local rclone runtime config, Worker/Pages wiring files and a
# checksum manifest, then uploads them to R2 bucket "master-backups-os"
# under the "open-box-os/<UTC-stamp>/" prefix. The bucket is private (no public
# domain); secret values travel file-to-file through wrangler and are never
# printed. Run locally by a maintainer with wrangler authenticated.
#
# Usage:
#   scripts/backup-open-box.sh [--dry-run]
# Env overrides: OPENBOX_RUNTIME_DIR (default ~/.config/open-box),
#                OPENBOX_BACKUP_BUCKET (default master-backups-os)
set -euo pipefail

DRY_RUN=0
[ "${1:-}" = "--dry-run" ] && DRY_RUN=1

REPO_DIR="$(git rev-parse --show-toplevel)"
RUNTIME_DIR="${OPENBOX_RUNTIME_DIR:-$HOME/.config/open-box}"
BUCKET="${OPENBOX_BACKUP_BUCKET:-master-backups-os}"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
PREFIX="open-box-os/$STAMP"

STAGE="$(mktemp -d)"
chmod 700 "$STAGE"
trap 'rm -rf "$STAGE"' EXIT

mkdir -p "$STAGE/runtime" "$STAGE/repo/worker" "$STAGE/repo/landing" "$STAGE/repo/docs-worker" "$STAGE/repo/hooks-worker" "$STAGE/repo/status-worker/migrations" "$STAGE/repo/.github/workflows"

# Runtime state (contains secrets; private bucket only).
cp "$RUNTIME_DIR/rclone.conf" "$STAGE/runtime/rclone.conf"
cp "$RUNTIME_DIR/runtime.env" "$STAGE/runtime/runtime.env"
# Cloudflare Artifacts repo token (present after artifacts setup; optional).
[ -f "$RUNTIME_DIR/artifacts-token" ] && cp "$RUNTIME_DIR/artifacts-token" "$STAGE/runtime/artifacts-token"

# Wiring files (no secret values; worker secrets are not retrievable via API).
cp "$REPO_DIR/worker/wrangler.jsonc" "$STAGE/repo/worker/"
cp "$REPO_DIR/landing/wrangler.jsonc" "$STAGE/repo/landing/"
cp "$REPO_DIR/docs-worker/wrangler.jsonc" "$STAGE/repo/docs-worker/"
cp "$REPO_DIR/hooks-worker/wrangler.jsonc" "$STAGE/repo/hooks-worker/"
cp "$REPO_DIR/status-worker/wrangler.jsonc" "$STAGE/repo/status-worker/"
cp "$REPO_DIR"/status-worker/migrations/* "$STAGE/repo/status-worker/migrations/"
cp "$REPO_DIR"/.github/workflows/* "$STAGE/repo/.github/workflows/" 2>/dev/null || true

{
  echo "project=open-box"
  echo "stamp=$STAMP"
  echo "created_utc=$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  echo "git_commit=$(git -C "$REPO_DIR" rev-parse HEAD)"
  echo "git_branch=$(git -C "$REPO_DIR" branch --show-current)"
  echo "bucket=$BUCKET"
  echo "prefix=$PREFIX"
} > "$STAGE/manifest.txt"

( cd "$STAGE" && find . -type f ! -name checksums.sha256 ! -name 'open-box-backup-*.tar.gz' -print0 \
  | sort -z | xargs -0 shasum -a 256 ) > "$STAGE/checksums.sha256"

TARBALL="open-box-backup-$STAMP.tar.gz"
tar -czf "$STAGE/$TARBALL" -C "$STAGE" runtime repo manifest.txt checksums.sha256

echo "stamp=$STAMP"
echo "tarball=$TARBALL bytes=$(stat -f %z "$STAGE/$TARBALL" 2>/dev/null || stat -c %s "$STAGE/$TARBALL")"
echo "files=$(wc -l < "$STAGE/checksums.sha256" | tr -d ' ')"

if [ "$DRY_RUN" = 1 ]; then
  echo "dry-run: would upload to s3://$BUCKET/$PREFIX/"
  echo "  $PREFIX/$TARBALL"
  echo "  $PREFIX/manifest.txt"
  echo "  $PREFIX/checksums.sha256"
  exit 0
fi

for f in "$TARBALL" manifest.txt checksums.sha256; do
  wrangler r2 object put "$BUCKET/$PREFIX/$f" --file="$STAGE/$f" --remote >/dev/null
  echo "uploaded $PREFIX/$f"
done
echo "backup complete: s3://$BUCKET/$PREFIX/"
