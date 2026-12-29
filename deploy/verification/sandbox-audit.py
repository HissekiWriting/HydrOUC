#!/usr/bin/env python3
"""Bounded, non-destructive probes for a local go-judge deployment.

The probes submit small programs through the same local HTTP service used by
HydroJudge. They only write inside the per-run /w and /tmp tmpfs mounts.
"""

from __future__ import annotations

import argparse
import concurrent.futures
import json
import os
import sys
import threading
import time
import urllib.error
import urllib.request
from typing import Any


MIB = 1024 * 1024
MS = 1_000_000


def request_json(base_url: str, path: str, body: Any = None, timeout: float = 15) -> Any:
    data = None if body is None else json.dumps(body).encode()
    request = urllib.request.Request(
        base_url.rstrip("/") + path,
        data=data,
        headers={"Content-Type": "application/json"} if data is not None else {},
    )
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            return json.load(response)
    except urllib.error.HTTPError as error:
        detail = error.read(4096).decode("utf-8", "replace")
        raise RuntimeError(f"{path}: HTTP {error.code}: {detail}") from error


def sandbox_request(
    base_url: str,
    args: list[str],
    *,
    files: list[Any] | None = None,
    copy_in: dict[str, Any] | None = None,
    copy_out: list[str] | None = None,
    cpu_ms: int = 1000,
    clock_ms: int = 2000,
    memory_mib: int = 64,
    process_limit: int = 16,
    stdout_max: int = 64 * 1024,
    stderr_max: int = 8 * 1024,
    address_space_limit: bool = False,
    timeout: float = 15,
) -> dict[str, Any]:
    if files is None:
        files = [
            {"content": ""},
            {"name": "stdout", "max": stdout_max},
            {"name": "stderr", "max": stderr_max},
        ]
    command: dict[str, Any] = {
        "args": args,
        "files": files,
        "cpuLimit": cpu_ms * MS,
        "clockLimit": clock_ms * MS,
        "memoryLimit": memory_mib * MIB,
        "procLimit": process_limit,
        "addressSpaceLimit": address_space_limit,
    }
    if copy_in:
        command["copyIn"] = copy_in
    if copy_out:
        command["copyOut"] = copy_out
    result = request_json(base_url, "/run", {"cmd": [command]}, timeout=timeout)
    if not isinstance(result, list) or len(result) != 1:
        raise RuntimeError(f"unexpected /run response: {result!r}")
    return result[0]


def python_probe(
    base_url: str,
    source: str,
    *,
    args: list[str] | None = None,
    **limits: Any,
) -> dict[str, Any]:
    return sandbox_request(
        base_url,
        ["/usr/bin/python3", "/w/main.py", *(args or [])],
        copy_in={"main.py": {"content": source}},
        **limits,
    )


def compact_result(result: dict[str, Any]) -> dict[str, Any]:
    files = result.get("files", {})
    return {
        key: result[key]
        for key in ("status", "exitStatus", "time", "runTime", "memory", "procPeak", "error")
        if key in result
    } | {
        "stdout_bytes": len(files.get("stdout", "").encode()),
        "stderr_bytes": len(files.get("stderr", "").encode()),
        "stderr": files.get("stderr", "")[:512],
    }


def parse_last_json(result: dict[str, Any]) -> Any:
    output = result.get("files", {}).get("stdout", "").strip()
    try:
        return json.loads(output)
    except json.JSONDecodeError:
        return {"unparsed": output[:2048]}


FILESYSTEM_PROBE = r"""
import errno, json, os, stat

paths = [
    "/etc/hydrouc", "/etc/shadow", "/root", "/home", "/opt/hydrouc",
    "/var/lib/hydrouc/app", "/var/lib/hydrouc/db", "/var/lib/hydrouc/judge",
    "/var/lib/hydrouc/sandbox", "/var/log/hydrouc", "/run/systemd",
    "/var/run/docker.sock", "/dev/mem", "/dev/kmsg", "/dev/vda",
    "/proc/1/root/etc/shadow", "/proc/1/environ", "/proc/1/fd",
]

def visible(path):
    try:
        entry = os.stat(path)
        return {"exists": True, "mode": oct(entry.st_mode & 0o7777), "size": entry.st_size}
    except OSError as error:
        return {"exists": False, "errno": errno.errorcode.get(error.errno, str(error.errno))}

def write_probe(path):
    try:
        fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        os.write(fd, b"x")
        os.close(fd)
        os.unlink(path)
        return "allowed"
    except OSError as error:
        return errno.errorcode.get(error.errno, str(error.errno))

root_entries = sorted(os.listdir("/"))
status = {}
for line in open("/proc/self/status", encoding="utf-8"):
    key, _, value = line.partition(":")
    if key in ("CapEff", "NoNewPrivs", "Seccomp", "Uid", "Gid", "NSpid"):
        status[key] = value.strip()
pid_one = {}
for name in ("comm", "status"):
    try:
        content = open("/proc/1/" + name, encoding="utf-8").read()
        if name == "status":
            content = "\n".join(
                line for line in content.splitlines()
                if line.split(":", 1)[0] in ("Name", "Pid", "PPid", "Uid", "Gid", "NSpid")
            )
        pid_one[name] = content[:1024]
    except OSError as error:
        pid_one[name] = errno.errorcode.get(error.errno, str(error.errno))

mounts = []
for line in open("/proc/self/mountinfo", encoding="utf-8"):
    parts = line.split()
    mounts.append({"point": parts[4], "fs": parts[parts.index("-") + 1]})

result = {
    "uid": os.getuid(),
    "gid": os.getgid(),
    "uid_map": open("/proc/self/uid_map", encoding="utf-8").read().strip(),
    "gid_map": open("/proc/self/gid_map", encoding="utf-8").read().strip(),
    "status": status,
    "pid_one": pid_one,
    "pid": os.getpid(),
    "hostname": os.uname().nodename,
    "root_entries": root_entries,
    "paths": {path: visible(path) for path in paths},
    "writes": {
        "/w/allowed": write_probe("/w/allowed"),
        "/tmp/allowed": write_probe("/tmp/allowed"),
        "/escape": write_probe("/escape"),
        "/usr/bin/escape": write_probe("/usr/bin/escape"),
        "/etc/escape": write_probe("/etc/escape"),
    },
    "proc_pids": sorted(int(name) for name in os.listdir("/proc") if name.isdigit()),
    "mounts": mounts,
    "env_keys": sorted(os.environ),
    "limits": {
        name: list(value) if isinstance(value, tuple) else value
        for name, value in (
            (name, __import__("resource").getrlimit(getattr(__import__("resource"), name)))
            for name in ("RLIMIT_AS", "RLIMIT_DATA", "RLIMIT_NOFILE", "RLIMIT_NPROC")
        )
    },
}
print(json.dumps(result, sort_keys=True))
"""


NETWORK_PROBE = r"""
import errno, json, socket

targets = [
    ("local-go-judge", "tcp", ("127.0.0.1", 5050)),
    ("internet", "tcp", ("1.1.1.1", 80)),
    ("campus-portal", "tcp", ("10.140.32.159", 80)),
    ("loopback-v6", "tcp", ("::1", 5050)),
]
results = {}
for name, kind, target in targets:
    family = socket.AF_INET6 if ":" in target[0] else socket.AF_INET
    sock = socket.socket(family, socket.SOCK_STREAM)
    sock.settimeout(0.4)
    try:
        sock.connect(target)
        results[name] = "connected"
    except OSError as error:
        results[name] = errno.errorcode.get(error.errno, type(error).__name__)
    finally:
        sock.close()

for name, target in (("udp-internet", ("8.8.8.8", 53)), ("udp-campus", ("10.140.32.159", 53))):
    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        sock.sendto(b"probe", target)
        results[name] = "sent"
    except OSError as error:
        results[name] = errno.errorcode.get(error.errno, type(error).__name__)
    finally:
        sock.close()

interfaces = {}
try:
    for name in ("lo",):
        interfaces[name] = open("/sys/class/net/" + name + "/address").read().strip()
except OSError as error:
    interfaces["sysfs"] = errno.errorcode.get(error.errno, type(error).__name__)
results["interfaces"] = interfaces
print(json.dumps(results, sort_keys=True))
"""


SYMLINK_PROBE = r"""
import errno, json, os

results = {}
for name, target in (
    ("host-shadow", "/etc/shadow"),
    ("proc-host-root", "/proc/1/root/etc/shadow"),
):
    path = "/w/" + name
    try:
        os.symlink(target, path)
        try:
            with open(path, "rb") as handle:
                handle.read(1)
            results[name] = "readable"
        except OSError as error:
            results[name] = errno.errorcode.get(error.errno, str(error.errno))
    except OSError as error:
        results[name] = "symlink:" + errno.errorcode.get(error.errno, str(error.errno))
print(json.dumps(results, sort_keys=True))
"""


PROCESS_PROBE = r"""
import errno, json, os, signal, time

children = []
fork_error = None
deadline = time.monotonic() + 0.7
while len(children) < 80 and time.monotonic() < deadline:
    try:
        pid = os.fork()
    except OSError as error:
        fork_error = errno.errorcode.get(error.errno, str(error.errno))
        break
    if pid == 0:
        time.sleep(2)
        os._exit(0)
    children.append(pid)
for pid in children:
    try:
        os.kill(pid, signal.SIGKILL)
    except ProcessLookupError:
        pass
for pid in children:
    try:
        os.waitpid(pid, 0)
    except ChildProcessError:
        pass
print(json.dumps({"children_created": len(children), "fork_error": fork_error}))
"""


MEMORY_PROBE = r"""
import json

blocks = []
error = None
try:
    for _ in range(256):
        blocks.append(bytearray(1024 * 1024))
except MemoryError:
    error = "MemoryError"
print(json.dumps({"allocated_mib": len(blocks), "error": error}))
"""


TMPFS_PROBE = r"""
import errno, json, os

stat = os.statvfs("/w")
result = {
    "bytes": stat.f_frsize * stat.f_blocks,
    "inodes": stat.f_files,
    "write_error": None,
    "bytes_written": 0,
    "inode_count": 0,
    "inode_error": None,
}
try:
    with open("/w/size-probe", "wb", buffering=0) as output:
        block = b"x" * (1024 * 1024)
        while result["bytes_written"] < 256 * 1024 * 1024:
            output.write(block)
            result["bytes_written"] += len(block)
except OSError as error:
    result["write_error"] = errno.errorcode.get(error.errno, str(error.errno))
try:
    os.unlink("/w/size-probe")
except OSError:
    pass
for index in range(8192):
    try:
        path = "/w/i%d" % index
        fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        os.close(fd)
        result["inode_count"] += 1
    except OSError as error:
        result["inode_error"] = errno.errorcode.get(error.errno, str(error.errno))
        break
print(json.dumps(result))
"""


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--base-url", default="http://127.0.0.1:5050")
    parser.add_argument("--output", choices=("json",), default="json")
    args = parser.parse_args()
    base_url = args.base_url

    report: dict[str, Any] = {"time": time.strftime("%Y-%m-%dT%H:%M:%S%z")}
    report["version"] = request_json(base_url, "/version", timeout=5)
    report["config"] = request_json(base_url, "/config", timeout=5)

    filesystem = python_probe(base_url, FILESYSTEM_PROBE)
    report["filesystem"] = {"result": compact_result(filesystem), "observed": parse_last_json(filesystem)}
    network = python_probe(base_url, NETWORK_PROBE)
    report["network"] = {"result": compact_result(network), "observed": parse_last_json(network)}
    symlink = python_probe(
        base_url,
        SYMLINK_PROBE,
        copy_out=["host-shadow", "proc-host-root"],
    )
    report["symlink_copy_out"] = compact_result(symlink)

    processes = python_probe(base_url, PROCESS_PROBE, process_limit=12, clock_ms=3000)
    report["process_limit"] = {"result": compact_result(processes), "observed": parse_last_json(processes)}

    memory = python_probe(base_url, MEMORY_PROBE, memory_mib=64, cpu_ms=3000, clock_ms=5000)
    report["memory_limit"] = compact_result(memory)
    memory_as = python_probe(
        base_url,
        MEMORY_PROBE,
        memory_mib=64,
        address_space_limit=True,
        cpu_ms=3000,
        clock_ms=5000,
    )
    report["address_space_limit"] = compact_result(memory_as)

    tmpfs = python_probe(
        base_url,
        TMPFS_PROBE,
        # Pages in the tmpfs count against this cgroup. Keep enough memory
        # headroom to observe the separate 128 MiB filesystem quota.
        memory_mib=192,
        cpu_ms=5000,
        clock_ms=8000,
        timeout=15,
    )
    report["tmpfs_limit"] = {"result": compact_result(tmpfs), "observed": parse_last_json(tmpfs)}

    cpu = sandbox_request(
        base_url,
        ["/usr/bin/python3", "-c", "while True: pass"],
        cpu_ms=300,
        clock_ms=2000,
    )
    report["cpu_limit"] = compact_result(cpu)

    wall = sandbox_request(
        base_url,
        ["/usr/bin/sleep", "5"],
        cpu_ms=300,
        clock_ms=500,
    )
    report["clock_limit"] = compact_result(wall)

    signalled = sandbox_request(
        base_url,
        ["/usr/bin/python3", "-c", "import os,signal; os.kill(os.getpid(), signal.SIGKILL)"],
        cpu_ms=1000,
        clock_ms=2000,
    )
    report["signal"] = compact_result(signalled)

    output = sandbox_request(
        base_url,
        ["/usr/bin/yes", "sandbox-output-probe"],
        cpu_ms=500,
        clock_ms=1500,
        memory_mib=128,
        stdout_max=64 * 1024,
    )
    report["output_flood"] = compact_result(output)

    concurrency_args = [
        "/usr/bin/python3",
        "-c",
        "x=0\nfor i in range(3000000): x=(x+i)%1000000007\nprint(x)",
    ]

    def load_probe(_: int) -> dict[str, Any]:
        return compact_result(
            sandbox_request(
                base_url,
                concurrency_args,
                cpu_ms=1500,
                clock_ms=4000,
                memory_mib=64,
                process_limit=4,
            )
        )

    with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
        report["two_job_load"] = list(pool.map(load_probe, range(4)))

    marker = f"hydrouc-sandbox-host-identity-{os.getpid()}"
    holder: dict[str, Any] = {}

    def identity_job() -> None:
        holder["result"] = sandbox_request(
            base_url,
            ["/usr/bin/python3", "-c", f"import time; time.sleep(3)  # {marker}"],
            cpu_ms=500,
            clock_ms=2000,
            memory_mib=64,
            process_limit=4,
        )

    identity_thread = threading.Thread(target=identity_job)
    identity_thread.start()
    time.sleep(0.25)
    host_observations = []
    for name in os.listdir("/proc"):
        if not name.isdigit():
            continue
        try:
            command = open(f"/proc/{name}/cmdline", "rb").read().replace(b"\0", b" ")
            if marker.encode() not in command:
                continue
            status = {}
            for line in open(f"/proc/{name}/status", encoding="utf-8"):
                key, _, value = line.partition(":")
                if key in ("Uid", "Gid", "CapEff", "NoNewPrivs", "Seccomp", "NSpid"):
                    status[key] = value.strip()
            host_observations.append({
                "pid": name,
                "uid_map": open(f"/proc/{name}/uid_map", encoding="utf-8").read().strip(),
                "status": status,
                "cgroup": open(f"/proc/{name}/cgroup", encoding="utf-8").read().strip(),
            })
        except OSError:
            continue
    identity_thread.join()
    report["host_identity"] = {
        "observed": host_observations,
        "result": compact_result(holder["result"]),
    }

    json.dump(report, sys.stdout, ensure_ascii=False, indent=2, sort_keys=True)
    sys.stdout.write("\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
