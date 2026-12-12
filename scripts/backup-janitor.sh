#!/usr/bin/env bash
# Backup janitor for master-backups-os/open-box/ (dry-run by default).
#
# Retention policy (PROPOSED 2026-12-13, awaiting owner approval):
#   keep the newest backup always; keep one per day for 7 days,
#   one per ISO week for 4 weeks, one per month for 3 months.
# Safety rules (master standard):
#   - never delete the newest backup or the only verified recovery point
#   - never act when fewer than 2 backups exist
#   - --apply refuses to run without OPENBOX_JANITOR_APPROVED=1
#   - every run appends one line to the janitor log
#
# Usage:
#   scripts/backup-janitor.sh [--apply]
# Env: CLOUDFLARE_API_TOKEN (or wrangler OAuth fallback), 
#      CLOUDFLARE_ACCOUNT_ID (default: hillstreet account),
#      OPENBOX_BACKUP_BUCKET (default master-backups-os)
set -euo pipefail

APPLY=0
[ "${1:-}" = "--apply" ] && APPLY=1

ACCOUNT_ID="${CLOUDFLARE_ACCOUNT_ID:-c0e6bd9a7249856cb8497e7fe340e7ce}"
BUCKET="${OPENBOX_BACKUP_BUCKET:-master-backups-os}"
LOG="${OPENBOX_JANITOR_LOG:-$HOME/.local/state/open-box/janitor.log}"
mkdir -p "$(dirname "$LOG")"

TOKEN="${CLOUDFLARE_API_TOKEN:-}"
if [ -z "$TOKEN" ]; then
  TOKEN="$(sed -n 's/^oauth_token *= *"\(.*\)"/\1/p' "$HOME/.wrangler/config/default.toml" | head -1)"
fi
[ -n "$TOKEN" ] || { echo "FAIL: no Cloudflare token available" >&2; exit 1; }

API="https://api.cloudflare.com/client/v4/accounts/$ACCOUNT_ID/r2/buckets/$BUCKET/objects?prefix=open-box/&per_page=1000"
OBJECTS="$(curl -s --max-time 30 -H "Authorization: Bearer $TOKEN" "$API")"

# Unique backup stamps (open-box/<stamp>/<file>), newest first.
STAMPS="$(printf '%s' "$OBJECTS" | python3 -c '
import json,sys
d=json.load(sys.stdin)
keys=[o["key"] for o in d.get("result",[])]
stamps=sorted({k.split("/")[1] for k in keys if k.count("/")>=2}, reverse=True)
total={}
for o in d.get("result",[]):
    s=o["key"].split("/")[1]
    total[s]=total.get(s,0)+o.get("size",0)
for s in stamps:
    print(s, total[s])
')"

COUNT="$(printf '%s\n' "$STAMPS" | grep -c . || true)"
echo "backups_found=$COUNT bucket=$BUCKET retention=proposed(daily7/weekly4/monthly3)"
[ "$COUNT" -ge 2 ] || { echo "safety: fewer than 2 backups; nothing eligible"; \
  echo "$(date -u +%FT%TZ) dry-run backups=$COUNT deleted=0" >> "$LOG"; exit 0; }

# Python computes keep set + candidates (newest stamp always kept).
PLAN="$(printf '%s\n' "$STAMPS" | python3 -c '
import sys, datetime
rows=[l.split() for l in sys.stdin if l.strip()]
stamps=[r[0] for r in rows]
sizes={r[0]:int(r[1]) for r in rows}
def d(s): return datetime.datetime.strptime(s, "%Y%m%dT%H%M%SZ").date()
keep={stamps[0]}
newest=d(stamps[0])
newest_month=newest.year*12+newest.month
days=set(); weeks=set(); months=set()
for s in stamps:
    dt=d(s)
    if (newest-dt).days < 7 and dt not in days:
        days.add(dt); keep.add(s)
    wk=dt.isocalendar()[:2]
    if (newest-dt).days < 28 and wk not in weeks:
        weeks.add(wk); keep.add(s)
    mk=dt.year*12+dt.month
    if mk not in months:
        months.add(mk)
        if newest_month-mk < 3: keep.add(s)
for s in stamps:
    if s not in keep:
        print("DELETE", s, sizes[s])
')"
CANDIDATES="$(printf '%s\n' "$PLAN" | grep -c '^DELETE' || true)"
BYTES="$(printf '%s\n' "$PLAN" | awk '$1=="DELETE"{s+=$3} END{print s+0}')"

if [ "$APPLY" = 0 ]; then
  echo "dry-run: candidates=$CANDIDATES reclaimable_bytes=$BYTES (retention not yet approved; no deletion)"
  printf '%s\n' "$PLAN" | sed -n 's/^DELETE/would_delete/'
  echo "$(date -u +%FT%TZ) dry-run backups=$COUNT candidates=$CANDIDATES bytes=$BYTES" >> "$LOG"
  exit 0
fi

[ "${OPENBOX_JANITOR_APPROVED:-0}" = "1" ] || {
  echo "refusing --apply: retention policy not approved (set OPENBOX_JANITOR_APPROVED=1 after owner approval)" >&2
  exit 1; }

DELETED=0
while read -r _ stamp _size; do
  [ -n "${stamp:-}" ] || continue
  KEYS="$(printf '%s' "$OBJECTS" | python3 -c "
import json,sys
d=json.load(sys.stdin)
for o in d.get('result',[]):
    if o['key'].startswith('open-box/$stamp/'): print(o['key'])
")"
  for k in $KEYS; do wrangler r2 object delete "$BUCKET/$k" --remote >/dev/null; done
  DELETED=$((DELETED+1))
  echo "deleted $stamp"
done <<EOF
$PLAN
EOF
echo "$(date -u +%FT%TZ) apply backups=$COUNT deleted=$DELETED bytes=$BYTES" >> "$LOG"
echo "janitor apply complete: deleted=$DELETED reclaimable_bytes=$BYTES"
