# 仓库与运行架构说明

本文描述 HydrOUC 仓库当前的实际组织方式和生产运行结构。产品目标、安全边界与切换原则见 [架构说明](architecture.md)；本文重点说明代码、部署材料和运行组件分别放在哪里、如何连接。

## 1. 总体定位

HydrOUC 是一个**一体化部署与集成仓库**，不是 Hydro 的完整 Fork。

- Hydro 应用、默认界面、HydroJudge 和 go-judge 作为外部上游依赖，按精确版本锁定。
- 本仓库维护官网与事务大厅扩展、数据库模型、部署配置、系统软件包清单、迁移工具和验收程序。
- 最终只运行一套官网与 OJ，共用 Hydro 的账号、会话、数据库和入口，不维护长期并行的新旧两套站点。

```text
浏览器
  │
  ▼
Nginx :80 ──► HydrOUC 应用 127.0.0.1:8888
                    │
                    ├─ Hydro 自带题库、比赛、提交、账号
                    ├─ hydrouc-site 官网与事务大厅扩展
                    │      ├─ MongoDB hydrouc.* 集合
                    │      └─ 官网附件目录
                    └─ HydroJudge ──► go-judge 127.0.0.1:5050
                                           └─ GCC/G++、Python、Java
```

## 2. 仓库分层

| 层 | 主要位置 | 作用 |
| --- | --- | --- |
| 上游锁定 | `release/upstream.lock.json` | 固定 Hydro、界面、HydroJudge、go-judge、Node.js 和 MongoDB 版本及发行文件摘要 |
| 系统软件锁 | `release/system-packages.lock.json` | 固定 GCC/G++、OpenJDK 及 Ubuntu 依赖闭包 |
| 运行依赖 | `runtime/` | 完整 NPM 传递依赖锁、安全覆盖、代理适配器和运行时路径测试 |
| 官网扩展 | `packages/hydrouc-site/` | 官网、事务大厅、个人中心、管理后台和 Hydro 适配 |
| 部署材料 | `deploy/` | systemd、Nginx、首装与收尾脚本、配置生成、数据迁移和判题验收 |
| 发布构建 | `scripts/build-release.mjs` | 组装 Linux 依赖、上游发行物、系统软件包、部署材料和逐文件 SHA-256 清单 |
| 测试 | `tests/`、`deploy/verification/` | 核心逻辑测试、HTTP 冒烟、语言判题和整机验收 |
| 文档 | `docs/` | 产品架构、安全、服务布局、发布、迁移、验收和上线记录 |

以下内容不进入 Git：

- `runtime/node_modules/`：本机开发依赖；
- `artifacts/`：构建输出、下载缓存和发布归档；
- `.dev/`：本地勘察、交接和私人材料；
- 真实凭据、数据库、附件和备份。

## 3. 生产运行结构

生产环境使用原生 systemd 服务，不把评测端放进 Docker：

| 单元 | 监听或职责 | 隔离边界 |
| --- | --- | --- |
| Nginx | `0.0.0.0:80`、`[::]:80` | 唯一对外 HTTP 入口，转发到本机 `8888` |
| `hydrouc-mongodb` | `127.0.0.1:27017` | 专用低权限进程，不对外监听 |
| `hydrouc-app` | `127.0.0.1:8888` | 运行 Hydro 与官网扩展，持数据库应用凭据 |
| `hydrouc-sandbox` | `127.0.0.1:5050` | go-judge；使用 cgroup v2、seccomp 和挂载隔离，不持有应用凭据 |
| `hydrouc-judge` | 连接应用和沙箱 | 使用独立 HydroJudge 账号领取并处理提交 |

Hydro 的题目和提交文件存放在 `/var/lib/hydrouc/files/hydro`；官网附件存放在
`/var/lib/hydrouc/app/portal-files`。MongoDB 数据、日志、评测缓存和沙箱文件分别位于
`/var/lib/hydrouc/` 下独立目录。

## 4. 官网扩展结构

`packages/hydrouc-site` 是加载到 Hydro 进程内的插件，不另起门户服务：

- `index.js`：Hydro Handler、登录会话、管理员权限、上传、附件下载及 `/api/portal/*` 路由。
- `lib/core.js`：输入清洗、报名状态机、Markdown 安全输出、兑换码加密与解密。
- `lib/store.js`：`hydrouc.*` MongoDB 集合的数据模型和业务操作。
- `content/site.json`：只包含已核验公开内容的初始种子。
- `templates/main.html`：覆盖 Hydro 首页模板并挂载官网静态资源。
- `public/hydrouc/`：原生 JavaScript 单页应用、样式、校徽和公开文章图片。

公开内容、个人资料、报名、认证、查询入口和密文库分开存储。兑换码库不保存可直接读取的明文身份对照表，而是根据用户本次输入派生查询索引和 AES-GCM 密钥。

扩展直接调用 Hydro 的登录、会话和权限体系，不复制用户密码、旧会话或旧 OJ 密码哈希。

## 5. 发布与部署结构

发布构建产生一个不可变目录和 `.tar.gz`。目录包含：

1. Node.js、MongoDB 和 go-judge 固定发行文件；
2. 按 Linux x64 目标安装的 NPM 依赖闭包；
3. 系统编译器和语言运行时的离线 `.deb` 闭包；
4. `hydrouc-site` 扩展；
5. systemd、Nginx、安装、迁移和验收材料；
6. `manifest.json` 与逐文件 `SHA256SUMS`。

服务器将每个版本放在：

```text
/opt/hydrouc/releases/<release-id>/
/opt/hydrouc/current -> /opt/hydrouc/releases/<release-id>/
```

服务单元始终从 `/opt/hydrouc/current` 启动，升级时切换到新版本目录。数据库迁移不随目录符号链接自动回滚，因此数据变更仍须独立备份和恢复说明。

当前生产版本为 `20261229-r3-1d0372d`。上线、迁移、回退点和重启验收记录见
[正式切换记录](reports/2026-12-29-production-integrated-switch.md)。

## 6. 数据与迁移边界

- 新站自己的业务数据使用 `hydrouc.*` 集合，不直接改写 Hydro 的题目、提交和用户集合。
- 旧站公开文章、获奖、公开成员和兑换码入口经过映射后进入新模型。
- 旧加密兑换码库保留原密文，不导出明文兑换码。
- 冻结旧库的全部实体还保存在 `hydrouc.legacy_records` 隔离集合中，该集合不由官网 API 暴露。
- 旧 OJ 的题目、比赛、队伍和提交尚未全部转换成 Hydro 模型；原始记录保留在冻结导出、隔离集合和旧系统整机快照中，需要时另行迁移。

具体规则见 [官网与事务大厅迁移](portal-migration.md)。

## 7. 已知技术边界

- 前端当前集中在单个 `app.js`，规模继续增长时应拆分为模块。
- 管理后台的内容和表单维护部分使用 JSON 编辑器，适合低频管理，不等同于大型 CMS。
- go-judge 需要高权限创建挂载命名空间和 cgroup。安全依赖 seccomp、挂载白名单、systemd 路径限制、专用账户及持续隔离验收，不能把它视为完整虚拟机隔离。
- 上游组合升级必须重新构建、校验、重启并执行语言与隔离回归，不能直接在服务器修改运行中源码。
- 安装脚本已经通过本次 Linux 实机修正，但未来更换操作系统、MongoDB 主版本或 go-judge 主版本时仍须重新完成发布验收。
