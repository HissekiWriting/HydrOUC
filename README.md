# HydrOUC

HydrOUC 是校内教学、训练和比赛使用的在线评测平台。本仓库维护 HydrOUC 的部署设计、上游版本锁定、站点配置、主题与集成扩展，以及发布和验收材料。

截至 2026-12-29，本仓库处于**一体化网站已实现、本地真实联调通过、Linux 发布候选已可构建、等待目标机整套验收**阶段。官网与事务大厅作为 Hydro 原生扩展运行；Windows 本机已经用真实 MongoDB 8.0.40、Node.js 24.21.0 和 Hydro 5.1.5 跑通匿名/普通用户/管理员会话、内容发布、报名组队、身份资料、加密查询和私密附件权限。Linux 评测沙箱、编译器运行时和目标机备份恢复仍未完成实机验收，因此尚未在服务器安装新系统，也没有替换旧官网或旧 OJ。当前候选不能直接用于正式切换，依据见 [本地验证](docs/local-validation.md) 与 [候选安全复核](docs/security-review.md)。

## 交付边界

- 最终交付是一个包含官网内容和 OJ 功能的一体化 HydrOUC，由它直接替换现有官网和旧 OJ；新旧版本不作为两套站点长期并行运行。
- 上游 Hydro、HydroJudge、界面包和 `go-judge` 作为外部依赖固定版本。部署仓库只维护自己的组合、配置、界面与扩展，不复制整个上游源码。
- 服务器实机改动仍须先给出目的、范围、安全影响、验证和回退方案，再取得用户同意。本仓库中的文件不等于实机变更授权。
- `.dev/` 保存本地交接和勘察材料，其中可能包含敏感信息，始终不提交到 Git。

目标结构和取舍见 [架构说明](docs/architecture.md)，发布方式见 [发布与切换](docs/release-process.md)，评测安全门槛见 [沙箱与计时验收](docs/sandbox-acceptance.md)。

## 当前基线

- 目标系统：已有 `vm-5029` 上的 Ubuntu 24.04.5 LTS，内核 6.8.0-163-generic，x86_64。
- 应用候选：`hydrooj@5.1.5`、`@hydrooj/ui-default@4.59.2`。
- 评测候选：`@hydrooj/hydrojudge@4.1.0`、`go-judge@v1.14.2`。
- 一体化站点：仓库内 `packages/hydrouc-site`，普通用户、管理员和业务数据都运行在同一套 Hydro 会话与进程内。
- 数据库候选：MongoDB Server 8.0.40 Ubuntu 24.04 amd64，发行包摘要已锁定。
- 编译与运行：GCC/G++ 13.3、OpenJDK 21.0.13.1 及 Ubuntu 依赖闭包 41 个包已逐文件锁定；Python 基线为 3.12.3-0ubuntu2.1。
- 传递依赖：对已确认存在公告的组件采用精确覆盖，并维护一个仅解决代理库接口变化的小适配器；注册表审计在 2026-12-29 为零。覆盖与测试范围见安全复核。
- 运行时候选：Node.js 24.21.0 Linux x64，已记录官方发行文件摘要；Node 版本满足 `hydrooj` 声明的 `>=22` 要求。
- 反向代理使用目标机已有 Nginx；候选与正式配置只作为模板和隔离片段保存，安装脚本不改写旧站占用的 80 端口。
- Linux 版完整发布目录和归档已在本地实建；具体产物位于被忽略的 `artifacts/`，不会误提交到源码版本库。

应用完整传递依赖解析在 [runtime/package-lock.json](runtime/package-lock.json)，机器可读的上游记录在 [release/upstream.lock.json](release/upstream.lock.json)。这些版本是待组合验证的候选，不是已通过兼容性、安全或性能验收的结论。

## 本地校验

静态校验与官网核心测试只使用 Node.js 内置模块：

```text
npm test
```

它检查直接依赖与传递依赖锁一致、版本必须精确锁定、NPM 包必须带完整性摘要、源码依赖必须固定提交，以及敏感目录和文件不会进入版本库。该检查不替代依赖漏洞复核、发布包构建和目标系统的沙箱验收。

定向依赖路径测试要先按锁安装运行依赖：

```text
npm --prefix runtime ci --ignore-scripts
npm run test:runtime
```

测试覆盖当前 Hydro/界面实际使用的压缩、解压、文本转换和代理调用形状。它在当前 Windows 环境通过；发布前仍须在 Linux 构建环境重跑并完成整套应用联调。

Linux 发布构建与本地 HTTP 联调：

```text
npm run build:release
node deploy/verification/http-smoke.mjs http://127.0.0.1:18888
```

构建脚本把 Node、MongoDB、go-judge、Linux 目标 NPM 依赖、系统软件包闭包、Hydro 扩展、部署单元和验收脚本放入同一不可变目录并生成 SHA-256 清单，再打包为 `.tar.gz`。测试地址必须对应一次性实例；HTTP 冒烟会创建报名和查询记录。

## 目录

| 路径 | 用途 |
| --- | --- |
| `docs/` | 架构、发布、切换和验收边界 |
| `release/` | 上游版本锁定与后续发布清单 |
| `runtime/` | 应用直接依赖和完整 NPM 传递依赖锁 |
| `packages/hydrouc-site/` | 官网、事务大厅、管理后台和公开内容种子 |
| `deploy/` | systemd、Nginx、安装/迁移脚本与 HTTP 验收 |
| `tests/` | 权限、表单、加密查询和内容隐私测试 |
| `config/examples/` | 不含真实凭据的配置样例 |
| `scripts/` | 本地静态校验 |

Hydro 与相关组件使用 AGPL；维护修改并通过网络提供服务时，需要履行相应源码提供义务。本仓库目前不为 HydrOUC 自行选择对外许可证。

