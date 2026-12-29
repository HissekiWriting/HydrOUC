# 本地构建与联调

2026-12-29 晚，r3 发布 `20261229-r3-1d0372d` 已部署到 `vm-5029` 并完成整机重启回归，详见
[正式切换记录](reports/2026-12-29-production-integrated-switch.md)。下文保留本地构建阶段及其验收边界。

## 当前机器已完成的验证

2026-12-29 在 Windows 主机完成的真实联调使用：

- MongoDB 8.0.40；
- Node.js 24.21.0；
- `hydrooj@5.1.5` 与 `@hydrooj/ui-default@4.59.2`；
- 仓库内 `hydrouc-site@1.0.0`。

Hydro 进程、数据库和官网扩展实际启动，不只是执行静态检查。以下链路已通过自动化：

- 首页 HTML、静态脚本、样式、图片和 `/p` 入口返回 200；
- 匿名、普通用户、超级管理员三类会话；
- 用户资料写入、普通用户读取自己的资料、匿名响应不含资料；
- 管理员创建报名表、普通用户报名并邀请队友、队友确认；
- 管理员创建查询、加密导入结果、正确身份得到结果、错误身份被拒绝；
- 匿名响应不包含私密查询结果；
- 私有附件拒绝匿名读取，所有者可以读取。

默认执行的命令为：

```text
npm test
npm run test:runtime
```

HTTP 联调脚本是 `deploy/verification/http-smoke.mjs`。它默认面向隔离的本机测试地址和测试账号，会写入验收记录，不能指向正式数据库。目标机验收应使用专用测试数据库或一次性安装实例。

浏览器分别以 1440 px 桌面窗口和 390×844 的真实设备指标检查；手机视口的文档宽度与视口宽度同为 390 px，没有横向溢出。

## Linux 发布包

`npm run build:release` 生成被 Git 忽略的不可变目录和 `.tar.gz`。发布物包括：

- Node.js 24.21.0 Linux x64 官方归档；
- MongoDB Server 8.0.40 Ubuntu 24.04 amd64 软件包；
- go-judge v1.14.2 官方 Linux amd64 归档；
- 按 Linux x64 目标安装的 429 个 NPM 包；
- HydrOUC 官网与事务大厅扩展；
- G++/GCC 13.3、OpenJDK 21.0.13.1 及其 Ubuntu 依赖闭包的 41 个 `.deb`；
- systemd 单元、配置模板、候选 Nginx 片段、安装/初始化脚本和验收脚本；
- 每个文件的 SHA-256 清单。

构建过程先核对三个上游发行物摘要，再检查全部系统包的摘要、大小和文件名；构出的 Linux 依赖树不得包含 Windows 原生包。

## 仍需目标 Ubuntu 完成的门槛

Windows 上不能诚实验证 Linux 挂载命名空间、cgroup、seccomp 和最终 ELF 二进制。因此发布清单保持 `built-pending-linux-integration-and-sandbox-acceptance`，直到目标机或相同 Ubuntu 24.04 环境完成：

1. 安装包摘要、账户、目录、服务单元和端口检查；
2. 用真实 Linux Node 24 重装依赖并运行定向依赖测试；
3. 启动 MongoDB、Hydro、HydroJudge 和 go-judge；
4. 运行 HTTP 冒烟与页面浏览器回归；
5. 按 `sandbox-acceptance.md` 完成文件、网络、进程、内存、CPU、输出和清理验收；
6. 用冻结旧数据完成一次迁移、备份恢复和回退演练。

只有这些项目有实机证据后才能把状态改为可切换；本地构建成功不代替这一步。
