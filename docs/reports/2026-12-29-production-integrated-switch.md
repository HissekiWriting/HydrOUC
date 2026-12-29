# HydrOUC 一体化正式切换记录

日期：2026-12-29（北京时间）

## 结果

`vm-5029` 的旧官网和旧 OJ 已切换为一体化 HydrOUC。对外唯一入口仍为
`http://10.140.32.159:49080/`，Nginx 从转发旧容器 `127.0.0.1:8008` 改为转发
`127.0.0.1:8888`。旧 `/oj/` 入口以 308 跳转到新 OJ `/p`。

最终当前发布：

- 标识：`20261229-r3-1d0372d`
- 提交：`1d0372d`
- 归档 SHA-256：`ff3cdc9b2eceafddb255e6780c8def658616fb64dbd59c0e99933c625d31a485`
- 运行目录：`/opt/hydrouc/current`

## 运行与重启验收

整机重启后，以下服务均自动恢复：

- Nginx：`0.0.0.0:80` 与 `[::]:80`；
- `hydrouc-mongodb`：`127.0.0.1:27017`；
- `hydrouc-app`：`127.0.0.1:8888`；
- `hydrouc-sandbox`：`127.0.0.1:5050`；
- `hydrouc-judge`：重新连接 HydroJudge 管理接口。

go-judge `/config` 报告 cgroup v2，控制器包含 `cpu`、`cpuset`、`memory`、`pids`，seccomp 开启、内存交换限制开启，并保持 `-no-fallback`。Hydro 文件存储位于 `/var/lib/hydrouc/files/hydro`，官网附件位于 `/var/lib/hydrouc/app/portal-files`。

实际提交验证：

| 语言 | 结果 |
| --- | --- |
| C++17 | Accepted，约 6.6～9.8 ms |
| Python 3 | Accepted，约 40.4～50.5 ms |
| Java 21 | Accepted，约 289.7～295.2 ms |

Java 默认 `jar` 工具会调用被 go-judge 默认 seccomp 拒绝的 `copy_file_range`。运行配置改为在同一个受限沙箱内用 `javac` 编译、Python 标准库 `zipfile` 生成类归档，没有关闭 seccomp 或增加豁免系统调用。

## 数据迁移

旧 `ouc-oj.service` 已停止并禁用，`ouc-judge.socket` 和旧模板单元也已停用。冻结后的旧 PGlite 导出位于服务机：

```text
/var/lib/hydrouc/migration/legacy-portal.json
```

文件权限为 root 私有，大小 15,591,045 字节，SHA-256 为
`f4a5d49d0d83a91a925f4d5bed15ac03f65b836b0b5e57a9b8c1ce1a57061f58`。

新系统已迁移：

- 2 篇已发布文章；
- 2 项公开获奖记录；
- 1 个查询入口及其原 AES-GCM 加密密文库；
- 导入后的公开文章图片；
- 全部 525 条旧实体保留在 `hydrouc.legacy_records` 隔离集合中，不通过官网 API 返回。

冻结数据还包含 59 条旧题、6 个活动、24 组队伍和 53 条提交等团队 OJ 实体。它们没有强行映射成 Hydro 的题目、比赛和提交模型，原件保留在冻结导出、隔离集合和旧系统整机快照中，后续如确有需要可单独转换。

## 回退与备份

vCenter 中仍保留 `vm-5029` 的关机快照：

```text
pre-reinstall-20261229-2033 (snapshot-15001)
```

核验时 `datastore5` 中存在 512 GiB 基础盘、约 12.4 GiB 增量盘、`.vmsn` 和 `.vmsd`。该快照是重装前旧 CentOS 整机状态的回退单位，不用于长期归档。

切换前旧 Nginx 配置保存在服务机：

```text
/var/lib/hydrouc/migration/nginx-before-hydro.conf
```

r1、r2 发布目录仍在 `/opt/hydrouc/releases/`，没有被删除。回退本次应用时先切换 `current` 并恢复对应数据库状态，不能只回滚目录而忽略数据变化。

## 本机清理

删除前已核对三个本机加密归档的 SHA-256：

- 停写最终包：`4b09afe85a2b98f141d5f5743524035256ee1ff4747a5360861f69a7e71953c4`
- 旧沙箱运行时包：`70ba59c63acf54cde28a5d3d19829b3456c7475deec7d12a59664a9a5e7077dc`
- 较早在线门户包：`c578132ba69cb1e3cf3ed958724e1a9b4ce56d1615fba2da1867abfc462bd0fe`

确认服务机快照与冻结导出后，`D:\HydrOUC-private\vault` 内 20 个旧备份条目已清理，目录现为空。SSH 私钥、sudo 口令保管文件和本机当前发布包未被删除。服务机私有证据文件为：

```text
/var/lib/hydrouc/migration/backup-evidence.txt
```
