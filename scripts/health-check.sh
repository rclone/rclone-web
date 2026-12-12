#!/usr/bin/env bash
# Production health checks for open-box. Exit 1 if any check FAILs.
# rc.open-box.space: 401 (authenticated RC behind tunnel) is healthy;
# 530 means the tunnel origin (maintainer Mac) is down.
set -u

fail=0
check() { # name url expected_codes(csv)
  local name="$1" url="$2" expect="$3"
  local code
  code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 25 "$url" || echo 000)"
  case ",$expect," in
    *",$code,"*) echo "PASS $name $code $url" ;;
    *) echo "FAIL $name $code (expected $expect) $url"; fail=1 ;;
  esac
}

check landing     "https://open-box.space/"        "200"
check app-login   "https://app.open-box.space/login" "200"
check api-healthz "https://api.open-box.space/healthz" "200"
check rc-api      "https://rc.open-box.space/"     "200,401"

body="$(curl -s --max-time 25 https://api.open-box.space/healthz || true)"
case "$body" in *'"ok":true'*) echo "PASS api-body ok" ;; *) echo "FAIL api-body $body"; fail=1 ;; esac

unauth="$(curl -s -o /dev/null -w '%{http_code}' --max-time 25 -X POST https://api.open-box.space/core/version -d '{}')"
case "$unauth" in 401) echo "PASS api-unauth 401" ;; *) echo "FAIL api-unauth $unauth (expected 401)"; fail=1 ;; esac

exit "$fail"
