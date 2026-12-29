#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

fail() { printf '安装中止：%s\n' "$*" >&2; exit 1; }
[[ ${EUID} -eq 0 ]] || fail "必须以 root 运行"
[[ $# -eq 1 ]] || fail "用法：install-candidate.sh <解压后的发布目录>"
SOURCE=$(readlink -f "$1")
[[ -f "$SOURCE/manifest.json" && -f "$SOURCE/SHA256SUMS" ]] || fail "发布目录不完整"

export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
source /etc/os-release
[[ ${ID:-} == ubuntu && ${VERSION_ID:-} == 24.04 ]] || fail "目标系统必须是 Ubuntu 24.04"
[[ $(uname -m) == x86_64 ]] || fail "目标架构必须是 x86_64"
for command in sha256sum tar xz dpkg dpkg-deb dpkg-query useradd getent ss systemctl runuser curl; do
  command -v "$command" >/dev/null || fail "缺少系统命令 $command"
done

RELEASE_ID=$(sed -n 's/.*"releaseId": "\([^"]*\)".*/\1/p' "$SOURCE/manifest.json" | head -n 1)
[[ $RELEASE_ID =~ ^[A-Za-z0-9._-]+$ ]] || fail "发布编号无效"
(cd "$SOURCE" && sha256sum --quiet -c SHA256SUMS) || fail "发布文件摘要校验失败"
[[ ! -e /opt/hydrouc/current ]] || fail "/opt/hydrouc/current 已存在；本脚本只安装首个候选，不覆盖现有发布"
[[ ! -e "/opt/hydrouc/releases/$RELEASE_ID" ]] || fail "发行目录已经存在"

for port in 27017 5050 8888; do
  if ss -H -ltn "sport = :$port" | grep -q .; then fail "端口 $port 已被占用"; fi
done

TARGET=/opt/hydrouc/releases/$RELEASE_ID
install -d -m 0755 /opt/hydrouc/releases /etc/hydrouc /var/backups/hydrouc
install -d -m 0711 /var/lib/hydrouc
install -d -m 0750 /var/log/hydrouc
cp -a "$SOURCE" "$TARGET"
chmod -R u=rwX,go=rX "$TARGET"
ln -s "/opt/hydrouc/releases/$RELEASE_ID" /opt/hydrouc/current
chmod 0755 "$TARGET/deploy/scripts/"*.sh

install -d -m 0755 "$TARGET/runtime-extract" "$TARGET/sandbox" "$TARGET/mongodb"
tar -xJf "$TARGET"/dist/node-v*.tar.xz -C "$TARGET/runtime-extract"
mv "$TARGET"/runtime-extract/node-v*-linux-x64 "$TARGET/runtime-node"
rmdir "$TARGET/runtime-extract"
tar -xzf "$TARGET"/dist/go-judge_*.tar.gz -C "$TARGET/sandbox"
dpkg-deb -x "$TARGET"/dist/mongodb-org-server_*.deb "$TARGET/mongodb"
chmod 0755 "$TARGET/runtime-node/bin/node" "$TARGET/sandbox/go-judge" "$TARGET/mongodb/usr/bin/mongod"
chmod 0755 "$TARGET/app/runtime/node_modules/@esbuild/linux-x64/bin/esbuild"

PYTHON_VERSION=$(dpkg-query -W -f='${Version}' python3 2>/dev/null || true)
[[ $PYTHON_VERSION == '3.12.3-0ubuntu2.1' ]] || fail "Python 基线不一致：需要 3.12.3-0ubuntu2.1，实际 ${PYTHON_VERSION:-未安装}"
dpkg --install "$TARGET"/dist/ubuntu-packages/*.deb
g++ --version | grep -q '13\.3\.0'
gcc --version | grep -q '13\.3\.0'
javac -version 2>&1 | grep -q '21\.0\.13\.1'

make_account() {
  local name=$1 home=$2
  if ! getent passwd "$name" >/dev/null; then
    useradd --system --user-group --home-dir "$home" --no-create-home --shell /usr/sbin/nologin "$name"
  fi
}
make_account hydrouc-app /var/lib/hydrouc/app
make_account hydrouc-mongo /var/lib/hydrouc/db
make_account hydrouc-judge /var/lib/hydrouc/judge

install -d -m 0700 -o hydrouc-app -g hydrouc-app /var/lib/hydrouc/app /var/lib/hydrouc/app/.hydro /var/lib/hydrouc/app/portal-files
install -d -m 0700 -o hydrouc-app -g hydrouc-app /var/lib/hydrouc/files
install -d -m 0700 -o hydrouc-mongo -g hydrouc-mongo /var/lib/hydrouc/db
install -d -m 0700 -o hydrouc-mongo -g hydrouc-mongo /var/log/hydrouc
install -d -m 0700 -o hydrouc-judge -g hydrouc-judge /var/lib/hydrouc/judge /var/lib/hydrouc/judge/cache /var/lib/hydrouc/judge/tmp
install -d -m 0700 -o root -g root /var/lib/hydrouc/sandbox /var/lib/hydrouc/sandbox/files

install -m 0640 -o root -g hydrouc-mongo "$TARGET/deploy/config/mongod.conf" /etc/hydrouc/mongod.conf
SECRETS=/etc/hydrouc/install-secrets.json
"$TARGET/runtime-node/bin/node" "$TARGET/deploy/scripts/generate-secrets.cjs" "$SECRETS"
"$TARGET/runtime-node/bin/node" "$TARGET/deploy/scripts/render-configs.cjs" \
  "$TARGET/deploy" "$SECRETS" /var/lib/hydrouc/app /etc/hydrouc/judge.yaml
chown root:hydrouc-judge /etc/hydrouc/judge.yaml
chmod 0640 /etc/hydrouc/judge.yaml
chown -R hydrouc-app:hydrouc-app /var/lib/hydrouc/app/.hydro
chmod 0600 /var/lib/hydrouc/app/.hydro/config.json /var/lib/hydrouc/app/.hydro/addon.json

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
  "$TARGET/app/runtime" "$SECRETS"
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
  'const s=require(process.argv[1]);process.stdout.write(s.hydroJudge)' "$SECRETS")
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
printf '候选发布 %s 已安装到回环端口，旧官网和旧 OJ 未改动。下一步运行完整验收。\n' "$RELEASE_ID"
