#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
mkdir -p "$TMP/bin"

cat > "$TMP/bin/curl" <<'MOCK_CURL'
#!/usr/bin/env bash
set -euo pipefail
case "$*" in
  *prefix=open-box-os/*)
    cat <<'JSON'
{
  "success": true,
  "result": [
    {"key": "open-box-os/20261216T000000Z/manifest.json", "size": 100},
    {"key": "open-box-os/20261215T000000Z/manifest.json", "size": 90}
  ]
}
JSON
    ;;
  *prefix=open-box/*)
    cat <<'JSON'
{
  "success": true,
  "result": []
}
JSON
    ;;
  *)
    echo "unexpected mocked curl request: $*" >&2
    exit 2
    ;;
esac
MOCK_CURL
chmod +x "$TMP/bin/curl"

OUTPUT="$(
  CLOUDFLARE_API_TOKEN=test-token \
  OPENBOX_BACKUP_BUCKET=master-backups-os \
  OPENBOX_JANITOR_LOG="$TMP/janitor.log" \
  PATH="$TMP/bin:$PATH" \
  "$ROOT/scripts/backup-janitor.sh"
)"

printf '%s\n' "$OUTPUT"
grep -q 'backups_found=2' <<<"$OUTPUT"
grep -q 'dry-run: candidates=0' <<<"$OUTPUT"
