#!/usr/bin/env bash
# Validate Open Box public agent-discovery endpoints.
set -euo pipefail

BASE="${OPENBOX_BASE_URL:-https://open-box.space}"
API="${OPENBOX_API_URL:-https://api.open-box.space}"

check_status() {
  local name="$1" url="$2" expected="$3"
  local status
  status="$(curl -sS -o /tmp/open-box-agent-check.body -w '%{http_code}' --max-time 20 "$url")"
  [ "$status" = "$expected" ] || { echo "FAIL $name: HTTP $status (expected $expected)"; return 1; }
  echo "PASS $name: HTTP $status"
}

check_status "homepage" "$BASE/" "200"
check_status "robots" "$BASE/robots.txt" "200"
check_status "sitemap" "$BASE/sitemap.xml" "200"
check_status "api-catalog" "$BASE/.well-known/api-catalog" "200"
check_status "openapi" "$API/openapi.json" "200"
check_status "api-health" "$API/healthz" "200"

curl -fsS --max-time 20 -H 'Accept: text/markdown' "$BASE/" -o /tmp/open-box-agent-markdown.txt
grep -q '^# Open Box' /tmp/open-box-agent-markdown.txt
echo "PASS markdown negotiation"

curl -fsSI --max-time 20 "$BASE/" | grep -qi '^link:.*rel="api-catalog"'
echo "PASS Link headers"

python3 - "$BASE" "$API" <<'PY'
import json,sys,urllib.request,xml.etree.ElementTree as ET
base,api=sys.argv[1:3]
with urllib.request.urlopen(base+"/sitemap.xml") as r:
    root=ET.fromstring(r.read())
assert root.tag.endswith("urlset")
with urllib.request.urlopen(base+"/.well-known/api-catalog") as r:
    catalog=json.loads(r.read())
assert catalog.get("linkset") and catalog["linkset"][0].get("anchor")==api
assert catalog["linkset"][0].get("service-desc")
assert catalog["linkset"][0].get("service-doc")
with urllib.request.urlopen(base+"/robots.txt") as r:
    robots=r.read().decode()
for agent in ("GPTBot","OAI-SearchBot","Claude-Web","Google-Extended"):
    assert f"User-agent: {agent}" in robots, agent
assert f"Sitemap: {base}/sitemap.xml" in robots
with urllib.request.urlopen(api+"/openapi.json") as r:
    spec=json.loads(r.read())
assert spec.get("openapi","").startswith("3.")
print("PASS XML, robots crawler rules, API catalog and OpenAPI JSON")
PY

rm -f /tmp/open-box-agent-check.body /tmp/open-box-agent-markdown.txt
echo "Agent readiness endpoint validation complete."
