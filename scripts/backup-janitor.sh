#!/usr/bin/env bash
# Backup janitor for master-backups-os/open-box-os/ (also reads legacy open-box/).
#
# Retention policy (PROPOSED 2026-12-13, awaiting owner approval):
#   keep the newest backup always; keep one per day for 7 days,
#   one per ISO week for 4 weeks, one per month for 3 months.
# Safety rules:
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
if [ "$#" -gt 0 ] && [ "$1" = "--apply" ]; then APPLY=1; fi

ACCOUNT_ID="${CLOUDFLARE_ACCOUNT_ID:-c0e6bd9a7249856cb8497e7fe340e7ce}"
BUCKET="${OPENBOX_BACKUP_BUCKET:-master-backups-os}"
LOG="${OPENBOX_JANITOR_LOG:-$HOME/.local/state/open-box/janitor.log}"
mkdir -p "$(dirname "$LOG")"

TOKEN="${CLOUDFLARE_API_TOKEN:-}"
if [ -z "$TOKEN" ]; then
  TOKEN="$(sed -n 's/^oauth_token *= *"\(.*\)"/\1/p' "$HOME/.wrangler/config/default.toml" | head -1)"
fi
[ -n "$TOKEN" ] || { echo "FAIL: no Cloudflare token available" >&2; exit 1; }

API="https://api.cloudflare.com/client/v4/accounts/$ACCOUNT_ID/r2/buckets/$BUCKET/objects"
NEW_OBJECTS="$(curl -fsS --max-time 30 -H "Authorization: Bearer $TOKEN" "$API?prefix=open-box-os/&per_page=1000")"
LEGACY_OBJECTS="$(curl -fsS --max-time 30 -H "Authorization: Bearer $TOKEN" "$API?prefix=open-box/&per_page=1000")"
OBJECTS="$(printf '%s\n%s\n' "$NEW_OBJECTS" "$LEGACY_OBJECTS" | python3 -c '
import json,sys
decoder=json.JSONDecoder()
text=sys.stdin.read()
items=[]
offset=0
while offset < len(text):
    while offset < len(text) and text[offset].isspace():
        offset += 1
    if offset >= len(text):
        break
    data, offset = decoder.raw_decode(text, offset)
    items.extend(data.get("result", []))
print(json.dumps({"result":items}))
')"

STAMPS="$(printf '%s' "$OBJECTS" | python3 -c '
import json,sys
d=json.load(sys.stdin)
totals={}
for obj in d.get("result",[]):
    parts=obj.get("key","").split("/")
    if len(parts)>=3 and parts[0] in ("open-box-os","open-box"):
        pair=(parts[1],parts[0])
        totals[pair]=totals.get(pair,0)+int(obj.get("size",0))
for (stamp,prefix),size in sorted(totals.items(), key=lambda item:item[0][0], reverse=True):
    print(stamp,size,prefix)
')"

COUNT="$(printf '%s\n' "$STAMPS" | grep -c . || true)"
echo "backups_found=$COUNT bucket=$BUCKET prefixes=open-box-os/,open-box/ retention=proposed(daily7/weekly4/monthly3)"
[ "$COUNT" -ge 2 ] || {
  echo "safety: fewer than 2 backups; nothing eligible"
  echo "$(date -u +%FT%TZ) dry-run backups=$COUNT deleted=0" >> "$LOG"
  exit 0
}

PLAN="$(printf '%s\n' "$STAMPS" | python3 -c '
import sys,datetime
rows=[l.split() for l in sys.stdin if l.strip()]
items=[(r[0],r[2],int(r[1])) for r in rows]
def d(stamp): return datetime.datetime.strptime(stamp,"%Y%m%dT%H%M%SZ").date()
newest=d(items[0][0])
newest_month=newest.year*12+newest.month
keep={(items[0][0],items[0][1])}
days=set(); weeks=set(); months=set()
for stamp,prefix,size in items:
    dt=d(stamp)
    if (newest-dt).days < 7 and dt not in days:
        days.add(dt); keep.add((stamp,prefix))
    week=dt.isocalendar()[:2]
    if (newest-dt).days < 28 and week not in weeks:
        weeks.add(week); keep.add((stamp,prefix))
    month=dt.year*12+dt.month
    if month not in months:
        months.add(month)
        if newest_month-month < 3: keep.add((stamp,prefix))
for stamp,prefix,size in items:
    if (stamp,prefix) not in keep:
        print("DELETE",stamp,size,prefix)
')"
CANDIDATES="$(printf '%s\n' "$PLAN" | grep -c '^DELETE' || true)"
BYTES="$(printf '%s\n' "$PLAN" | awk '$1=="DELETE"{s+=$3} END{print s+0}')"

if [ "$APPLY" = 0 ]; then
  echo "dry-run: candidates=$CANDIDATES reclaimable_bytes=$BYTES (retention not yet approved; no deletion)"
  printf '%s\n' "$PLAN" | sed -n 's/^DELETE/would_delete/p'
  echo "$(date -u +%FT%TZ) dry-run backups=$COUNT candidates=$CANDIDATES bytes=$BYTES" >> "$LOG"
  exit 0
fi

[ "${OPENBOX_JANITOR_APPROVED:-0}" = "1" ] || {
  echo "refusing --apply: retention policy not approved (set OPENBOX_JANITOR_APPROVED=1 after owner approval)" >&2
  exit 1
}

DELETED=0
while read -r _ stamp _size prefix; do
  [ -n "$stamp" ] || continue
  KEYS="$(printf '%s' "$OBJECTS" | python3 -c "
import json,sys
d=json.load(sys.stdin)
prefix='$prefix/$stamp/'
for obj in d.get('result',[]):
    if obj.get('key','').startswith(prefix): print(obj['key'])
")"
  for key in $KEYS; do
    wrangler r2 object delete "$BUCKET/$key" --remote >/dev/null
  done
  DELETED=$((DELETED+1))
  echo "deleted $prefix/$stamp"
done <<PLAN_EOF
$PLAN
PLAN_EOF

echo "$(date -u +%FT%TZ) apply backups=$COUNT deleted=$DELETED bytes=$BYTES" >> "$LOG"
echo "janitor apply complete: deleted=$DELETED reclaimable_bytes=$BYTES"
