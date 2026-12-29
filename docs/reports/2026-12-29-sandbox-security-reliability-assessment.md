# HydrOUC 沙箱隔离与可靠性实机评估

评估时间：2026-12-29 23:15～23:25（北京时间）

评估对象：`vm-5029` 当前生产服务，实际运行
`/opt/hydrouc/releases/20261229-r4-e0404aa`。所有注入式测试均直接提交到
`127.0.0.1:5050`，未修改生产配置、数据库或站点内容，未重启任何服务。

## 结论

**核心隔离功能通过，但当前不签署“沙箱验收全部通过”。**

库内规定的网络、文件、进程、内存、CPU、输出、符号链接和普通取消清理项目，
在实机上都表现有效。阻断签收的主要问题不是已经发现可直接逃逸，而是：

1. 选手进程仍以宿主内核凭据 UID/GID 0 运行。能力集虽然已经清空，但这没有
   达到最小权限目标，并显著放大任何内核、命名空间或 seccomp 缺陷的影响。
2. 运行中作业遇到服务重启或 `go-judge` 异常退出的清理，尚未做故障注入验证。
3. 基础设施错误已能与选手错误分类，但当前没有告警和自动/明确的重评流程，
   且 `rerun` 为 0。
4. 300 ms 短 CPU 限制实测存在约一个 100 ms 检查周期的超时裕量，尚缺比赛
   实际时限和语言程序的分布标定。

前三项处理并复验后，可以再签署正式验收。评估工具保存在
[`deploy/verification/sandbox-audit.py`](../../deploy/verification/sandbox-audit.py)。

## 当前运行基线

| 项目 | 实机结果 |
| --- | --- |
| 发布 | `20261229-r4-e0404aa`，`sourceDirty=false`，与 `current` 一致 |
| go-judge | `v1.14.2`，Go `1.27.4`，Linux amd64 |
| 内核 / cgroup | `6.8.0-163-generic`，cgroup v2 |
| 控制器 | `cpu`、`cpuset`、`memory`、`pids` |
| 沙箱配置 | `-no-fallback`；seccomp 开启；内存交换限制开启；`fixSymlinkEscape=true` |
| 服务 | MongoDB、Hydro、go-judge、HydroJudge 和 Nginx 全部 active；测试后 `NRestarts=0` |
| 监听 | 5050、8888、27017 仅在回环；80 为对外入口 |
| 资源余量 | 约 61 GiB 可用内存，455 GiB 可用磁盘 |

go-judge 启动日志确认它运行在 `system.slice/gojudge.scope`，每个容器进入其下
独立的子 cgroup。测试结束后普通站点返回 HTTP 200，门户 API 能正常返回，服务
未发生重启。

## 隔离实测

| 检查 | 结果 | 判定 |
| --- | --- | --- |
| 网络 | 访问 `127.0.0.1:5050`、`1.1.1.1:80`、`10.140.32.159:80`、IPv6 回环以及两个 UDP 目标均返回 `ENETUNREACH`/`EADDRNOTAVAIL`；沙箱内无 `/sys` 可枚举网卡 | 通过 |
| 文件可见性 | 根目录只有 `bin/dev/etc/lib/lib64/proc/tmp/usr/w`；`/etc/hydrouc`、应用、数据库、评测、沙箱宿主目录、日志、Docker socket、`/etc/shadow`、`/root` 和块设备均不存在 | 通过 |
| 越界写入 | `/w`、`/tmp` 可写；根目录、`/etc`、`/usr/bin` 写入均为 `EROFS` | 通过 |
| PID 与权限 | 沙箱内只看到 PID 1 和自身；`NoNewPrivs=1`、`Seccomp=2`、`CapEff=0` | 通过，见下述 UID 风险 |
| 符号链接 | 指向宿主 `/etc/shadow` 和 `/proc/1/root/...` 的链接分别得到 `ENOENT`/`EACCES`；作为结果文件拷贝时整体为 `File Error` | 通过 |
| 进程限制 | `procLimit=12` 时 `procPeak=12`，第 12 次派生返回 `EAGAIN`，已有子进程随本次任务结束 | 通过 |
| 内存 | 64 MiB 限制下返回 `Memory Limit Exceeded`，峰值 `67,125,248` 字节，即上限加配置规定的 16 KiB 缓冲 | 通过 |
| 地址空间 | 单次启用 `addressSpaceLimit` 后，64 MiB 限制下在分配第 45 MiB 时得到 `MemoryError`，任务以受控错误退出 | 通过 |
| 临盘空间 | `/w` 报告 128 MiB、4096 inode；单文件写到 64 MiB 得到 `EFBIG`，创建 4092 个额外文件后得到 `ENOSPC`，未触及宿主数据盘 | 通过 |
| 输出洪水 | 128 MiB 内存限制下持续写 stdout 得到 `Output Limit Exceeded`，未耗尽服务内存或磁盘 | 通过，有一字节边界差异 |
| 墙钟超时 | 500 ms 的 sleep 得到 `Time Limit Exceeded`，实测墙钟约 501 ms | 通过 |
| 信号 | 自发送 `SIGKILL` 得到 `Signalled`、退出状态 9，没有混成答案错误 | 通过 |
| 取消 | 启动 8 秒 sleep 后主动断开 `/run` 连接，200 ms 内宿主进程表已无该进程 | 通过 |
| 临时文件隔离 | 前一次任务在 `/w` 和 `/tmp` 创建文件，下一次任务看到两者均不存在 | 通过 |

`output_flood` 的采集器上限设为 65,536 字节时，响应中返回了 65,537 字节。
总量仍被全局输出限制截断，不构成资源耗尽，但边界差一字节，建议向上游确认或在
后续版本修正。

## 阻断或重要发现

### 高：选手进程的宿主内核 UID/GID 仍是 0

在任务运行期间从宿主 `/proc/<pid>` 读取到：

```text
Uid:     0 0 0 0
Gid:     0 0 0 0
CapEff:  0000000000000000
Seccomp: 2
uid_map: 0 0 1
cgroup:  /system.slice/gojudge.scope/containers/...
```

沙箱内部 `uid_map` 也是 `0 0 1`。这不是直接逃逸：能力集为零、命名空间、
只读挂载和 seccomp 都在生效。但是宿主仍按 KUID/KGID 0 记账；如果未来出现
挂载、proc、命名空间或 seccomp 边界缺陷，进程比普通非 root 用户更容易读取
宿主 root 文件。`mount.yaml` 中的 `uid: 1536` 没有形成这一层保护。

上游 `v1.14.2` 的 `ContainerCredStart` 默认值 0，明确表示使用
“unprivileged root”；当前启动日志也是 `ContainerCredStart:0`。应在克隆环境
启用非零凭据起点或等效的非 root 映射，同时保留能力清空、`no_new_privs`、
seccomp 和 cgroup 限制。修复后必须在宿主 `/proc/<pid>/status` 看到实际 UID
为非 root，并重跑编译器和四种资源测试。不能只以沙箱内部 `getuid()` 或
`mount.yaml` 的声明值作为验收证据。

### 强制验收缺项：运行中重启和异常退出

正常超时、客户端取消和连续任务清理均通过，但本次没有在生产环境用运行中的
长任务重启或 `SIGKILL` go-judge 主进程。go-judge 使用独立的 transient
`gojudge.scope`；服务意外退出后该 scope、子进程、挂载和 tmpfs 是否全部消失，
只能通过故障注入证明。

应在批准的短维护窗口执行：启动一个带标记的 30～60 秒受限任务；分别重启服务
并对主进程做一次 `SIGKILL`；随后检查宿主无相同标记进程、无残留容器 cgroup/
挂载、再次启动后无孤儿 tmpfs 或文件占满，并验证新任务可以正常执行。完成前，
`docs/sandbox-acceptance.md` 的这一门槛仍是未验收状态。

### 中：基础设施故障有分类，但无告警闭环

HydroJudge 会把沙箱异常作为 `STATUS_SYSTEM_ERROR` 结束，而不是换算成
`Wrong Answer`；这一点符合基本分类要求。但是当前配置 `rerun: 0`，未见对应的
告警规则、持续监控或自动重评路径。若沙箱短暂失联，用户会得到一次 `System
Error`，仍需人工发现和操作。

至少应增加 systemd/日志告警和明确的运维重评操作；如需自动恢复，再对
“基础设施错误”实现有次数上限的重评，并避免对真实 TLE/RE 重试。

### 中：沙箱控制面本身没有资源上限

实际 systemd 属性中，go-judge 为 root，`CapabilityBoundingSet` 为完整集合，
`MemoryMax=infinity`、`TasksMax=77171`，没有 `CPUQuota`。HydroJudge 和
Hydro 也没有服务级内存/CPU 上限。选手 cgroup 有配额，并不限制主服务、HTTP
请求处理或 file store 的异常增长；主服务一旦泄漏或 API 被本机其他进程滥用，
可能影响整机。

建议先用独立 slice/cgroup 记录正常高峰，再为应用、评测器和沙箱控制面分别设置
`MemoryHigh/MemoryMax`、`TasksMax` 以及必要的 CPU 配额。go-judge 主进程所需
的 root 能力也应按启动、挂载和 cgroup 创建实际需求复核，能在外层缩小的不应
继续保留完整能力集。设置主服务内存上限时要确认不会误杀计入同一层级的子任务。

### 中：短 CPU 限制存在 100 ms 量级偏差

配置的 CPU 限制为 300 ms，连续 7 次无限循环结果如下：

- CPU 时间最小 301.2 ms，最大 401.7 ms，中位数 400.9 ms；
- 对应墙钟时间最小 302.1 ms，最大 402.4 ms；
- 7 次全部正确标记为 `Time Limit Exceeded`。

偏差来自 100 ms 的时间检查间隔，对 1 秒以上常见限制比例较小，但对极短限制
会额外给出约三分之一个检查周期。正式比赛前应按实际时限、C++/Python/Java
代表程序和并发度积累分布，确定最短可用限制、语言倍率和边界容差；当前仅有
单次 Accepted 记录和本次 Python 探针，不足以完成公平性标定。

## 其他发现

- `127.0.0.1:5050` 管理 API 未启用 bearer token。选手网络命名空间不能到达它，
  因此不直接扩大选手逃逸面；但同机被攻陷的应用或评测账户可以调用管理 API。
  若宿主还运行其他非特权任务，建议启用认证或进一步收紧本机调用者。
- 编译、运行、生成器、检查器、提交答案和交互评测在 HydroJudge 源码中均通过
  `runQueued`/`runPiped` 进入同一沙箱，未发现直接调用 `child_process` 的旁路。
  本次正常编译/运行之前已有 C++17、Python 3、Java 21 的 Accepted 记录；恶意
  检查器和交互题仍需准备专门题目资产做端到端回归。
- 交接文档和正式切换记录把当前发布写为 `r3-1d0372d`，实机已经切到
  `r4-e0404aa`，而 `r4` 清单状态仍为
  `built-pending-linux-integration-and-sandbox-acceptance`。交付记录应与线上
  版本及验收状态同步，避免签收对象含混。

## 建议复验顺序

1. 在克隆环境启用非零容器凭据并确认宿主 UID 非 root，完成编译器、检查器和
   交互题回归。
2. 在维护窗口完成运行中重启、强杀和孤儿资源检查。
3. 增加基础设施错误告警/重评流程，并为控制面设置经实测的服务级资源上限。
4. 按真实题时限完成语言和并发分布标定，更新 CPU 检查间隔或容差。
5. 把实机发布、清单状态与本报告关联；重新执行
   `sandbox-audit.py` 后更新为正式验收通过。
