#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

[[ ${EUID} -eq 0 ]] || { echo "judge-smoke.sh must run as root" >&2; exit 2; }
NODE=/opt/hydrouc/current/runtime-node/bin/node
HYDRO=/opt/hydrouc/current/app/runtime/node_modules/hydrooj/bin/hydrooj.js
APP_HOME=/var/lib/hydrouc/app
CONFIG=$APP_HOME/.hydro/config.json
BASE=http://127.0.0.1:8888
PID=P1000
UID_ACCEPTANCE=${1:-800001}
UNAME_ACCEPTANCE="hydrouc-acceptance-$UID_ACCEPTANCE"
JAR=$(mktemp)
trap 'rm -f "$JAR"' EXIT

PASS=$($NODE -e 'process.stdout.write(require("node:crypto").randomBytes(24).toString("base64url"))')
HOME="$APP_HOME" "$NODE" "$HYDRO" cli user create "$UNAME_ACCEPTANCE@internal.invalid" "$UNAME_ACCEPTANCE" "$PASS" "$UID_ACCEPTANCE" >/dev/null

STATUS=$(curl -sS -o /dev/null -w '%{http_code}' -c "$JAR" \
  --data-urlencode "uname=$UNAME_ACCEPTANCE" --data-urlencode "password=$PASS" "$BASE/login")
unset PASS
[[ $STATUS == 302 ]] || { echo "acceptance login failed: HTTP $STATUS" >&2; exit 1; }

submit() {
  local lang=$1 code=$2 headers rid
  headers=$(curl -sS -D - -o /dev/null -b "$JAR" -X POST \
    --data-urlencode "lang=$lang" --data-urlencode "code=$code" "$BASE/p/$PID/submit")
  rid=$(printf '%s' "$headers" | tr -d '\r' | sed -n 's#^[Ll]ocation: .*/record/\([a-f0-9]\{24\}\).*#\1#p' | head -n 1)
  [[ $rid =~ ^[a-f0-9]{24}$ ]] || { echo "submission $lang returned no record id" >&2; exit 1; }
  printf '%s\n' "$rid"
}

CPP='#include <iostream>
int main(){long long a,b;std::cin>>a>>b;std::cout<<a+b<<"\n";return 0;}'
PYTHON='a, b = map(int, input().split())
print(a + b)'
JAVA='import java.util.*;
public class Main { public static void main(String[] args) { Scanner s = new Scanner(System.in); System.out.println(s.nextLong() + s.nextLong()); } }'

RID_CPP=$(submit cc.cc17 "$CPP")
RID_PY=$(submit py.py3 "$PYTHON")
RID_JAVA=$(submit java "$JAVA")

echo "submitted cpp=$RID_CPP python=$RID_PY java=$RID_JAVA"
"$NODE" "$(dirname "$0")/wait-records.cjs" \
  /opt/hydrouc/current/app/runtime "$CONFIG" 120000 "$RID_CPP" "$RID_PY" "$RID_JAVA"

HOME="$APP_HOME" "$NODE" "$HYDRO" cli user ban "$UID_ACCEPTANCE" 'temporary acceptance account' >/dev/null || true
