# 发布、验收与切换操作单

## 1. 本地构建

在仓库根目录执行：

```text
npm test
npm run test:runtime
npm run build:release
```

构建输出位于被 Git 忽略的 `artifacts/<release-id>/` 和 `artifacts/<release-id>.tar.gz`。不要在源码树里直接部署依赖；发布目录中的 `SHA256SUMS` 与 `manifest.json` 是本次交付的机器可读边界。

正式构建应来自已提交且工作区干净的状态。若 `sourceDirty` 为 `true`，该包只用于本地验收，不应用作切换候选。

## 2. 推送到暂存区

传输前再次记录归档散列：

```text
Get-FileHash artifacts/<release-id>.tar.gz -Algorithm SHA256
```

只上传归档到目标机独立暂存目录，例如 `/var/tmp/hydrouc/`。上传与解压不会启动服务、修改 Nginx 或触碰旧官网、旧 OJ。

在目标机核对散列后再解压。解压目录里的安装脚本还会逐项核对 `SHA256SUMS`，两者任一处不一致都停止。

## 3. 候选安装

安装需要 root，因为要在同一台 Ubuntu 上创建独立系统账户、目录、精确版本编译器和四个 systemd 单元。执行前这部分属于服务器修改，必须先获得用户对该次操作的明确同意。

```text
sudo bash /opt/hydrouc-staging/<release-id>/deploy/scripts/install-candidate.sh \
  /opt/hydrouc-staging/<release-id>
```

脚本只接受干净的首个候选安装，不覆盖已有 `/opt/hydrouc/current`。它执行：

- 校验 Ubuntu 24.04、x86_64、Python 基线和空闲端口 27017、5050、8888；
- 安装锁定的 GCC/G++、OpenJDK 21 及依赖包；
- 解出固定 Node、MongoDB 和 go-judge，不调用上游动态安装脚本；
- 建立互不共享的数据库、应用、评测和沙箱目录；
- 随机生成数据库与 HydroJudge 凭据，文件权限只给对应服务；
- 初始化 MongoDB 专用低权限应用账户和 HydroJudge 内置账号；
- 启动仅监听回环地址的候选服务；
- 把候选 Nginx 片段放到 `/etc/nginx/hydrouc-candidates/`，不加载它。

旧官网当前占用的 80、本机 8008、旧 Docker 和旧 OJ 单元不在改动范围内。脚本失败时不会自动删除已经写入的候选目录，以免误删证据；应先查看 systemd/journal，再按明确路径处理。

## 4. 候选验收

先做只读检查：

```text
systemctl status hydrouc-mongodb hydrouc-app hydrouc-sandbox hydrouc-judge
ss -ltnp
journalctl -u hydrouc-app -u hydrouc-judge -u hydrouc-sandbox -n 200
curl -H 'Accept: text/html' http://127.0.0.1:8888/
curl -X POST -H 'Content-Type: application/json' -d '{}' \
  http://127.0.0.1:8888/api/portal/site
```

确认端口只绑定在 `127.0.0.1`。候选服务不应出现在 80、校园网地址或公网映射上。

功能写入验收使用一次性数据库或测试实例，不能向即将切换的生产数据库写入固定测试口令。`deploy/verification/http-smoke.mjs` 需要三个隔离账号：一个超级管理员、两个普通账号；可通过 `HYDROUC_TEST_*` 环境变量指定，不应把真实口令写进命令历史或仓库。

评测验收按 `docs/sandbox-acceptance.md` 执行。`go-judge` 启动日志必须证明实际启用了 cgroup v2、内存控制器与 `-no-fallback`；若回退到 rlimit，候选直接判失败。编译器、程序、检查器和交互题遵循同一隔离边界。候选目前以 root 运行 go-judge，因为其上游创建挂载与 cgroup 需要相应能力；systemd 用 `InaccessiblePaths` 隐藏应用、数据库、评测凭据和日志目录，但这不能代替沙箱逃逸测试。

## 5. 数据迁移演练

先在与生产数据隔离的新 MongoDB 数据库中演练：

1. 对冻结旧数据运行导出工具；
2. 用导入工具迁移公开内容、密文库和隔离私人记录；
3. 比对文章数、图片哈希、获奖、查询入口和查询解密；
4. 备份新数据库，在空数据库恢复后再比一次；
5. 记录耗时、失败处理和人工认领的待办数量。

真实旧门户导出含个人信息。它只在受保护目录流转，不进入构建目录、Git、工单文本或验收日志。导入器输出只有计数。

## 6. 最终切换

切换是单独的变更，不在候选安装范围内自动发生。开始前至少已有：

- Linux 应用与沙箱全套验收报告；
- 最终旧数据冻结包和回读验证；
- 新数据库恢复演练；
- 经确认的正式域名、TLS、校园网访问规则与管理员账号；
- 明确的停写窗口、回退负责人和新旧数据取舍。

正式切换时停止旧入口和旧服务，取得最终数据，运行迁移并复核，再渲染 `hydrouc-final.conf.template`、替换旧站点入口并启动唯一的新站点。不会把新旧站点同时开放，也不建立长期双写。

回退单位是切换前的旧服务整机备份和新数据库备份，不是保留两套站点并行。
