#!/usr/bin/env bash
# Sync with the Cloudflare Artifacts repo default/open-box.
#
# Auth uses the documented Bearer form via http.extraHeader, so the token
# never enters the remote URL or .git/config. Token source, in order:
#   1. ARTIFACTS_TOKEN env var
#   2. ARTIFACTS_TOKEN_FILE (default ~/.config/open-box/artifacts-token, mode 600)
# Mint/renew a token (90 days shown):
#   wrangler artifacts repos issue-token open-box --namespace default \
#     --scope write --ttl 7776000 --json   # store .result.plaintext in the token file
# The initial 24h token pasted in chat on 2026-12-13 expires 2026-12-14 and
# is not used by this script.
#
# Usage: scripts/artifacts-sync.sh <verify|push|fetch>
set -euo pipefail

CMD="${1:-verify}"
ACCOUNT_ID="${CLOUDFLARE_ACCOUNT_ID:-c0e6bd9a7249856cb8497e7fe340e7ce}"
REMOTE_URL="${ARTIFACTS_REMOTE:-https://$ACCOUNT_ID.artifacts.cloudflare.net/git/default/open-box.git}"
TOKEN_FILE="${ARTIFACTS_TOKEN_FILE:-$HOME/.config/open-box/artifacts-token}"

TOKEN="${ARTIFACTS_TOKEN:-}"
if [ -z "$TOKEN" ]; then
  [ -f "$TOKEN_FILE" ] || { echo "FAIL: no artifacts token (env ARTIFACTS_TOKEN or $TOKEN_FILE)" >&2; exit 1; }
  TOKEN="$(tr -d ' \r\n' < "$TOKEN_FILE")"
fi
[ -n "$TOKEN" ] || { echo "FAIL: empty artifacts token" >&2; exit 1; }

git_auth() { git -c http.extraHeader="Authorization: Bearer $TOKEN" "$@"; }

# Local resolver flakes on this host; transport ops are idempotent, so retry.
git_retry() {
  local n=0
  until "$@"; do
    n=$((n + 1))
    [ "$n" -ge 4 ] && return 1
    sleep 3
  done
}

case "$CMD" in
  verify)
    git_retry git_auth ls-remote "$REMOTE_URL" HEAD refs/heads/main
    ;;
  push)
    git_retry git_auth push "$REMOTE_URL" HEAD:main
    git_retry git_auth push "$REMOTE_URL" --tags || echo "WARN: tag push incomplete"
    git_retry git_auth ls-remote "$REMOTE_URL" HEAD refs/heads/main
    ;;
  fetch)
    git_retry git_auth fetch "$REMOTE_URL" main:refs/remotes/artifacts/main
    git log --oneline -1 refs/remotes/artifacts/main
    ;;
  *)
    echo "usage: $0 <verify|push|fetch>" >&2
    exit 2
    ;;
esac
