#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

fail() { printf '安装收尾中止：%s\n' "$*" >&2; exit 1; }
[[ ${EUID} -eq 0 ]] || fail "必须以 root 运行"
[[ -L /opt/hydrouc/current ]] || fail "缺少 /opt/hydrouc/current"
TARGET=$(readlink -f /opt/hydrouc/current)
RELEASE_ID=$(basename "$TARGET")
[[ $RELEASE_ID =~ ^[A-Za-z0-9._-]+$ ]] || fail "发布编号无效"
[[ -x "$TARGET/runtime-node/bin/node" && -x "$TARGET/sandbox/go-judge" && -x "$TARGET/mongodb/usr/bin/mongod" ]] \
  || fail "发布二进制尚未就绪"
[[ -f /etc/hydrouc/install-secrets.json && -f /etc/hydrouc/judge.yaml ]] || fail "安装密钥尚未初始化"

export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
chmod 0711 /var/lib/hydrouc
chmod 0755 "$TARGET/app/runtime/node_modules/@esbuild/linux-x64/bin/esbuild"

MONGOD=$TARGET/mongodb/usr/bin/mongod
MONGO_LOG=/var/log/hydrouc/mongod-init.log
MONGO_PID=0
stop_temporary_mongo() {
  if [[ $MONGO_PID -eq 1 ]]; then
    runuser -u hydrouc-mongo -- "$MONGOD" --dbpath /var/lib/hydrouc/db --shutdown >/dev/null 2>&1 || true
    MONGO_PID=0
  fi
}
trap stop_temporary_mongo EXIT
runuser -u hydrouc-mongo -- "$MONGOD" --dbpath /var/lib/hydrouc/db \
  --bind_ip 127.0.0.1 --port 27017 --nounixsocket --noauth --logpath "$MONGO_LOG" --logappend --fork
MONGO_PID=1
"$TARGET/runtime-node/bin/node" "$TARGET/deploy/scripts/wait-port.cjs" 127.0.0.1 27017 30000
"$TARGET/runtime-node/bin/node" "$TARGET/deploy/scripts/initialize-mongodb.cjs" \
  "$TARGET/app/runtime" /etc/hydrouc/install-secrets.json
stop_temporary_mongo

install -m 0644 "$TARGET/deploy/systemd/"*.service /etc/systemd/system/
install -d -m 0755 /etc/nginx/hydrouc-candidates
install -m 0644 "$TARGET/deploy/nginx/hydrouc-candidate.conf" /etc/nginx/hydrouc-candidates/
install -m 0644 "$TARGET/deploy/nginx/hydrouc-final.conf.template" /etc/nginx/hydrouc-candidates/
systemctl daemon-reload
systemctl enable --now hydrouc-mongodb.service hydrouc-app.service hydrouc-sandbox.service
"$TARGET/runtime-node/bin/node" "$TARGET/deploy/scripts/wait-port.cjs" 127.0.0.1 8888 90000
"$TARGET/runtime-node/bin/node" "$TARGET/deploy/scripts/configure-hydro.cjs" \
  "$TARGET/app/runtime" /var/lib/hydrouc/app/.hydro/config.json
systemctl restart hydrouc-app.service
"$TARGET/runtime-node/bin/node" "$TARGET/deploy/scripts/wait-port.cjs" 127.0.0.1 8888 90000

APP_HOME=/var/lib/hydrouc/app
HYDRO=$TARGET/app/runtime/node_modules/hydrooj/bin/hydrooj.js
JUDGE_PASSWORD=$("$TARGET/runtime-node/bin/node" -e \
  'const s=require(process.argv[1]);process.stdout.write(s.hydroJudge)' /etc/hydrouc/install-secrets.json)
HOME="$APP_HOME" "$TARGET/runtime-node/bin/node" "$HYDRO" cli user create \
  hydrouc-judge@internal.invalid hydrouc-judge "$JUDGE_PASSWORD" 900000 >/dev/null
HOME="$APP_HOME" "$TARGET/runtime-node/bin/node" "$HYDRO" cli user setJudge 900000 >/dev/null
unset JUDGE_PASSWORD
systemctl enable --now hydrouc-judge.service
sleep 3
systemctl is-active --quiet hydrouc-mongodb.service hydrouc-app.service hydrouc-sandbox.service hydrouc-judge.service \
  || fail "至少一个候选服务未保持运行，请查看 systemd 日志"

cat > /var/lib/hydrouc/install-report.txt <<EOF
release=$RELEASE_ID
installed_at=$(date -u +%FT%TZ)
services=hydrouc-mongodb,hydrouc-app,hydrouc-sandbox,hydrouc-judge
public_entry=unchanged
old_services=untouched
state=installed-pending-verification-and-sandbox-acceptance
EOF
chmod 0600 /var/lib/hydrouc/install-report.txt
printf '候选发布 %s 已完成安装，旧官网和旧 OJ 未改动。\n' "$RELEASE_ID"
