# HydrOUC 项目与仓库架构手册

本文是 HydrOUC 仓库的长期查阅入口，说明项目解决什么问题、由哪些部分组成、请求与数据如何流动、版本如何发布，以及日常维护时应该查看哪些目录和命令。

相关专题：

- 产品目标与安全取舍：[架构说明](architecture.md)
- 浏览器与接口迁移：[官网与事务大厅迁移](portal-migration.md)
- 发布和切换流程：[发布与切换](release-process.md)
- 最新正式上线记录：[2026-12-29 正式切换记录](reports/2026-12-29-production-integrated-switch.md)

## 1. 项目是什么

HydrOUC 是中国海洋大学程序设计集训队使用的官网与在线评测一体化平台。它面向校内教学、日常训练和校内比赛，把原本分离的官网、事务大厅和 OJ 合并为一套系统。

项目解决的问题包括：

1. 官网与 OJ 使用同一账号和会话，不再维护两套登录。
2. 文章、课程资源、获奖记录、队员展示和新闻可以直接在统一站点发布。
3. 学生认证、队员认证、奖项认证、活动报名、组队邀请和个人结果查询由事务大厅处理。
4. 题库、比赛、提交和评测沿用 Hydro 的核心模型。
5. 发布、依赖、数据库、附件、评测工具链和回退材料可以重复构建和核验。

最终运行形态只有一套 HydrOUC。旧官网和旧 OJ 已停止对外接收流量，不长期并行、不双写。旧数据和整机快照仍保留用于迁移追溯和回退。

## 2. 项目不是什么

理解架构时需要明确以下边界：

- 本仓库不是 Hydro 的完整 Fork。Hydro、HydroJudge、默认界面和 go-judge 都是版本固定的外部依赖。
- 官网扩展不是独立 Web 服务。它由 Hydro 进程加载，复用 Hydro 的账号、会话、权限和路由框架。
- 新系统不通过改写 Hydro 的题目、提交和用户集合来保存官网业务数据；官网业务使用独立的 `hydrouc.*` 集合。
- `hydrouc.legacy_records` 是迁移隔离区，不是正常运行时的业务模型，也不由官网 API 暴露。
- 旧 OJ 的题目、比赛、队伍和提交尚未全部转换成 Hydro 模型；原件被保留，但不会自动出现在新题库或比赛中。
- 当前是单台虚拟机部署，不提供多节点高可用。回退依靠旧系统快照、数据库备份和不可变发布目录，不依靠新旧站点并行。

## 3. 总体运行架构

```text
浏览器
  │  HTTP :49080（由外部映射到主机 :80）
  ▼
┌─────────────────────── vm-5029 ───────────────────────┐
│                                                       │
│ Nginx :80                                             │
│   ├─ /、/api/portal/*、/p、/contest 等 ──► :8888      │
│   └─ /oj/ ── 308 ──► /p                               │
│                                                       │
│ hydrouc-app :8888                                     │
│   ├─ Hydro 核心：账号、题库、比赛、提交、管理          │
│   └─ hydrouc-site 扩展                               │
│        ├─ 官网页面与事务大厅                           │
│        ├─ /api/portal/* API                           │
│        └─ hydro.* 数据模型                            │
│              │                                        │
│              ├──────────────► MongoDB :27017           │
│              │                 ├─ Hydro 原生集合       │
│              │                 └─ hydrouc.* 集合       │
│              │                                        │
│              ├──────────────► /var/lib/hydrouc/files   │
│              │                 Hydro 题目与提交文件    │
│              └──────────────► portal-files             │
│                                官网附件               │
│                                                       │
│ hydrouc-judge ──领取提交──► hydrouc-app /judge/conn    │
│      │                                                │
│      └── POST /run ──► go-judge :5050                 │
│                          ├─ cgroup v2                  │
│                          ├─ seccomp                    │
│                          ├─ 挂载命名空间               │
│                          └─ GCC/G++、Python、Java      │
│                                                       │
└───────────────────────────────────────────────────────┘
```

图中的每个主干组件都是独立的 systemd 进程，并通过回环地址通信。Nginx 是唯一面向用户的入口。

## 4. 仓库在整体系统中的位置

本仓库负责“组合、定制、构建、部署和验收”，上游项目负责通用 OJ 能力。

```text
上游固定版本
  ├─ hydrooj
  ├─ @hydrooj/ui-default
  ├─ @hydrooj/hydrojudge
  ├─ go-judge
  ├─ Node.js
  └─ MongoDB / GCC / OpenJDK
            │
            ▼
       HydrOUC 发布构建
            │
            ├─ 本仓库官网扩展
            ├─ 本仓库配置与脚本
            ├─ 依赖与系统软件包锁
            └─ 摘要与验收材料
            │
            ▼
    /opt/hydrouc/releases/<id>
            │
            ▼
   /opt/hydrouc/current 符号链接
```

这样既能跟随上游发布，又不需要维护整个 Hydro 源码树。代价是升级前必须用固定组合重新构建和回归，不能直接在生产目录更新单个包。

## 5. 仓库目录地图

```text
HydrOUC/
├─ README.md
├─ package.json
├─ packages/
│  └─ hydrouc-site/
│     ├─ index.js
│     ├─ lib/
│     │  ├─ core.js
│     │  └─ store.js
│     ├─ content/site.json
│     ├─ templates/
│     │  ├─ main.html
│     │  └─ partials/nav.html
│     └─ public/hydrouc/
│        ├─ app.js
│        ├─ app.css
│        ├─ hydro-nav.css
│        ├─ ouc.svg
│        └─ cacc-award.png
├─ runtime/
│  ├─ package.json
│  ├─ package-lock.json
│  ├─ vendor/superagent-proxy/
│  └─ test-dependency-overrides.cjs
├─ release/
│  ├─ upstream.lock.json
│  └─ system-packages.lock.json
├─ deploy/
│  ├─ systemd/
│  ├─ nginx/
│  ├─ config/
│  ├─ scripts/
│  └─ verification/
├─ scripts/
│  ├─ validate-repository.mjs
│  └─ build-release.mjs
├─ tests/
├─ docs/
├─ artifacts/       # 被 Git 忽略：构建缓存和发布包
├─ .dev/            # 被 Git 忽略：本地交接与私人材料
└─ runtime/node_modules/  # 被 Git 忽略：本机开发依赖
```

### 5.1 根目录

- `README.md`：项目入口、当前生产状态、构建与测试命令。
- `package.json`：仓库级测试和发布构建入口。
- `.gitignore`：排除凭据、数据库、备份、附件、依赖和构建产物。

### 5.2 `packages/hydrouc-site`

HydrOUC 自己的主要运行代码都在这里。它是 Hydro 插件，也是一个可以独立测试的本地包。

### 5.3 `runtime`

保存 Hydro 应用需要的精确直接依赖和完整 NPM 传递依赖锁。`vendor/superagent-proxy` 是为了适配新版代理库接口而维护的小型本地依赖，不应随意删除。运行依赖锁和上游锁由仓库校验脚本交叉检查。

### 5.4 `release`

- `upstream.lock.json`：Hydro、界面、HydroJudge、go-judge、Node.js、MongoDB 的版本、来源和摘要。
- `system-packages.lock.json`：Ubuntu 24.04 下编译器和 Java 运行时的离线软件包闭包。

### 5.5 `deploy`

保存生产单元、Nginx 模板、安装脚本和可执行验收脚本。`deploy/config` 中的文件是模板，不是含真实密码的生产配置。

### 5.6 `artifacts`

本机生成的发布目录、`.tar.gz` 和下载缓存。该目录不进入 Git。每次正式发布由 `release-id`、源码提交、`manifest.json` 和 `SHA256SUMS` 唯一标识。

## 6. 官网扩展内部结构

### 6.1 Hydro 如何加载扩展

Hydro 启动时读取应用账户家目录中的 `addon.json`：

```text
/var/lib/hydrouc/app/.hydro/addon.json
```

当前加载：

1. `@hydrooj/ui-default`：Hydro 默认界面和模板系统。
2. `/opt/hydrouc/current/app/addons/hydrouc-site`：HydrOUC 扩展。

扩展后加载，因此它可以在自身模板目录中覆盖 Hydro 的模板，例如：

- `templates/main.html`：官网完整首页。访问 `/` 时不再使用默认 Hydro 仪表盘。
- `templates/partials/nav.html`：OJ、登录、管理页等内置 Hydro 页面共用的顶栏。右侧新增集训队 LOGO 和“返回集训队”入口。

### 6.2 `index.js`

`index.js` 是 Hydro 适配层，不负责独立启动服务器。它注册：

| 路由 | 作用 |
| --- | --- |
| `POST /api/portal/site` | 返回公开官网数据和当前登录用户自己的状态 |
| `POST /api/portal/:action` | 处理资料、申请、报名、查询、上传和管理后台操作 |
| `GET /api/portal/file/:id` | 按公开状态、所有者或管理员权限读取附件 |

它把 Hydro 的 `Handler`、`this.user`、会话、`PRIV` 权限和 `UserModel` 转成 HydrOUC 需要的接口。Hydro 会自动清理未登录用户和普通用户的权限边界。

### 6.3 `lib/core.js`

纯业务与安全函数集中在这里，不直接依赖 MongoDB 或 Hydro：

- 字符串、数字、布尔值和 URL 清洗；
- 资料允许字段及长度限制；
- 学生、队员、奖项申请规范化；
- 报名表、报名记录和组队状态机；
- 安全 Markdown 输出；
- CSV 解析；
- scrypt 查询索引派生和 AES-256-GCM 加解密。

将这些逻辑放在 Hydro 路由之外，使 `npm test` 能在不启动数据库和 Hydro 的情况下测试关键边界。

### 6.4 `lib/store.js`

`store.js` 封装 MongoDB 读写、索引初始化、公开种子写入和业务事务式操作。它不返回整份内部文档给不需要的用户，而是按场景拼装：

- 匿名用户只得到公开内容；
- 登录用户额外得到自己的资料、申请和报名；
- 管理员才能取得管理快照并执行审核、发布和导入；
- 兑换码密文库不会出现在普通站点响应和管理快照里。

### 6.5 `content/site.json`

保存从旧官网公开接口核验过的初始公开内容，包括文章、获奖和栏目文字。它不包含学号、联系方式、报名答案、兑换码或私有附件。

该文件只在数据库没有站点内容时写入一次。之后内容由管理员维护，不能通过修改文件覆盖生产数据。

### 6.6 浏览器端

`public/hydrouc/app.js` 和 `app.css` 是官网与事务大厅的原生单页应用：

- 使用哈希路由保持旧官网的 `#post/...`、`#hall/...` 等入口；
- 所有 DOM 内容通过安全节点 API 创建，避免把服务端数据直接拼成未转义 HTML；
- 通过同源 Cookie 调用 `/api/portal/*`；
- 登录和注册仍进入 Hydro 自身页面；
- 个人中心和事务大厅由同一个脚本根据登录状态渲染。

`hydro-nav.css` 只作用于 Hydro 内置模板顶栏，不影响官网自己的完整首页。

## 7. 数据模型

### 7.1 官网业务集合

| 集合 | 主要内容 | 是否对外公开 |
| --- | --- | --- |
| `hydrouc.site_content` | 文章、获奖、公开队员和栏目卡片 | 按 `published`、`public` 字段过滤 |
| `hydrouc.profiles` | 用户资料、展示开关和认证结果 | 仅本人和管理员读取完整资料 |
| `hydrouc.applications` | 学生、队员、奖项申请及审核回复 | 本人和管理员 |
| `hydrouc.forms` | 报名表定义、字段、时间窗口 | 开放表单可公开读取结构 |
| `hydrouc.entries` | 报名答案、成员、邀请状态 | 本人、受邀成员和管理员 |
| `hydrouc.queries` | 查询入口名称、说明和输入字段 | 入口公开，结果需核验 |
| `hydrouc.voucher_vault` | 旧站和新增查询的加密密文库 | 永不直接返回 |
| `hydrouc.files` | 附件元数据、所有者、用途和公开标记 | 受文件处理器鉴权 |
| `hydrouc.legacy_records` | 冻结旧库实体 | 不提供公开 API |

### 7.2 Hydro 原生集合

Hydro 自己的 `user`、`token`、`document`、`record`、`problem`、`contest`、`training`、`system` 等集合仍由 Hydro 管理。官网扩展不复制用户密码或旧会话，也不直接创建 Hydro 题目和提交文档。

### 7.3 兑换码加密模型

查询输入通常包含姓名、学号和联系方式。服务端不把“身份到兑换码”的明文表存入新库：

1. 对规范化后的查询输入数组和随机 salt 执行 scrypt，得到 64 字节。
2. 前 32 字节作为查询索引，后 32 字节作为 AES 密钥。
3. 使用随机 12 字节 IV、AES-256-GCM 和查询编号 AAD 加密结果。
4. 数据库只保存 salt、索引和密文。
5. 查询时用本次输入重新派生索引和密钥，只能解开对应条目。

旧站的 `voucherVault` 保持原格式迁移，因此不需要导出旧明文兑换码。

## 8. 请求链路

### 8.1 官网首页

```text
GET /
  → Nginx
  → hydrouc-app
  → Hydro HomeHandler
  → hydrouc-site 覆盖的 templates/main.html
  → 浏览器加载 /hydrouc/app.js 与 app.css
  → POST /api/portal/site
  → SPA 渲染公开内容和个人状态
```

### 8.2 Hydro 内置页面

```text
GET /p、/contest、/record、/login、/manage...
  → Nginx
  → hydrouc-app
  → Hydro 原生 Handler
  → 默认 ui-default 模板
  → hydrouc-site 覆盖的 partials/nav.html 提供统一顶栏
```

旧 `/oj/` 地址由 Nginx 308 跳转到 `/p`。

### 8.3 登录与会话

登录页面和密码处理属于 Hydro。登录成功后浏览器持有 Hydro 会话 Cookie；访问官网 API 时，扩展的 Handler 从同一个会话取得当前用户。退出、修改密码、二步验证和账号设置继续由 Hydro 原生页面负责。

### 8.4 报名与组队

1. 管理员在管理后台保存表单字段和开放时间。
2. 用户调用 `entry/create` 提交个人或队伍报名。
3. 队伍模式中，扩展把队友用户名解析成 Hydro UID。
4. 受邀队员在自己的“我的报名”中确认或拒绝。
5. 所有成员确认后状态从“组队中”变为“已组队”。
6. 管理员可把记录标为通过或不通过；本人可按规定撤回。

### 8.5 附件

上传限制为单文件不超过 4 MB，允许常见位图和 PDF/文本/二进制附件，不接受可执行脚本或被用于跨站执行的 SVG 上传。普通用户总量限制 64 MB。

文件读取流程：

1. 扩展检查文件编号只能是固定长度的十六进制值。
2. 公开文章、头像和公共附件允许匿名读取。
3. 私有附件只允许所有者或系统管理员读取。
4. 非图片响应使用下载处置，并返回 `nosniff`。

### 8.6 提交与判题

```text
用户 POST /p/<pid>/submit
  → hydrouc-app 创建 record 并通知评测
  → hydrouc-judge 通过专用账号连接应用
  → HydroJudge 从 Hydro 存储下载测试数据
  → POST http://127.0.0.1:5050/run
  → go-judge 创建受限进程和文件系统
  → 返回结果给 HydroJudge
  → HydroJudge 把状态、分数、时间和内存写回 Hydro
```

HydroJudge 能读取的缓存路径被列入 `go-judge -src-prefix`。测试数据由 go-judge 读取后复制到隔离进程，宿主应用目录和数据库目录仍对沙箱服务隐藏。

## 9. 服务器运行布局

### 9.1 发布目录

```text
/opt/hydrouc/
├─ current -> /opt/hydrouc/releases/<当前 release-id>
└─ releases/
   ├─ 20261229-r1-b1e87d9/
   ├─ 20261229-r2-8625095/
   ├─ 20261229-r3-1d0372d/
   └─ 20261229-r4-e0404aa/
```

当前生产版本是 `20261229-r4-e0404aa`。保留旧发布目录是为了快速回退应用代码。

### 9.2 配置与可变数据

| 路径 | 内容 | 所有者或用途 |
| --- | --- | --- |
| `/etc/hydrouc/mongod.conf` | MongoDB 配置 | root 只读，MongoDB 服务读取 |
| `/etc/hydrouc/judge.yaml` | HydroJudge 的沙箱和应用账号配置 | root 与评测组 |
| `/etc/hydrouc/install-secrets.json` | 安装生成的服务凭据 | 仅 root |
| `/var/lib/hydrouc/app/.hydro/` | Hydro 的 MongoDB URL 和 addon 列表 | 应用账户 |
| `/var/lib/hydrouc/app/portal-files/` | 官网附件本体 | 应用账户 |
| `/var/lib/hydrouc/files/hydro/` | Hydro 原生文件存储 | 应用账户 |
| `/var/lib/hydrouc/db/` | MongoDB 数据 | 数据库账户 |
| `/var/lib/hydrouc/judge/cache/` | HydroJudge 测试数据缓存 | 评测账户 |
| `/var/lib/hydrouc/sandbox/` | go-judge 文件存储 | 沙箱服务 |
| `/var/lib/hydrouc/migration/` | 冻结旧数据、旧 Nginx 配置和回退证据 | 仅 root |
| `/var/log/hydrouc/` | MongoDB 日志 | 数据库账户 |

### 9.3 systemd 单元

| 单元 | 启动命令核心 | 端口 |
| --- | --- | --- |
| `nginx` | 系统 Nginx | `0.0.0.0:80`、`[::]:80` |
| `hydrouc-mongodb` | 固定版本 `mongod` | `127.0.0.1:27017` |
| `hydrouc-app` | 固定 Node 运行 `hydrooj` | `127.0.0.1:8888` |
| `hydrouc-sandbox` | go-judge 与 mount 配置 | `127.0.0.1:5050` |
| `hydrouc-judge` | HydroJudge 守护进程 | 主动连接应用，无监听端口 |

`hydrouc-app` 配置了 `DEFAULT_STORE_PATH` 和 `HYDROUC_PORTAL_FILES`，避免 Hydro 默认尝试写入 `/data`。

## 10. 发布构建与版本管理

### 10.1 构建输入

`npm run build:release` 读取：

- Git 当前提交及工作区状态；
- `release/upstream.lock.json`；
- `release/system-packages.lock.json`；
- `runtime/package-lock.json`；
- `packages/hydrouc-site`；
- `deploy`；
- `artifacts/cache` 和 `artifacts/system-debs` 中按摘要验证过的发行物。

### 10.2 构建输出

每个发布包含：

```text
<release-id>/
├─ manifest.json
├─ SHA256SUMS
├─ app/
│  ├─ runtime/node_modules/
│  └─ addons/hydrouc-site/
├─ dist/
│  ├─ node-...tar.xz
│  ├─ mongodb-...deb
│  ├─ go-judge-...tar.gz
│  └─ ubuntu-packages/*.deb
└─ deploy/
```

构建时会：

1. 校验上游归档和系统包的 SHA-256。
2. 按 `linux-x64` 目标和 `runtime/package-lock.json` 安装 NPM 依赖。
3. 拒绝混入 Windows 原生依赖。
4. 生成不可变 `manifest.json`。
5. 为除清单外的全部文件生成 `SHA256SUMS`。
6. 生成可传输的 `.tar.gz`。

`manifest.json` 里的 `sourceDirty=false` 表示它来自干净的 Git 提交。正式发布应满足这一条件。

### 10.3 切换和回退

部署新版本时先完整解压到新的 `/opt/hydrouc/releases/<id>`，验证文件摘要，再把 `current.next` 原子重命名到 `current`，随后重启服务。

应用回退：

```text
systemctl stop hydrouc-judge hydrouc-app hydrouc-sandbox
ln -s /opt/hydrouc/releases/<上一版本> /opt/hydrouc/current.next
mv -Tf /opt/hydrouc/current.next /opt/hydrouc/current
systemctl start hydrouc-sandbox hydrouc-app
systemctl start hydrouc-judge
```

这只是应用文件回退。若发布执行了数据库迁移，必须先评估数据兼容性并按对应备份恢复，不能只回滚符号链接。

## 11. 日常查阅与运维命令

### 11.1 查看当前版本

```text
readlink -f /opt/hydrouc/current
cat /var/lib/hydrouc/install-report.txt
```

### 11.2 查看服务与端口

```text
systemctl status nginx hydrouc-mongodb hydrouc-app hydrouc-sandbox hydrouc-judge
ss -ltnp
systemctl --failed
```

预期应用、数据库和沙箱只监听回环地址；Nginx 监听 80。

### 11.3 查看日志

```text
journalctl -u hydrouc-app -n 200 --no-pager
journalctl -u hydrouc-judge -n 200 --no-pager
journalctl -u hydrouc-sandbox -n 200 --no-pager
journalctl -u hydrouc-mongodb -n 200 --no-pager
```

### 11.4 无写入健康检查

```text
curl -H 'Accept: text/html' http://127.0.0.1:8888/
curl -X POST -H 'Content-Type: application/json' -d '{}' \
  http://127.0.0.1:8888/api/portal/site
curl -sS http://127.0.0.1:5050/config
```

`/config` 应显示：

- `cgroupType: 2`
- `cgroupControllers` 包含 `cpu`、`cpuset`、`memory`、`pids`
- `seccomp: true`
- `memorySwapLimitEnabled: true`

### 11.5 判题回归

仓库提供 `deploy/verification/judge-smoke.sh`。它会创建临时评测账号并向默认 A+B 题分别提交 C++17、Python 3 和 Java，等待结果后封禁临时账号。生产使用前应确认临时 UID 未占用，并清楚它会新增提交记录。

## 12. 本地开发与测试

```text
npm test
npm run test:runtime
npm run build:release -- --id=<release-id>
```

- `npm test`：仓库规则、内容隐私、输入清洗、表单状态机、查询加密和导航模板测试。
- `npm run test:runtime`：验证压缩、解压、代理调用等依赖覆盖路径。
- `build:release`：生成 Linux 目标发布归档。

需要真实 Hydro 的联调使用一次性数据库，不应指向生产库。HTTP 冒烟会创建资料、报名表和查询记录。

## 13. 安全模型

### 13.1 网络边界

- 公网只进入 Nginx。
- MongoDB、Hydro、go-judge 均只监听 `127.0.0.1`。
- go-judge 没有公网访问能力；沙箱进程默认不共享主机网络命名空间。

### 13.2 账户边界

- `hydrouc-mongo`：只运行数据库。
- `hydrouc-app`：持应用数据库凭据，可读写应用文件，不直接启动选手代码。
- `hydrouc-judge`：持评测账号凭据，向沙箱提交任务，不能读取数据库。
- go-judge：看不到 `/etc/hydrouc`、应用目录、数据库目录和日志目录；为了读取测试数据缓存，只能额外读取评测缓存路径。

### 13.3 沙箱边界

go-judge 目前需要高权限创建挂载和 cgroup，因此进程本身以 root 运行。主要保护来自独立的挂载视图、seccomp、cgroup、进程数和资源限制，不是把控制器本身当作无权限程序。

默认 seccomp 会拒绝 `copy_file_range` 等不必要的数据搬运接口。Java 编译器默认 `jar` 工具使用该接口时会失败，因此 Hydro 的 Java 配置在相同沙箱内使用 `javac` 和 Python 标准库 `zipfile` 生成类归档，未通过关闭 seccomp 解决兼容问题。

### 13.4 凭据与数据

- 安装脚本随机生成 MongoDB 管理员、应用和 HydroJudge 口令。
- 真实配置只在服务器 `/etc/hydrouc` 和受保护的应用家目录。
- Git 不保存真实密码、数据库导出、私有附件或兑换码。
- 冻结旧库导出包含个人信息，位于 root 私有的迁移目录。

## 14. 数据迁移结构

旧系统是单文件 PGlite，记录存放在 `entity(kind, id, body)`。

切换时执行：

```text
停止旧 ouc-oj
  → 导出冻结 PGlite
  → 导入公开内容到 hydrouc.site_content
  → 迁移兑换码密文库
  → 全部旧实体写入 hydrouc.legacy_records
  → 校验图片和公开 API
  → 切换 Nginx
```

目前迁移结果：

- 2 篇文章；
- 2 项公开获奖；
- 1 个查询入口和 1 份加密兑换码密文库；
- 525 条旧实体完整保留在隔离集合与 root 私有导出中；
- 旧 OJ 的 59 道题、6 个活动、24 组队伍和 53 条提交等原始实体已保留，但尚未规范化到 Hydro 题目、比赛和提交模型。

后续若要继续使用旧题库和比赛成绩，需要单独设计转换器、ID 映射、用户认领和幂等导入规则，不能直接批量插入 Hydro 集合。

## 15. 扩展和维护指南

### 15.1 增加官网页面

1. 在 `public/hydrouc/app.js` 增加视图和路由。
2. 若需要新数据，在 `index.js` 注册动作，在 `store.js` 实现存取。
3. 输入先经过 `core.js` 清洗。
4. 更新 `tests/hydrouc-site.test.cjs`。
5. 通过新发布部署，不直接修改服务器 `/opt` 中旧文件。

### 15.2 增加业务集合

先在 `store.js` 明确文档结构、索引、所有者和公开投影，再添加 API。不要在页面 Handler 中直接拼装数据库查询。

### 15.3 修改 Hydro 内置界面

优先只覆盖必要的模板片段，例如当前只覆盖：

- 首页 `main.html`
- 顶栏 `partials/nav.html`

对应样式放在扩展 `public` 目录，避免修改上游 npm 包源码。升级 Hydro 后应对比上游同版本模板，确认覆盖片段没有遗漏新功能。

### 15.4 升级上游组合

1. 更新锁文件和完整依赖锁。
2. 重跑审计、路径测试和法律/许可证检查。
3. 在本机构建新归档。
4. 测试模板覆盖是否仍兼容新 UI。
5. 在目标机执行 C++、Python、Java、上传、查询、报名和权限回归。
6. 整机重启后再次确认所有单元与判题链路。

## 16. 已知限制与后续方向

1. 官网前端目前集中在单个 `app.js`，继续扩大后应拆分模块和组件。
2. 管理后台部分资源使用 JSON 编辑器，适合低频维护，不适合复杂内容协作。
3. 旧 OJ 数据只完成保全，尚未完成语义迁移。
4. 单机部署存在主机级单点；当前回退依赖快照与备份。
5. go-judge 控制器权限较高，需要在内核或 go-judge 升级后重跑隔离验收。
6. 生产升级目前依靠仓库脚本和人工验收，尚未接入持续集成与自动发布。

## 17. 快速索引

| 想了解或修改 | 首先查看 |
| --- | --- |
| 首页和事务大厅 | `packages/hydrouc-site/public/hydrouc/app.js` |
| API 和权限 | `packages/hydrouc-site/index.js` |
| 清洗与加密 | `packages/hydrouc-site/lib/core.js` |
| MongoDB 模型 | `packages/hydrouc-site/lib/store.js` |
| Hydro 内置顶栏 | `packages/hydrouc-site/templates/partials/nav.html` |
| 服务单元 | `deploy/systemd/*.service` |
| 安装和迁移 | `deploy/scripts/` |
| 上游版本 | `release/upstream.lock.json` |
| 系统运行包 | `release/system-packages.lock.json` |
| 发布构建 | `scripts/build-release.mjs` |
| 判题与 HTTP 验收 | `deploy/verification/` |
| 上线结果和回退证据 | `docs/reports/2026-12-29-production-integrated-switch.md` |
