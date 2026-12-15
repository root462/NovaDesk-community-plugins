#!/usr/bin/env python3
"""Remote Google Colab G4 bootstrapper for Qwen4-35B-A3B (Infernix + SGLang fallback).

Designed to run inside a Colab G4 (RTX PRO 6000 Blackwell 96 GB, Ubuntu 24.04)
runtime via `colab ssh` or `colab exec`. Emits single-line flushed JSON events
prefixed with `BOOT_EVENT: ` so the NovaDesk plugin can display live status.
"""

from __future__ import annotations

import argparse
import contextlib
import datetime
import json
import os
import re
import shutil
import signal
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any, Iterator, Optional

try:
    import fcntl
except ImportError:  # Non-POSIX hosts (e.g., local Windows syntax check)
    fcntl = None  # type: ignore[assignment]


DEFAULT_MODEL_REPO = "yanauto/Qwen4-35B-A3B-Heretic-NVFP4-Dense8-Infernix"
DEFAULT_INFERNIX_FILE = "Qwen4-35B-A3B-Heretic-NVFP4-Dense8-Infernix.infernix"
DEFAULT_NGRAM_FILE = "Qwen4-35B-A3B-NVFP4-Infernix.ngram"
DEFAULT_FALLBACK_REPO = "dealignai/Qwen4-35B-A3B-UNCENSORED-NVFP4"
DEFAULT_DRIVE_CACHE_DIR = "/content/drive/MyDrive/novadesk-qwen4-cache"
DEFAULT_WORK_DIR = "/content/novadesk-qwen4"
INFERNIX_GIT_URL = "https://github.com/Wallawalla47/Infernix.git"
CUDA_KEYRING_URL = (
    "https://developer.download.nvidia.com/compute/cuda/repos/"
    "ubuntu2404/x86_64/cuda-keyring_1.1-1_all.deb"
)

KNOWN_FILE_SIZES: dict[str, int] = {
    "Qwen4-35B-A3B-Heretic-NVFP4-Dense8-Infernix.infernix": 24_018_005_248,
    "Qwen4-35B-A3B-NVFP4-Infernix.ngram": 20_480_462_848,
    "Qwen4-35B-A3B-IQ4_NL-Infernix.ngram": 11_703_123_968,
}

INFERNIX_PID_FILE = Path("/tmp/infernix-serve.pid")
INFERNIX_LOG_FILE = Path("/tmp/infernix-serve.log")
SGLANG_PID_FILE = Path("/tmp/sglang-serve.pid")
SGLANG_LOG_FILE = Path("/tmp/sglang-serve.log")
STATE_FILE = Path("/tmp/novadesk-qwen4-state.json")
BOOT_LOCK_FILE = Path("/tmp/novadesk-qwen4-boot.lock")
BG_SYNC_LOG_FILE = Path("/tmp/novadesk-drive-sync.log")

APT_BUILD_PACKAGES = [
    "build-essential",
    "cmake",
    "ninja-build",
    "pkg-config",
    "libavformat-dev",
    "libavcodec-dev",
    "libavutil-dev",
    "libswscale-dev",
    "libjpeg-turbo8-dev",
    "libcurl4-openssl-dev",
    "git",
    "ca-certificates",
]

APT_RUNTIME_PACKAGES = [
    "ca-certificates",
    "libavcodec60",
    "libavformat60",
    "libavutil58",
    "libswscale7",
    "libjpeg-turbo8",
    "libcurl4t64",
]

MIN_DRIVE_BG_SYNC_FREE_BYTES = 50 * (1024**3)
COPY_CHUNK_BYTES = 16 * 1024 * 1024


def utc_now() -> str:
    return datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds")


def emit_event(stage: str, detail: str = "", **extra: Any) -> None:
    payload: dict[str, Any] = {
        "stage": stage,
        "detail": detail,
        "ts": utc_now(),
    }
    for k, v in extra.items():
        if v is not None:
            payload[k] = v
    sys.stdout.write("BOOT_EVENT: " + json.dumps(payload, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def ensure_standard_path() -> None:
    """Colab SSH uses a minimal PATH; ensure standard system & CUDA paths are visible."""
    desired = [
        "/usr/local/cuda-13.4/bin",
        "/usr/local/cuda/bin",
        "/usr/local/sbin",
        "/usr/local/bin",
        "/usr/sbin",
        "/usr/bin",
        "/sbin",
        "/bin",
    ]
    current = os.environ.get("PATH", "").split(os.pathsep)
    merged: list[str] = []
    for p in desired + current:
        if p and p not in merged:
            merged.append(p)
    os.environ["PATH"] = os.pathsep.join(merged)


def sanitize_slug(value: str) -> str:
    return re.sub(r"[^A-Za-z0-9._-]+", "_", value.strip()).strip("_") or "model"


def is_root() -> bool:
    geteuid = getattr(os, "geteuid", None)
    return bool(geteuid is not None and geteuid() == 0)


def with_sudo(cmd: list[str]) -> list[str]:
    if is_root():
        return cmd
    sudo = shutil.which("sudo")
    return [sudo, *cmd] if sudo else cmd


def run_cmd(
    cmd: list[str],
    *,
    env: Optional[dict[str, str]] = None,
    cwd: Optional[str | Path] = None,
    timeout: Optional[float] = None,
    check: bool = True,
    capture: bool = True,
) -> subprocess.CompletedProcess[str]:
    kwargs: dict[str, Any] = {
        "env": env,
        "cwd": str(cwd) if cwd else None,
        "timeout": timeout,
        "text": True,
        "errors": "replace",
    }
    if capture:
        kwargs["stdout"] = subprocess.PIPE
        kwargs["stderr"] = subprocess.PIPE
    else:
        kwargs["stdout"] = sys.stderr
        kwargs["stderr"] = sys.stderr
    proc = subprocess.run(cmd, **kwargs)
    if check and proc.returncode != 0:
        out_tail = ((proc.stdout or "") + "\n" + (proc.stderr or "")).strip()[-2000:]
        raise RuntimeError(
            f"Command failed (exit {proc.returncode}): {' '.join(cmd)}\n{out_tail}"
        )
    return proc


def write_json_atomic(path: Path, data: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(f"{path.name}.tmp.{os.getpid()}")
    try:
        with open(tmp, "w", encoding="utf-8") as fp:
            json.dump(data, fp, indent=2, ensure_ascii=False)
            fp.flush()
            try:
                os.fsync(fp.fileno())
            except OSError:
                pass
        os.replace(tmp, path)
    finally:
        if tmp.exists():
            try:
                tmp.unlink()
            except OSError:
                pass


def read_json_safe(path: Path) -> dict[str, Any]:
    try:
        if path.is_file():
            data = json.loads(path.read_text(encoding="utf-8"))
            if isinstance(data, dict):
                return data
    except Exception:
        pass
    return {}


def update_state(**fields: Any) -> None:
    state = read_json_safe(STATE_FILE)
    state.update(fields)
    state["updated_at"] = utc_now()
    try:
        write_json_atomic(STATE_FILE, state)
    except Exception:
        pass


def check_health(host: str, port: int, timeout: float = 2.0) -> tuple[bool, int, str]:
    """Probe local HTTP /health bypassing any proxy env vars."""
    url = f"http://{host}:{port}/health"
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    req = urllib.request.Request(url, method="GET")
    try:
        with opener.open(req, timeout=timeout) as resp:
            body = resp.read().decode("utf-8", errors="replace").strip()
            return resp.status == 200, int(resp.status), body
    except urllib.error.HTTPError as e:
        try:
            body = e.read().decode("utf-8", errors="replace").strip()
        except Exception:
            body = str(e)
        return False, int(e.code), body
    except Exception as e:
        return False, 0, str(e)


def is_pid_alive(pid: int) -> bool:
    if pid <= 0:
        return False
    try:
        os.kill(pid, 0)
        return True
    except OSError:
        return False


def read_pid(pid_file: Path) -> Optional[int]:
    try:
        if pid_file.is_file():
            return int(pid_file.read_text(encoding="utf-8").strip())
    except Exception:
        pass
    return None


def terminate_stale_server(pid_file: Path) -> None:
    pid = read_pid(pid_file)
    if pid is None:
        return
    if not is_pid_alive(pid):
        try:
            pid_file.unlink(missing_ok=True)
        except OSError:
            pass
        return
    try:
        os.kill(pid, signal.SIGTERM)
    except OSError:
        pass
    deadline = time.monotonic() + 5.0
    while time.monotonic() < deadline and is_pid_alive(pid):
        time.sleep(0.25)
    if is_pid_alive(pid):
        sigkill = getattr(signal, "SIGKILL", signal.SIGTERM)
        try:
            os.kill(pid, sigkill)
        except OSError:
            pass
        time.sleep(0.5)
    try:
        pid_file.unlink(missing_ok=True)
    except OSError:
        pass


def tail_file(path: Path, max_lines: int = 60) -> str:
    try:
        if not path.is_file():
            return ""
        lines = path.read_text(encoding="utf-8", errors="replace").splitlines()
        return "\n".join(lines[-max_lines:])
    except Exception:
        return ""


def probe_gpu() -> dict[str, Any]:
    nvidia_smi = shutil.which("nvidia-smi")
    if not nvidia_smi:
        return {"present": False, "error": "nvidia-smi not found"}
    try:
        res = run_cmd(
            [
                nvidia_smi,
                "--query-gpu=name,memory.total,memory.free,driver_version,compute_cap",
                "--format=csv,noheader,nounits",
            ],
            timeout=10,
            check=True,
        )
        first = (res.stdout or "").strip().splitlines()
        if not first:
            return {"present": False, "error": "no GPU rows"}
        parts = [p.strip() for p in first[0].split(",")]
        return {
            "present": True,
            "name": parts[0] if len(parts) > 0 else "unknown",
            "vram_total_mib": int(float(parts[1])) if len(parts) > 1 else 0,
            "vram_free_mib": int(float(parts[2])) if len(parts) > 2 else 0,
            "driver": parts[3] if len(parts) > 3 else "unknown",
            "compute_cap": parts[4] if len(parts) > 4 else "unknown",
        }
    except Exception as e:
        return {"present": False, "error": str(e)}


def probe_ram_gib() -> dict[str, float]:
    meminfo = Path("/proc/meminfo")
    if meminfo.is_file():
        info: dict[str, int] = {}
        try:
            for line in meminfo.read_text(encoding="utf-8").splitlines():
                m = re.match(r"^(\w+):\s+(\d+)\s+kB", line)
                if m:
                    info[m.group(1)] = int(m.group(2))
            total = info.get("MemTotal", 0) / (1024 * 1024)
            avail = info.get("MemAvailable", info.get("MemFree", 0)) / (1024 * 1024)
            return {"total_gib": round(total, 2), "available_gib": round(avail, 2)}
        except Exception:
            pass
    return {"total_gib": 0.0, "available_gib": 0.0}


def disk_free_bytes(path: Path) -> int:
    probe = path
    while not probe.exists() and probe.parent != probe:
        probe = probe.parent
    try:
        return int(shutil.disk_usage(probe).free)
    except Exception:
        return 0


def parse_nvcc_version(nvcc_path: str) -> Optional[tuple[int, int, int]]:
    try:
        res = run_cmd([nvcc_path, "--version"], timeout=10, check=True)
        text = (res.stdout or "") + "\n" + (res.stderr or "")
        m = re.search(r"V(\d+)\.(\d+)\.(\d+)", text)
        if m:
            return (int(m.group(1)), int(m.group(2)), int(m.group(3)))
        m2 = re.search(r"release\s+(\d+)\.(\d+)", text)
        if m2:
            return (int(m2.group(1)), int(m2.group(2)), 0)
    except Exception:
        pass
    return None


def find_best_nvcc() -> tuple[Optional[str], Optional[tuple[int, int, int]], Optional[Path]]:
    """Find nvcc across PATH and /usr/local/cuda*, strongly preferring CUDA 13.4.x."""
    candidates: list[str] = []
    seen: set[str] = set()

    def add_candidate(p: Optional[str]) -> None:
        if not p:
            return
        try:
            rp = str(Path(p).resolve())
        except Exception:
            rp = p
        if rp not in seen and os.path.isfile(p) and os.access(p, os.X_OK):
            seen.add(rp)
            candidates.append(p)

    add_candidate("/usr/local/cuda-13.4/bin/nvcc")
    add_candidate(shutil.which("nvcc"))
    add_candidate("/usr/local/cuda/bin/nvcc")
    usr_local = Path("/usr/local")
    if usr_local.is_dir():
        for d in sorted(usr_local.glob("cuda-*"), reverse=True):
            add_candidate(str(d / "bin" / "nvcc"))

    found: list[tuple[str, tuple[int, int, int], Path]] = []
    for c in candidates:
        ver = parse_nvcc_version(c)
        if ver is not None:
            cuda_home = Path(c).resolve().parent.parent
            found.append((c, ver, cuda_home))

    if not found:
        return None, None, None

    # Prefer validated CUDA 13.4.x first, then any >= 13.4, then highest installed
    c134 = [item for item in found if item[1][:2] == (13, 4)]
    if c134:
        c134.sort(key=lambda x: x[1], reverse=True)
        return c134[0]

    ge134 = [item for item in found if item[1] >= (13, 4, 0)]
    if ge134:
        ge134.sort(key=lambda x: x[1])
        return ge134[0]

    found.sort(key=lambda x: x[1], reverse=True)
    return found[0]


def probe_tool_version(binary: str, flag: str = "--version") -> str:
    path = shutil.which(binary)
    if not path:
        return "missing"
    try:
        res = run_cmd([path, flag], timeout=10, check=False)
        first = ((res.stdout or "") + "\n" + (res.stderr or "")).strip().splitlines()
        return first[0] if first else "unknown"
    except Exception:
        return "unknown"


def probe_environment(work_dir: Path, drive_cache_dir: Path, no_drive_cache: bool) -> dict[str, Any]:
    gpu = probe_gpu()
    ram = probe_ram_gib()
    nvcc_path, nvcc_ver, cuda_home = find_best_nvcc()
    drive_ok, drive_reason = check_drive_usable(drive_cache_dir, no_drive_cache)
    env_info = {
        "gpu": gpu,
        "ram": ram,
        "work_disk_free_gib": round(disk_free_bytes(work_dir) / (1024**3), 2),
        "drive_mounted": drive_ok,
        "drive_reason": drive_reason,
        "drive_disk_free_gib": (
            round(disk_free_bytes(Path("/content/drive/MyDrive")) / (1024**3), 2)
            if drive_ok
            else 0.0
        ),
        "nvcc_path": nvcc_path,
        "nvcc_version": ".".join(map(str, nvcc_ver)) if nvcc_ver else None,
        "cuda_home": str(cuda_home) if cuda_home else None,
        "gxx": probe_tool_version("g++"),
        "cmake": probe_tool_version("cmake"),
        "ninja": probe_tool_version("ninja"),
    }
    return env_info


def check_drive_usable(drive_cache_dir: Path, no_drive_cache: bool) -> tuple[bool, str]:
    """Verify Google Drive is actually mounted and writable (works around colab drivemount PR #343)."""
    if no_drive_cache:
        return False, "disabled via --no-drive-cache"
    mydrive = Path("/content/drive/MyDrive")
    if not mydrive.is_dir():
        return False, "/content/drive/MyDrive not mounted"
    try:
        drive_cache_dir.mkdir(parents=True, exist_ok=True)
        probe = drive_cache_dir / f".probe_{os.getpid()}"
        probe.write_text("ok", encoding="utf-8")
        probe.unlink()
        return True, "mounted and writable"
    except Exception as e:
        return False, f"not writable: {e}"


def apt_install(packages: list[str], *, env: Optional[dict[str, str]] = None) -> None:
    apt_env = dict(os.environ if env is None else env)
    apt_env["DEBIAN_FRONTEND"] = "noninteractive"
    run_cmd(with_sudo(["apt-get", "update", "-qq"]), env=apt_env, timeout=180, check=True)
    run_cmd(
        with_sudo(["apt-get", "install", "-y", "--no-install-recommends", *packages]),
        env=apt_env,
        timeout=900,
        check=True,
    )


def ensure_cuda_13_4() -> tuple[str, tuple[int, int, int], Path]:
    """Ensure CUDA >= 13.4 toolkit is available (Infernix hard-requires >= 13.4 for sm_120a)."""
    nvcc_path, nvcc_ver, cuda_home = find_best_nvcc()
    if nvcc_path and nvcc_ver and cuda_home and nvcc_ver >= (13, 4, 0):
        ver_str = ".".join(map(str, nvcc_ver))
        emit_event(
            "cuda_check",
            f"Found compatible CUDA {ver_str} at {nvcc_path}",
            cuda_version=ver_str,
            nvcc_path=nvcc_path,
        )
        return nvcc_path, nvcc_ver, cuda_home

    current_str = ".".join(map(str, nvcc_ver)) if nvcc_ver else "none"
    emit_event(
        "cuda_install",
        f"CUDA {current_str} < 13.4 (Infernix requires >= 13.4); installing cuda-toolkit-13-4...",
        current_cuda=current_str,
    )

    apt_env = dict(os.environ)
    apt_env["DEBIAN_FRONTEND"] = "noninteractive"
    run_cmd(with_sudo(["apt-get", "update", "-qq"]), env=apt_env, timeout=180, check=False)

    policy = run_cmd(
        ["apt-cache", "policy", "cuda-toolkit-13-4"], env=apt_env, timeout=30, check=False
    )
    has_candidate = bool(
        re.search(r"Candidate:\s+(?!\(none\))\S+", policy.stdout or "")
    )
    if not has_candidate:
        keyring_deb = Path("/tmp/cuda-keyring_1.1-1_all.deb")
        urllib.request.urlretrieve(CUDA_KEYRING_URL, str(keyring_deb))
        run_cmd(with_sudo(["dpkg", "-i", str(keyring_deb)]), env=apt_env, timeout=60, check=True)
        keyring_deb.unlink(missing_ok=True)
        run_cmd(with_sudo(["apt-get", "update", "-qq"]), env=apt_env, timeout=180, check=True)

    run_cmd(
        with_sudo(["apt-get", "install", "-y", "--no-install-recommends", "cuda-toolkit-13-4"]),
        env=apt_env,
        timeout=1800,
        check=True,
    )
    ensure_standard_path()
    nvcc_path, nvcc_ver, cuda_home = find_best_nvcc()
    if not nvcc_path or not nvcc_ver or not cuda_home or nvcc_ver < (13, 4, 0):
        raise RuntimeError(
            f"Failed to verify CUDA >= 13.4 after installation (detected: {nvcc_ver} at {nvcc_path})"
        )
    ver_str = ".".join(map(str, nvcc_ver))
    emit_event(
        "cuda_ready",
        f"Installed CUDA {ver_str} at {nvcc_path}",
        cuda_version=ver_str,
        nvcc_path=nvcc_path,
    )
    return nvcc_path, nvcc_ver, cuda_home


def make_runtime_env(work_dir: Path, cuda_home: Optional[Path] = None) -> dict[str, str]:
    env = dict(os.environ)
    lib_dirs: list[str] = [str(work_dir / "lib")]
    if cuda_home:
        for rel in ("lib64", "targets/x86_64-linux/lib"):
            cand = cuda_home / rel
            if cand.is_dir():
                lib_dirs.append(str(cand))
    for std in ("/usr/local/cuda-13.4/lib64", "/usr/local/cuda/lib64"):
        if os.path.isdir(std) and std not in lib_dirs:
            lib_dirs.append(std)
    existing = env.get("LD_LIBRARY_PATH", "")
    if existing:
        lib_dirs.extend(p for p in existing.split(os.pathsep) if p and p not in lib_dirs)
    env["LD_LIBRARY_PATH"] = os.pathsep.join(lib_dirs)
    return env


def collect_cuda_runtime_libs(binaries: list[Path], env: dict[str, str]) -> list[tuple[str, Path]]:
    """Inspect `ldd` on built binaries and collect CUDA toolkit shared libs (e.g. libcudart.so.13*)."""
    libs: dict[str, Path] = {}
    for binary in binaries:
        if not binary.is_file():
            continue
        res = run_cmd(["ldd", str(binary)], env=env, timeout=30, check=False)
        for line in (res.stdout or "").splitlines():
            m = re.match(r"^\s*(\S+)\s*=>\s*(\S+)\s*\(", line)
            if not m:
                continue
            soname, resolved = m.group(1), m.group(2)
            rpath = Path(resolved)
            if not rpath.is_file():
                continue
            is_cuda_lib = (
                "/cuda" in str(rpath)
                or soname.startswith("libcudart.so")
                or soname.startswith("libcublas")
                or soname.startswith("libnvrtc")
            )
            if is_cuda_lib:
                libs[soname] = rpath.resolve()
    # Fallback scan for libcudart.so.13* if ldd missed anything
    if not any(name.startswith("libcudart.so") for name in libs):
        for base in (
            Path("/usr/local/cuda-13.4/lib64"),
            Path("/usr/local/cuda-13.4/targets/x86_64-linux/lib"),
            Path("/usr/local/cuda/lib64"),
        ):
            if base.is_dir():
                for candidate in sorted(base.glob("libcudart.so.13*")):
                    if candidate.is_file():
                        libs["libcudart.so.13"] = candidate.resolve()
                        break
    return list(libs.items())


def ensure_runtime_shared_libs(binary: Path, env: dict[str, str]) -> None:
    """Check `ldd` for missing non-CUDA system libs (FFmpeg/libjpeg/libcurl) and install only if missing."""
    res = run_cmd(["ldd", str(binary)], env=env, timeout=30, check=False)
    missing = [line.strip() for line in (res.stdout or "").splitlines() if "not found" in line]
    if not missing:
        return
    emit_event(
        "runtime_libs",
        f"Installing missing shared runtime libraries ({len(missing)} unresolved)",
        missing=missing[:10],
    )
    try:
        apt_install(APT_RUNTIME_PACKAGES)
    except Exception:
        # Fallback if libcurl4t64 name differs on a derivative Ubuntu image
        fallback_pkgs = [
            "libcurl4" if p == "libcurl4t64" else p for p in APT_RUNTIME_PACKAGES
        ]
        apt_install(fallback_pkgs)


def atomic_copy_file(
    src: Path,
    dst: Path,
    *,
    label: str = "",
    stage: str = "file_copy",
    executable: bool = False,
) -> None:
    dst.parent.mkdir(parents=True, exist_ok=True)
    total = src.stat().st_size
    tmp = dst.with_name(f"{dst.name}.tmp.{os.getpid()}")
    copied = 0
    last_emit = time.monotonic()
    last_pct = -1
    try:
        with open(src, "rb") as fin, open(tmp, "wb") as fout:
            while True:
                buf = fin.read(COPY_CHUNK_BYTES)
                if not buf:
                    break
                fout.write(buf)
                copied += len(buf)
                if total >= 256 * 1024 * 1024:
                    pct = int((copied * 100) / max(1, total))
                    now = time.monotonic()
                    if pct >= last_pct + 20 or (now - last_emit) >= 15.0:
                        emit_event(
                            stage,
                            f"{label or dst.name}: {pct}% ({copied / (1024**3):.2f}/{total / (1024**3):.2f} GiB)",
                            file=dst.name,
                            percent=pct,
                            copied_bytes=copied,
                            total_bytes=total,
                        )
                        last_pct = pct
                        last_emit = now
            fout.flush()
            try:
                os.fsync(fout.fileno())
            except OSError:
                pass
        if executable:
            try:
                os.chmod(tmp, 0o755)
            except OSError:
                pass
        os.replace(tmp, dst)
        if executable:
            try:
                os.chmod(dst, 0o755)
            except OSError:
                pass
    finally:
        if tmp.exists():
            try:
                tmp.unlink()
            except OSError:
                pass


def apply_issue_100_guard(repo_dir: Path) -> bool:
    """Defensive guard for Infernix Issue #100 (GCC 13.3: auto given() used before deduction).

    Fixed upstream in commit 042f92c33, but kept here defensively in case an older
    revision is ever checked out.
    """
    patched_any = False
    targets = [
        repo_dir / "src" / "models" / "qwen3_5" / "frontend" / "tool_call_parser.cpp",
        repo_dir / "src" / "models" / "qwen3_5" / "frontend" / "tool_call_rules.cpp",
    ]
    given_def_re = re.compile(r"^\s*(?:\[\[nodiscard\]\]\s*)?auto\s+given\s*\(\s*\)\s*const\s*\{")
    takes_use_re = re.compile(r"\bgiven\s*\(\s*\)")

    for path in targets:
        if not path.is_file():
            continue
        lines = path.read_text(encoding="utf-8", errors="replace").splitlines(keepends=True)
        modified = False
        idx = 0
        while idx < len(lines):
            if given_def_re.search(lines[idx]):
                # Find the end of the given() definition block (balanced braces)
                start_def = idx
                if (
                    start_def > 0
                    and "[[nodiscard]]" in lines[start_def - 1]
                    and "(" not in lines[start_def - 1]
                    and "{" not in lines[start_def - 1]
                ):
                    start_def -= 1
                depth = 0
                end_def = idx
                for j in range(idx, min(len(lines), idx + 40)):
                    depth += lines[j].count("{") - lines[j].count("}")
                    end_def = j
                    if depth <= 0 and "{" in lines[idx]:
                        break
                # Look upward within the same class/struct (bounded by class/struct header or 80 lines)
                first_use: Optional[int] = None
                scan_floor = max(0, start_def - 80)
                for k in range(start_def - 1, scan_floor - 1, -1):
                    stripped = lines[k].strip()
                    if re.match(r"^(class|struct)\s+\w+", stripped):
                        break
                    if takes_use_re.search(lines[k]) and not given_def_re.search(lines[k]):
                        first_use = k
                if first_use is not None:
                    # Find start of the member function containing first_use
                    insert_at = first_use
                    for k in range(first_use, max(scan_floor, first_use - 20) - 1, -1):
                        if re.search(r"\b(bool|void|auto|int|std::)\b.*\(", lines[k]):
                            insert_at = k
                            if k > 0 and "[[nodiscard]]" in lines[k - 1] and "(" not in lines[k - 1]:
                                insert_at = k - 1
                            break
                    def_block = lines[start_def : end_def + 1]
                    del lines[start_def : end_def + 1]
                    lines[insert_at:insert_at] = def_block
                    modified = True
                    patched_any = True
                    idx = end_def + 1
                    continue
            idx += 1
        if modified:
            path.write_text("".join(lines), encoding="utf-8")
            emit_event(
                "infernix_patch",
                f"Applied defensive Issue #100 given() reorder guard to {path.name}",
                file=str(path),
            )
    return patched_any


def verify_infernix_help(binary: Path, env: dict[str, str]) -> tuple[bool, str]:
    if not binary.is_file():
        return False, "binary missing"
    try:
        os.chmod(binary, 0o755)
    except OSError:
        pass
    try:
        res = run_cmd([str(binary), "--help"], env=env, timeout=30, check=False)
        text = (res.stdout or "") + "\n" + (res.stderr or "")
        if res.returncode == 0 and "--port" in text:
            return True, text
        return False, f"exit {res.returncode}: {text[-600:]}"
    except Exception as e:
        return False, str(e)


def try_restore_infernix_from_drive(
    drive_cache_dir: Path, work_dir: Path
) -> tuple[Optional[Path], Optional[str], Optional[dict[str, str]]]:
    """Restore cached Infernix binary + bundled CUDA 13.4 runtime libs from Drive."""
    drive_bin_dir = drive_cache_dir / "bin"
    cached_serve = drive_bin_dir / "infernix-serve"
    if not cached_serve.is_file():
        return None, None, None

    meta = read_json_safe(drive_bin_dir / "build_meta.json")
    expected_size = meta.get("infernix_serve_size")
    if expected_size and cached_serve.stat().st_size != int(expected_size):
        emit_event(
            "drive_bin_invalid",
            "Cached infernix-serve size mismatch; will rebuild",
        )
        return None, None, None

    emit_event(
        "drive_bin_restore",
        f"Restoring cached infernix-serve ({meta.get('git_rev', 'unknown')}, CUDA {meta.get('cuda_version', '?')}) from Google Drive",
        git_rev=meta.get("git_rev"),
        cuda_version=meta.get("cuda_version"),
    )

    local_bin_dir = work_dir / "bin"
    local_lib_dir = work_dir / "lib"
    local_bin_dir.mkdir(parents=True, exist_ok=True)
    local_lib_dir.mkdir(parents=True, exist_ok=True)

    local_serve = local_bin_dir / "infernix-serve"
    atomic_copy_file(cached_serve, local_serve, label="infernix-serve", stage="drive_bin_restore", executable=True)

    cached_cli = drive_bin_dir / "infernix"
    if cached_cli.is_file():
        atomic_copy_file(cached_cli, local_bin_dir / "infernix", label="infernix", stage="drive_bin_restore", executable=True)

    # Restore bundled CUDA 13.4 shared libs (libcudart.so.13*, etc.)
    drive_lib_dir = drive_bin_dir / "lib"
    if drive_lib_dir.is_dir():
        for lib_file in sorted(drive_lib_dir.iterdir()):
            if lib_file.is_file():
                atomic_copy_file(lib_file, local_lib_dir / lib_file.name, label=lib_file.name, stage="drive_bin_restore")
        # Recreate SONAME symlinks recorded in build_meta.json
        for entry in meta.get("libs", []):
            soname = entry.get("soname")
            filename = entry.get("filename")
            if soname and filename and soname != filename:
                target = local_lib_dir / filename
                link = local_lib_dir / soname
                if target.is_file():
                    try:
                        if link.is_symlink() or link.exists():
                            link.unlink()
                        link.symlink_to(filename)
                    except OSError:
                        shutil.copy2(target, link)

    env = make_runtime_env(work_dir)
    ensure_runtime_shared_libs(local_serve, env)
    ok, help_or_err = verify_infernix_help(local_serve, env)
    if not ok:
        emit_event(
            "drive_bin_failed",
            f"Cached infernix-serve failed health check ({help_or_err[:200]}); will rebuild",
        )
        return None, None, None

    emit_event("drive_bin_ready", "Restored cached infernix-serve cleanly (zero compile)")
    return local_serve, help_or_err, env


def build_infernix(
    work_dir: Path,
    drive_cache_dir: Path,
    drive_usable: bool,
) -> tuple[Path, str, dict[str, str]]:
    """Build Infernix `infernix-serve` and `infernix` from main on Ubuntu 24.04 + CUDA >= 13.4."""
    nvcc_path, nvcc_ver, cuda_home = ensure_cuda_13_4()
    cuda_ver_str = ".".join(map(str, nvcc_ver))

    emit_event("infernix_deps", "Installing Ubuntu 24.04 Infernix build dependencies")
    apt_install(APT_BUILD_PACKAGES)

    # Verify cmake >= 3.28
    cmake_ver_out = probe_tool_version("cmake")
    m = re.search(r"(\d+)\.(\d+)", cmake_ver_out)
    if not m or (int(m.group(1)), int(m.group(2))) < (3, 28):
        emit_event("infernix_deps", f"Upgrading CMake ({cmake_ver_out} < 3.28) via pip")
        run_cmd([sys.executable, "-m", "pip", "install", "-q", "-U", "cmake>=3.28"], timeout=300)

    repo_dir = work_dir / "src" / "Infernix"
    repo_dir.parent.mkdir(parents=True, exist_ok=True)
    emit_event("infernix_clone", f"Fetching Infernix main branch into {repo_dir}")
    if (repo_dir / ".git").is_dir():
        run_cmd(["git", "fetch", "--depth", "1", "origin", "main"], cwd=repo_dir, timeout=300)
        run_cmd(["git", "reset", "--hard", "origin/main"], cwd=repo_dir, timeout=60)
    else:
        if repo_dir.exists():
            shutil.rmtree(repo_dir, ignore_errors=True)
        run_cmd(
            ["git", "clone", "--depth", "1", "--branch", "main", INFERNIX_GIT_URL, str(repo_dir)],
            timeout=600,
        )

    git_rev = run_cmd(["git", "rev-parse", "--short", "HEAD"], cwd=repo_dir, timeout=30).stdout.strip()
    apply_issue_100_guard(repo_dir)

    build_env = make_runtime_env(work_dir, cuda_home)
    build_env["CUDA_HOME"] = str(cuda_home)
    build_env["CUDACXX"] = nvcc_path
    build_env["PATH"] = f"{cuda_home / 'bin'}{os.pathsep}{build_env.get('PATH', '')}"

    # Remove stale cache if switching CUDA compilers
    cache_file = repo_dir / "build" / "CMakeCache.txt"
    if cache_file.is_file():
        try:
            cache_text = cache_file.read_text(encoding="utf-8", errors="replace")
            if nvcc_path not in cache_text:
                shutil.rmtree(repo_dir / "build", ignore_errors=True)
        except Exception:
            pass

    emit_event(
        "infernix_configure",
        f"Configuring Infernix {git_rev} (CUDA {cuda_ver_str}, sm_120a, preset=release)",
        git_rev=git_rev,
        cuda_version=cuda_ver_str,
    )
    run_cmd(
        [
            "cmake",
            "--preset",
            "release",
            f"-DCMAKE_CUDA_COMPILER={nvcc_path}",
            "-DCMAKE_CUDA_ARCHITECTURES=120a",
        ],
        cwd=repo_dir,
        env=build_env,
        timeout=300,
    )

    jobs = max(1, os.cpu_count() or 4)
    emit_event(
        "infernix_build",
        f"Compiling infernix-serve & infernix with {jobs} parallel jobs (this takes several minutes on first build)...",
        jobs=jobs,
        git_rev=git_rev,
    )
    build_t0 = time.monotonic()
    run_cmd(
        [
            "cmake",
            "--build",
            "build",
            "-j",
            str(jobs),
            "--target",
            "infernix-serve",
            "infernix",
        ],
        cwd=repo_dir,
        env=build_env,
        timeout=3600,
    )
    build_elapsed = round(time.monotonic() - build_t0, 1)

    built_serve = repo_dir / "build" / "apps" / "infernix-serve"
    built_cli = repo_dir / "build" / "apps" / "infernix"
    if not built_serve.is_file():
        raise RuntimeError(f"Expected built binary missing: {built_serve}")

    local_bin_dir = work_dir / "bin"
    local_lib_dir = work_dir / "lib"
    local_bin_dir.mkdir(parents=True, exist_ok=True)
    local_lib_dir.mkdir(parents=True, exist_ok=True)

    local_serve = local_bin_dir / "infernix-serve"
    local_cli = local_bin_dir / "infernix"
    atomic_copy_file(built_serve, local_serve, label="infernix-serve", stage="infernix_stage", executable=True)
    if built_cli.is_file():
        atomic_copy_file(built_cli, local_cli, label="infernix", stage="infernix_stage", executable=True)

    cuda_libs = collect_cuda_runtime_libs([built_serve, built_cli], build_env)
    lib_records: list[dict[str, str]] = []
    copied_real: set[str] = set()
    for soname, real_path in cuda_libs:
        if real_path.name not in copied_real:
            atomic_copy_file(real_path, local_lib_dir / real_path.name, label=real_path.name, stage="infernix_stage")
            copied_real.add(real_path.name)
        if soname != real_path.name:
            link = local_lib_dir / soname
            try:
                if link.is_symlink() or link.exists():
                    link.unlink()
                link.symlink_to(real_path.name)
            except OSError:
                shutil.copy2(real_path, link)
        lib_records.append({"soname": soname, "filename": real_path.name})

    runtime_env = make_runtime_env(work_dir, cuda_home)
    ok, help_or_err = verify_infernix_help(local_serve, runtime_env)
    if not ok:
        raise RuntimeError(f"Freshly built infernix-serve failed --help check: {help_or_err}")

    emit_event(
        "infernix_built",
        f"Built infernix-serve ({git_rev}) cleanly in {build_elapsed}s",
        git_rev=git_rev,
        elapsed_sec=build_elapsed,
        cuda_version=cuda_ver_str,
    )

    if drive_usable:
        try:
            cache_infernix_bin_to_drive(
                drive_cache_dir, local_serve, local_cli, local_lib_dir, lib_records, git_rev, cuda_ver_str
            )
        except Exception as e:
            emit_event("drive_bin_cache_warn", f"Could not cache Infernix binaries to Drive: {e}")

    return local_serve, help_or_err, runtime_env


def cache_infernix_bin_to_drive(
    drive_cache_dir: Path,
    local_serve: Path,
    local_cli: Path,
    local_lib_dir: Path,
    lib_records: list[dict[str, str]],
    git_rev: str,
    cuda_ver_str: str,
) -> None:
    drive_bin_dir = drive_cache_dir / "bin"
    drive_lib_dir = drive_bin_dir / "lib"
    drive_lib_dir.mkdir(parents=True, exist_ok=True)

    emit_event("drive_bin_cache", f"Caching Infernix binaries + CUDA {cuda_ver_str} runtime libs to Google Drive")
    atomic_copy_file(local_serve, drive_bin_dir / "infernix-serve", label="infernix-serve", stage="drive_bin_cache")
    if local_cli.is_file():
        atomic_copy_file(local_cli, drive_bin_dir / "infernix", label="infernix", stage="drive_bin_cache")

    seen_files: set[str] = set()
    for rec in lib_records:
        fname = rec["filename"]
        if fname in seen_files:
            continue
        seen_files.add(fname)
        src = local_lib_dir / fname
        if src.is_file():
            atomic_copy_file(src, drive_lib_dir / fname, label=fname, stage="drive_bin_cache")

    meta = {
        "git_rev": git_rev,
        "cuda_version": cuda_ver_str,
        "arch": "sm_120a",
        "built_at": utc_now(),
        "infernix_serve_size": local_serve.stat().st_size,
        "infernix_size": local_cli.stat().st_size if local_cli.is_file() else 0,
        "libs": lib_records,
    }
    write_json_atomic(drive_bin_dir / "build_meta.json", meta)


def fetch_hf_file_sizes(repo_id: str) -> dict[str, int]:
    """Query HuggingFace model API for exact expected byte sizes (best-effort)."""
    sizes: dict[str, int] = {}
    url = f"https://huggingface.co/api/models/{repo_id}?blobs=true"
    req = urllib.request.Request(url, headers={"User-Agent": "novadesk-colab-qwen4/0.1"})
    try:
        with urllib.request.urlopen(req, timeout=15) as r:
            data = json.loads(r.read().decode("utf-8", errors="replace"))
        for sib in data.get("siblings", []):
            name = sib.get("rfilename")
            sz = sib.get("size") or (sib.get("lfs") or {}).get("size")
            if name and isinstance(sz, int) and sz > 0:
                sizes[name] = sz
    except Exception:
        pass
    return sizes


def expected_file_size(filename: str, hf_sizes: dict[str, int], manifest: dict[str, Any]) -> Optional[int]:
    if filename in hf_sizes:
        return hf_sizes[filename]
    if filename in KNOWN_FILE_SIZES:
        return KNOWN_FILE_SIZES[filename]
    m_files = manifest.get("files") if isinstance(manifest.get("files"), dict) else {}
    if filename in m_files and isinstance(m_files[filename], int) and m_files[filename] > 0:
        return int(m_files[filename])
    return None


def file_matches_expected(path: Path, expected_bytes: Optional[int], min_bytes: int = 100 * 1024 * 1024) -> bool:
    if not path.is_file():
        return False
    actual = path.stat().st_size
    if expected_bytes is not None:
        return actual == expected_bytes
    return actual >= min_bytes


def set_hf_fast_transfer(enabled: bool) -> None:
    """Toggle fast HF transfers on both env vars and already-imported huggingface_hub constants.

    huggingface_hub 0.x caches HF_HUB_ENABLE_HF_TRANSFER at import time in
    `huggingface_hub.constants` (and imports it into `file_download`); 1.x uses
    `HF_XET_HIGH_PERFORMANCE` similarly. Updating both env and module attributes
    ensures toggling works reliably across versions and fallback retries.
    """
    val = "1" if enabled else "0"
    os.environ["HF_HUB_ENABLE_HF_TRANSFER"] = val
    os.environ["HF_XET_HIGH_PERFORMANCE"] = val
    try:
        import huggingface_hub.constants as hf_constants

        if hasattr(hf_constants, "HF_HUB_ENABLE_HF_TRANSFER"):
            setattr(hf_constants, "HF_HUB_ENABLE_HF_TRANSFER", enabled)
        if hasattr(hf_constants, "HF_XET_HIGH_PERFORMANCE"):
            setattr(hf_constants, "HF_XET_HIGH_PERFORMANCE", enabled)
    except Exception:
        pass
    try:
        import huggingface_hub.file_download as hf_file_download

        if hasattr(hf_file_download, "HF_HUB_ENABLE_HF_TRANSFER"):
            setattr(hf_file_download, "HF_HUB_ENABLE_HF_TRANSFER", enabled)
        if hasattr(hf_file_download, "HF_XET_HIGH_PERFORMANCE"):
            setattr(hf_file_download, "HF_XET_HIGH_PERFORMANCE", enabled)
    except Exception:
        pass


def ensure_hf_hub() -> bool:
    """Ensure huggingface_hub (+ optional hf_transfer) is installed; returns whether hf_transfer is usable."""
    os.environ.setdefault("HF_HUB_ENABLE_HF_TRANSFER", "1")
    os.environ.setdefault("HF_XET_HIGH_PERFORMANCE", "1")
    try:
        import huggingface_hub  # noqa: F401
    except ImportError:
        emit_event("hf_setup", "Installing huggingface_hub and hf_transfer")
        run_cmd(
            [sys.executable, "-m", "pip", "install", "-q", "-U", "huggingface_hub"],
            timeout=300,
            check=True,
        )
    try:
        import hf_transfer  # noqa: F401
        return True
    except ImportError:
        res = run_cmd(
            [sys.executable, "-m", "pip", "install", "-q", "-U", "hf_transfer"],
            timeout=180,
            check=False,
        )
        if res.returncode == 0:
            try:
                import hf_transfer  # noqa: F401
                return True
            except ImportError:
                return False
        return False


def download_hf_file(
    repo_id: str,
    filename: str,
    local_dir: Path,
    expected_bytes: Optional[int],
    has_hf_transfer: bool,
) -> Path:
    """Download a single file from HuggingFace Hub into local_dir with hf_transfer fallback."""
    local_dir.mkdir(parents=True, exist_ok=True)
    target = local_dir / filename
    if file_matches_expected(target, expected_bytes):
        return target

    from huggingface_hub import hf_hub_download

    attempts = [True, False] if has_hf_transfer else [False]
    last_err: Optional[Exception] = None
    for use_transfer in attempts:
        set_hf_fast_transfer(use_transfer)
        emit_event(
            "weight_download",
            f"Downloading {filename} from {repo_id} (hf_transfer={'on' if use_transfer else 'off'})",
            repo=repo_id,
            file=filename,
            expected_bytes=expected_bytes,
            hf_transfer=use_transfer,
        )
        t0 = time.monotonic()
        try:
            downloaded = Path(
                hf_hub_download(
                    repo_id=repo_id,
                    filename=filename,
                    local_dir=str(local_dir),
                )
            )
            # Ensure concrete target path exists and verify size
            if not target.is_file() and downloaded.is_file():
                shutil.copy2(downloaded, target)
            if not file_matches_expected(target, expected_bytes):
                actual = target.stat().st_size if target.is_file() else 0
                raise RuntimeError(
                    f"Downloaded size mismatch for {filename}: actual={actual}, expected={expected_bytes}"
                )
            elapsed = round(time.monotonic() - t0, 1)
            size_gib = round(target.stat().st_size / (1024**3), 2)
            emit_event(
                "weight_downloaded",
                f"Downloaded {filename} ({size_gib} GiB) in {elapsed}s",
                file=filename,
                size_bytes=target.stat().st_size,
                elapsed_sec=elapsed,
            )
            return target
        except Exception as e:
            last_err = e
            if use_transfer:
                emit_event(
                    "weight_download_retry",
                    f"hf_transfer download failed for {filename} ({e}); retrying standard downloader",
                    file=filename,
                )
    raise RuntimeError(f"Failed to download {filename} from {repo_id}: {last_err}")


def sync_weights_to_drive(
    local_model_dir: Path,
    drive_model_dir: Path,
    repo_id: str,
    filenames: list[str],
    drive_cache_dir: Path,
    *,
    min_free_bytes: Optional[int] = None,
) -> bool:
    """Atomically sync verified local weight files into Google Drive cache under a lockfile."""
    drive_cache_dir.mkdir(parents=True, exist_ok=True)
    lock_path = drive_cache_dir / ".sync.lock"
    lock_fp = open(lock_path, "w", encoding="utf-8")
    try:
        if fcntl is not None:
            try:
                fcntl.flock(lock_fp.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                emit_event("drive_sync_skip", "Another Drive sync is already in progress")
                return False

        needed = 0
        to_copy: list[tuple[Path, Path, int]] = []
        for fname in filenames:
            src = local_model_dir / fname
            dst = drive_model_dir / fname
            if not src.is_file():
                raise FileNotFoundError(f"Local weight missing for Drive sync: {src}")
            sz = src.stat().st_size
            if dst.is_file() and dst.stat().st_size == sz:
                continue
            needed += sz
            to_copy.append((src, dst, sz))

        if not to_copy:
            manifest = {
                "repo_id": repo_id,
                "synced_at": utc_now(),
                "files": {fname: (local_model_dir / fname).stat().st_size for fname in filenames},
            }
            write_json_atomic(drive_model_dir / "manifest.json", manifest)
            emit_event("drive_sync_ready", "Google Drive weight cache is already up to date")
            return True

        free = disk_free_bytes(Path("/content/drive/MyDrive"))
        threshold = max(needed + 2 * (1024**3), min_free_bytes or 0)
        if free < threshold:
            emit_event(
                "drive_sync_skip",
                f"Insufficient Google Drive space ({free / (1024**3):.1f} GiB free < {threshold / (1024**3):.1f} GiB required)",
                free_bytes=free,
                required_bytes=threshold,
            )
            return False

        drive_model_dir.mkdir(parents=True, exist_ok=True)
        for src, dst, sz in to_copy:
            emit_event(
                "drive_sync",
                f"Caching {src.name} ({sz / (1024**3):.2f} GiB) to Google Drive...",
                file=src.name,
                size_bytes=sz,
            )
            atomic_copy_file(src, dst, label=f"Drive<-{src.name}", stage="drive_sync")

        manifest = {
            "repo_id": repo_id,
            "synced_at": utc_now(),
            "files": {fname: (local_model_dir / fname).stat().st_size for fname in filenames},
        }
        write_json_atomic(drive_model_dir / "manifest.json", manifest)
        emit_event(
            "drive_sync_done",
            f"Synced {len(to_copy)} weight file(s) to Google Drive cache",
            drive_model_dir=str(drive_model_dir),
        )
        return True
    finally:
        if fcntl is not None:
            try:
                fcntl.flock(lock_fp.fileno(), fcntl.LOCK_UN)
            except OSError:
                pass
        lock_fp.close()


def spawn_background_drive_sync(args: argparse.Namespace) -> None:
    """Spawn a detached low-priority Drive sync process after serve is already ready."""
    cmd = [
        sys.executable,
        str(Path(__file__).resolve()),
        "--mode",
        "bg-sync",
        "--model-repo",
        args.model_repo,
        "--infernix-file",
        args.infernix_file,
        "--ngram-file",
        args.ngram_file,
        "--drive-cache-dir",
        args.drive_cache_dir,
        "--work-dir",
        args.work_dir,
    ]
    nice = shutil.which("nice")
    if nice:
        cmd = [nice, "-n", "10", *cmd]
    with open(BG_SYNC_LOG_FILE, "ab") as log_fp:
        subprocess.Popen(
            cmd,
            stdin=subprocess.DEVNULL,
            stdout=log_fp,
            stderr=subprocess.STDOUT,
            start_new_session=True,
            close_fds=True,
        )


def prepare_infernix_weights(
    args: argparse.Namespace,
    work_dir: Path,
    drive_cache_dir: Path,
    drive_usable: bool,
) -> tuple[Path, Path, bool]:
    """Ensure .infernix and .ngram weights exist on local NVMe; returns (infernix_path, ngram_path, needs_drive_sync)."""
    slug = sanitize_slug(args.model_repo)
    local_model_dir = work_dir / "models" / slug
    drive_model_dir = drive_cache_dir / "models" / slug
    local_model_dir.mkdir(parents=True, exist_ok=True)

    drive_manifest = read_json_safe(drive_model_dir / "manifest.json") if drive_usable else {}
    hf_sizes = fetch_hf_file_sizes(args.model_repo)
    filenames = [args.infernix_file, args.ngram_file]

    has_hf_transfer: Optional[bool] = None
    needs_drive_sync = False

    for fname in filenames:
        exp = expected_file_size(fname, hf_sizes, drive_manifest)
        local_path = local_model_dir / fname
        drive_path = drive_model_dir / fname

        if file_matches_expected(local_path, exp):
            emit_event(
                "weight_local_hit",
                f"Local NVMe weight already present: {fname} ({local_path.stat().st_size / (1024**3):.2f} GiB)",
                file=fname,
            )
            if drive_usable and not file_matches_expected(drive_path, exp):
                needs_drive_sync = True
            continue

        if drive_usable and file_matches_expected(drive_path, exp):
            emit_event(
                "drive_weight_copy",
                f"Copying cached {fname} ({drive_path.stat().st_size / (1024**3):.2f} GiB) from Google Drive to local NVMe",
                file=fname,
                size_bytes=drive_path.stat().st_size,
            )
            t0 = time.monotonic()
            atomic_copy_file(drive_path, local_path, label=f"NVMe<-{fname}", stage="drive_weight_copy")
            emit_event(
                "drive_weight_copied",
                f"Copied {fname} to NVMe in {round(time.monotonic() - t0, 1)}s",
                file=fname,
                elapsed_sec=round(time.monotonic() - t0, 1),
            )
            continue

        # Download from HuggingFace directly to local NVMe
        if has_hf_transfer is None:
            has_hf_transfer = ensure_hf_hub()
        download_hf_file(args.model_repo, fname, local_model_dir, exp, has_hf_transfer)
        if drive_usable:
            needs_drive_sync = True

    return local_model_dir / args.infernix_file, local_model_dir / args.ngram_file, needs_drive_sync


def parse_supported_flags(help_text: str) -> set[str]:
    return set(re.findall(r"--[a-z0-9][a-z0-9-]*", help_text))


def build_infernix_serve_argv(
    binary: Path,
    help_text: str,
    infernix_path: Path,
    ngram_path: Path,
    args: argparse.Namespace,
) -> list[str]:
    supported = parse_supported_flags(help_text)
    emit_event(
        "inspect_flags",
        f"Parsed {len(supported)} flags from infernix-serve --help",
        flags_count=len(supported),
    )

    cmd = [str(binary), str(infernix_path)]

    def add_opt(flag: str, val: Optional[Any] = None) -> None:
        if flag in supported:
            cmd.append(flag)
            if val is not None:
                cmd.append(str(val))
        else:
            emit_event("flag_skipped", f"Flag {flag} not advertised by infernix-serve --help; omitting", flag=flag)

    # Optimal G4 96GB Blackwell flags: all 256 routed experts + vision tower resident in VRAM,
    # PLE n-gram table locked in 176 GiB host RAM, DFlash2 + proposal head, INT8 KV, Prefix Cache ON (default),
    # NO --ablate sidecar (baked Heretic weights), NO CPU offload flags.
    add_opt("--ngram-volume", ngram_path)
    add_opt("--ngram-residency", "ram")
    add_opt("--max-context", "auto")
    add_opt("--max-concurrency", args.max_concurrency)
    add_opt("--kv-dtype", "int8")
    add_opt("--spec", "dflash2")
    add_opt("--draft-tokens", "auto")
    add_opt("--lm-head-draft")
    add_opt("--vision")
    add_opt("--any-model-name")
    add_opt("--host", args.host)
    add_opt("--port", args.port)
    return cmd


def launch_detached_server(
    cmd: list[str],
    *,
    env: dict[str, str],
    cwd: Path,
    pid_file: Path,
    log_file: Path,
    engine_name: str,
    host: str,
    port: int,
    ready_timeout_sec: int,
) -> int:
    terminate_stale_server(INFERNIX_PID_FILE)
    terminate_stale_server(SGLANG_PID_FILE)

    emit_event(
        "server_launch",
        f"Launching {engine_name} on {host}:{port}",
        engine=engine_name,
        cmd=cmd,
        log_file=str(log_file),
    )

    log_file.parent.mkdir(parents=True, exist_ok=True)
    with open(log_file, "wb") as fp:
        fp.write(f"[{utc_now()}] CMD: {' '.join(cmd)}\n".encode("utf-8"))
        fp.flush()
        proc = subprocess.Popen(
            cmd,
            stdin=subprocess.DEVNULL,
            stdout=fp,
            stderr=subprocess.STDOUT,
            env=env,
            cwd=str(cwd),
            start_new_session=True,
            close_fds=True,
        )

    pid_file.write_text(f"{proc.pid}\n", encoding="utf-8")
    update_state(
        engine=engine_name,
        pid=proc.pid,
        host=host,
        port=port,
        log_file=str(log_file),
        stage="starting",
    )

    t0 = time.monotonic()
    last_emit = t0
    while True:
        elapsed = time.monotonic() - t0
        rc = proc.poll()
        if rc is not None:
            tail = tail_file(log_file, max_lines=60)
            raise RuntimeError(
                f"{engine_name} exited prematurely with code {rc} after {elapsed:.1f}s.\n"
                f"--- {log_file} tail ---\n{tail}"
            )
        healthy, status_code, body = check_health(host, port, timeout=2.0)
        if healthy:
            update_state(stage="ready", engine=engine_name, pid=proc.pid, host=host, port=port)
            return proc.pid
        if elapsed >= ready_timeout_sec:
            tail = tail_file(log_file, max_lines=60)
            terminate_stale_server(pid_file)
            raise RuntimeError(
                f"Timed out waiting {ready_timeout_sec}s for {engine_name} /health "
                f"(last status={status_code} {body[:120]}).\n--- {log_file} tail ---\n{tail}"
            )
        if time.monotonic() - last_emit >= 15.0:
            emit_event(
                "health_wait",
                f"Waiting for {engine_name} /health on {host}:{port} ({int(elapsed)}s elapsed, status={status_code})",
                engine=engine_name,
                elapsed_sec=int(elapsed),
                http_status=status_code,
            )
            last_emit = time.monotonic()
        time.sleep(1.0)


def ensure_sglang_installed() -> None:
    check = run_cmd([sys.executable, "-c", "import sglang"], timeout=20, check=False)
    if check.returncode == 0:
        return
    emit_event("sglang_install", "Installing sglang fallback runtime")
    uv = shutil.which("uv")
    if uv:
        res = run_cmd(
            [uv, "pip", "install", "--system", "-q", "sglang[all]"],
            timeout=1200,
            check=False,
        )
        if res.returncode == 0:
            return
    run_cmd(
        [sys.executable, "-m", "pip", "install", "-q", "sglang[all]"],
        timeout=1200,
        check=True,
    )


def prepare_sglang_weights(
    args: argparse.Namespace,
    work_dir: Path,
    drive_cache_dir: Path,
    drive_usable: bool,
) -> Path:
    slug = sanitize_slug(args.fallback_repo)
    local_dir = work_dir / "models" / slug
    drive_dir = drive_cache_dir / "models" / slug
    local_dir.mkdir(parents=True, exist_ok=True)

    # Check if local safetensors index + config already exist
    if (local_dir / "config.json").is_file() and (
        (local_dir / "model.safetensors.index.json").is_file()
        or any(local_dir.glob("*.safetensors"))
    ):
        emit_event("weight_local_hit", f"Local fallback weights present at {local_dir}")
        return local_dir

    if drive_usable and (drive_dir / "config.json").is_file() and (drive_dir / "manifest.json").is_file():
        emit_event("drive_weight_copy", f"Restoring fallback weights from Drive ({drive_dir})")
        for root, _, files in os.walk(drive_dir):
            rel_root = Path(root).relative_to(drive_dir)
            for f in files:
                if f == "manifest.json" or f.endswith(".tmp"):
                    continue
                atomic_copy_file(
                    Path(root) / f,
                    local_dir / rel_root / f,
                    label=f"NVMe<-{f}",
                    stage="drive_weight_copy",
                )
        return local_dir

    has_hf_transfer = ensure_hf_hub()
    from huggingface_hub import snapshot_download

    attempts = [True, False] if has_hf_transfer else [False]
    last_err: Optional[Exception] = None
    for use_transfer in attempts:
        set_hf_fast_transfer(use_transfer)
        emit_event(
            "weight_download",
            f"Downloading fallback repo {args.fallback_repo} (hf_transfer={'on' if use_transfer else 'off'})",
            repo=args.fallback_repo,
        )
        try:
            snapshot_download(
                repo_id=args.fallback_repo,
                local_dir=str(local_dir),
            )
            return local_dir
        except Exception as e:
            last_err = e
    raise RuntimeError(f"Failed to download fallback repo {args.fallback_repo}: {last_err}")


def launch_sglang_server(
    args: argparse.Namespace,
    work_dir: Path,
    drive_cache_dir: Path,
    drive_usable: bool,
) -> int:
    ensure_sglang_installed()
    model_dir = prepare_sglang_weights(args, work_dir, drive_cache_dir, drive_usable)

    help_res = run_cmd(
        [sys.executable, "-m", "sglang.launch_server", "--help"],
        timeout=60,
        check=False,
    )
    supported = parse_supported_flags((help_res.stdout or "") + "\n" + (help_res.stderr or ""))

    cmd = [
        sys.executable,
        "-m",
        "sglang.launch_server",
        "--model-path",
        str(model_dir),
        "--trust-remote-code",
        "--tp",
        "1",
        "--context-length",
        "262144",
        "--kv-cache-dtype",
        "bf16",
    ]
    if not supported or "--no-ple-offload-embedding" in supported:
        cmd.append("--no-ple-offload-embedding")

    dflash_dir = model_dir / "dflash2"
    if dflash_dir.is_dir():
        cmd.extend(
            [
                "--speculative-algorithm",
                "DFLASH",
                "--speculative-draft-model-path",
                str(dflash_dir),
                "--speculative-dflash-block-size",
                "8",
                "--speculative-draft-kv-cache-dtype",
                "bf16",
                "--speculative-use-block-verification",
            ]
        )
    else:
        cmd.extend(
            [
                "--speculative-algorithm",
                "NEXTN",
                "--speculative-num-steps",
                "3",
                "--speculative-eagle-topk",
                "1",
                "--speculative-num-draft-tokens",
                "4",
            ]
        )

    cmd.extend(
        [
            "--reasoning-parser",
            "qwen4",
            "--tool-call-parser",
            "qwen4",
            "--host",
            args.host,
            "--port",
            str(args.port),
        ]
    )

    env = make_runtime_env(work_dir)
    return launch_detached_server(
        cmd,
        env=env,
        cwd=work_dir,
        pid_file=SGLANG_PID_FILE,
        log_file=SGLANG_LOG_FILE,
        engine_name="sglang",
        host=args.host,
        port=args.port,
        ready_timeout_sec=600,
    )


def run_status(args: argparse.Namespace) -> int:
    work_dir = Path(args.work_dir)
    drive_cache_dir = Path(args.drive_cache_dir)
    healthy, status_code, health_body = check_health(args.host, args.port, timeout=2.0)
    state = read_json_safe(STATE_FILE)

    infernix_pid = read_pid(INFERNIX_PID_FILE)
    sglang_pid = read_pid(SGLANG_PID_FILE)
    active_pid = None
    engine = state.get("engine")
    if infernix_pid and is_pid_alive(infernix_pid):
        active_pid = infernix_pid
        engine = engine or "infernix"
    elif sglang_pid and is_pid_alive(sglang_pid):
        active_pid = sglang_pid
        engine = engine or "sglang"

    drive_mounted, drive_reason = check_drive_usable(drive_cache_dir, args.no_drive_cache)
    slug = sanitize_slug(args.model_repo)
    drive_bin_ok = (drive_cache_dir / "bin" / "infernix-serve").is_file() if drive_mounted else False
    drive_model_dir = drive_cache_dir / "models" / slug
    drive_manifest = read_json_safe(drive_model_dir / "manifest.json") if drive_mounted else {}
    drive_weights_ok = (
        drive_mounted
        and file_matches_expected(
            drive_model_dir / args.infernix_file,
            expected_file_size(args.infernix_file, {}, drive_manifest),
        )
        and file_matches_expected(
            drive_model_dir / args.ngram_file,
            expected_file_size(args.ngram_file, {}, drive_manifest),
        )
    )

    summary = {
        "healthy": healthy,
        "http_status": status_code,
        "health_body": health_body[:200],
        "pid": active_pid,
        "engine": engine,
        "host": args.host,
        "port": args.port,
        "stage": "ready" if healthy else state.get("stage", "stopped"),
        "drive_mounted": drive_mounted,
        "drive_reason": drive_reason,
        "drive_bin_cached": drive_bin_ok,
        "drive_weights_cached": drive_weights_ok,
        "drive_cache_ready": bool(drive_bin_ok and drive_weights_ok),
        "gpu": probe_gpu(),
        "ram": probe_ram_gib(),
        "work_disk_free_gib": round(disk_free_bytes(work_dir) / (1024**3), 2),
    }
    sys.stdout.write(json.dumps(summary, ensure_ascii=False) + "\n")
    sys.stdout.flush()
    return 0


@contextlib.contextmanager
def boot_lock() -> Iterator[None]:
    """Serialize overlapping warmup / serve operations on the same Colab VM."""
    lock_fp = open(BOOT_LOCK_FILE, "w", encoding="utf-8")
    try:
        if fcntl is not None:
            fcntl.flock(lock_fp.fileno(), fcntl.LOCK_EX)
        yield
    finally:
        if fcntl is not None:
            try:
                fcntl.flock(lock_fp.fileno(), fcntl.LOCK_UN)
            except OSError:
                pass
        lock_fp.close()


def run_warmup(args: argparse.Namespace) -> int:
    work_dir = Path(args.work_dir)
    drive_cache_dir = Path(args.drive_cache_dir)
    work_dir.mkdir(parents=True, exist_ok=True)

    with boot_lock():
        env_info = probe_environment(work_dir, drive_cache_dir, args.no_drive_cache)
        emit_event("env_check", "Inspected Colab G4 environment for warmup", **env_info)

        if not env_info["drive_mounted"]:
            emit_event(
                "error",
                f"Google Drive cache unavailable ({env_info['drive_reason']}); mount Drive before running warmup",
            )
            return 1

        if args.engine == "sglang":
            model_dir = prepare_sglang_weights(args, work_dir, drive_cache_dir, True)
            slug = sanitize_slug(args.fallback_repo)
            drive_dir = drive_cache_dir / "models" / slug
            drive_dir.mkdir(parents=True, exist_ok=True)
            for root, _, files in os.walk(model_dir):
                rel_root = Path(root).relative_to(model_dir)
                for f in files:
                    src = Path(root) / f
                    dst = drive_dir / rel_root / f
                    if not dst.is_file() or dst.stat().st_size != src.stat().st_size:
                        atomic_copy_file(src, dst, label=f"Drive<-{f}", stage="drive_sync")
            write_json_atomic(drive_dir / "manifest.json", {"repo_id": args.fallback_repo, "synced_at": utc_now()})
            emit_event("warmup_done", "SGLang fallback weights cached to Google Drive", engine="sglang")
            return 0

        # Primary Infernix warmup: ensure binary + CUDA 13.4 runtime libs cached AND weights cached
        binary, help_text, _ = try_restore_infernix_from_drive(drive_cache_dir, work_dir)
        if binary is None or help_text is None:
            binary, help_text, _ = build_infernix(work_dir, drive_cache_dir, drive_usable=True)

        infernix_path, ngram_path, _ = prepare_infernix_weights(args, work_dir, drive_cache_dir, drive_usable=True)
        slug = sanitize_slug(args.model_repo)
        synced = sync_weights_to_drive(
            local_model_dir=infernix_path.parent,
            drive_model_dir=drive_cache_dir / "models" / slug,
            repo_id=args.model_repo,
            filenames=[args.infernix_file, args.ngram_file],
            drive_cache_dir=drive_cache_dir,
        )
        if not synced:
            emit_event(
                "error",
                "Warmup failed to sync weights to Google Drive (check free space or concurrent lock)",
            )
            return 1

        emit_event(
            "warmup_done",
            "Infernix binary, CUDA 13.4 runtime libs, and Qwen4 weights are verified and cached in Google Drive",
            engine="infernix",
            drive_cache_dir=str(drive_cache_dir),
            infernix_file=str(infernix_path.name),
            ngram_file=str(ngram_path.name),
        )
        return 0


def run_bg_sync(args: argparse.Namespace) -> int:
    work_dir = Path(args.work_dir)
    drive_cache_dir = Path(args.drive_cache_dir)
    drive_usable, _ = check_drive_usable(drive_cache_dir, args.no_drive_cache)
    if not drive_usable:
        return 0
    slug = sanitize_slug(args.model_repo)
    local_model_dir = work_dir / "models" / slug
    drive_model_dir = drive_cache_dir / "models" / slug
    sync_weights_to_drive(
        local_model_dir=local_model_dir,
        drive_model_dir=drive_model_dir,
        repo_id=args.model_repo,
        filenames=[args.infernix_file, args.ngram_file],
        drive_cache_dir=drive_cache_dir,
        min_free_bytes=MIN_DRIVE_BG_SYNC_FREE_BYTES,
    )
    return 0


def run_serve(args: argparse.Namespace) -> int:
    # Fast path: reuse already-healthy server immediately
    healthy, _, _ = check_health(args.host, args.port, timeout=2.0)
    if healthy:
        state = read_json_safe(STATE_FILE)
        emit_event(
            "ready",
            f"Reusing healthy inference server on {args.host}:{args.port}",
            reused=True,
            engine=state.get("engine", "infernix"),
            host=args.host,
            port=args.port,
            pid=state.get("pid"),
        )
        return 0

    # Serialize concurrent boot/warmup attempts on the same VM
    with boot_lock():
        # Re-check health after acquiring lock (another caller may have just finished booting)
        healthy, _, _ = check_health(args.host, args.port, timeout=2.0)
        if healthy:
            state = read_json_safe(STATE_FILE)
            emit_event(
                "ready",
                f"Reusing healthy inference server on {args.host}:{args.port}",
                reused=True,
                engine=state.get("engine", "infernix"),
                host=args.host,
                port=args.port,
                pid=state.get("pid"),
            )
            return 0

        work_dir = Path(args.work_dir)
        drive_cache_dir = Path(args.drive_cache_dir)
        work_dir.mkdir(parents=True, exist_ok=True)

        env_info = probe_environment(work_dir, drive_cache_dir, args.no_drive_cache)
        drive_usable = bool(env_info["drive_mounted"])
        emit_event("env_check", "Environment check complete", **env_info)

        gpu = env_info.get("gpu", {})
        if gpu.get("present") and gpu.get("compute_cap") not in ("12.0", "unknown"):
            emit_event(
                "gpu_warn",
                f"GPU compute capability {gpu.get('compute_cap')} ({gpu.get('name')}) differs from Blackwell sm_120a",
                gpu=gpu,
            )

        if args.engine == "sglang":
            pid = launch_sglang_server(args, work_dir, drive_cache_dir, drive_usable)
            emit_event(
                "ready",
                f"SGLang server ready on {args.host}:{args.port}",
                reused=False,
                engine="sglang",
                host=args.host,
                port=args.port,
                pid=pid,
            )
            return 0

        # Primary engine: Infernix
        try:
            binary, help_text, runtime_env = (None, None, None)
            if drive_usable:
                binary, help_text, runtime_env = try_restore_infernix_from_drive(drive_cache_dir, work_dir)
            if binary is None or help_text is None or runtime_env is None:
                # Check if already built locally on this VM
                local_serve = work_dir / "bin" / "infernix-serve"
                if local_serve.is_file():
                    env_try = make_runtime_env(work_dir)
                    ensure_runtime_shared_libs(local_serve, env_try)
                    ok, htxt = verify_infernix_help(local_serve, env_try)
                    if ok:
                        binary, help_text, runtime_env = local_serve, htxt, env_try
            if binary is None or help_text is None or runtime_env is None:
                binary, help_text, runtime_env = build_infernix(work_dir, drive_cache_dir, drive_usable)

            infernix_path, ngram_path, needs_drive_sync = prepare_infernix_weights(
                args, work_dir, drive_cache_dir, drive_usable
            )
            cmd = build_infernix_serve_argv(binary, help_text, infernix_path, ngram_path, args)
            pid = launch_detached_server(
                cmd,
                env=runtime_env,
                cwd=work_dir,
                pid_file=INFERNIX_PID_FILE,
                log_file=INFERNIX_LOG_FILE,
                engine_name="infernix",
                host=args.host,
                port=args.port,
                ready_timeout_sec=300,
            )

            emit_event(
                "ready",
                f"Infernix server ready on {args.host}:{args.port}",
                reused=False,
                engine="infernix",
                host=args.host,
                port=args.port,
                pid=pid,
            )

            # Non-blocking background sync of newly downloaded weights into Google Drive
            if drive_usable and needs_drive_sync:
                drive_free = disk_free_bytes(Path("/content/drive/MyDrive"))
                if drive_free >= MIN_DRIVE_BG_SYNC_FREE_BYTES:
                    try:
                        spawn_background_drive_sync(args)
                    except Exception:
                        pass
            return 0
        except Exception as infernix_err:
            if args.engine == "infernix":
                raise
            emit_event(
                "fallback_sglang",
                f"Infernix failed ({infernix_err}); falling back to SGLang ({args.fallback_repo})",
                infernix_error=str(infernix_err)[:500],
            )
            pid = launch_sglang_server(args, work_dir, drive_cache_dir, drive_usable)
            emit_event(
                "ready",
                f"SGLang fallback server ready on {args.host}:{args.port}",
                reused=False,
                engine="sglang",
                host=args.host,
                port=args.port,
                pid=pid,
            )
            return 0


def parse_args(argv: Optional[list[str]] = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Bootstrap Qwen4-35B-A3B (Infernix + SGLang fallback) on Google Colab G4.",
    )
    parser.add_argument(
        "--mode",
        choices=["serve", "warmup", "status", "bg-sync"],
        default="serve",
        help="Execution mode: serve (boot/reuse server), warmup (populate Drive cache), status (JSON summary).",
    )
    parser.add_argument("--port", type=int, default=18080, help="Local listen port (default: 18080).")
    parser.add_argument("--host", default="127.0.0.1", help="Local bind address (default: 127.0.0.1).")
    parser.add_argument(
        "--model-repo",
        default=DEFAULT_MODEL_REPO,
        help="Primary HuggingFace repo for Infernix weights.",
    )
    parser.add_argument(
        "--infernix-file",
        default=DEFAULT_INFERNIX_FILE,
        help="Filename of the .infernix model pack inside --model-repo.",
    )
    parser.add_argument(
        "--ngram-file",
        default=DEFAULT_NGRAM_FILE,
        help="Filename of the .ngram PLE table inside --model-repo.",
    )
    parser.add_argument(
        "--fallback-repo",
        default=DEFAULT_FALLBACK_REPO,
        help="Fallback HuggingFace repo for SGLang serving.",
    )
    parser.add_argument(
        "--drive-cache-dir",
        default=DEFAULT_DRIVE_CACHE_DIR,
        help="Google Drive cache directory (when mounted at /content/drive/MyDrive).",
    )
    parser.add_argument(
        "--work-dir",
        default=DEFAULT_WORK_DIR,
        help="Local NVMe working directory on the Colab runtime.",
    )
    parser.add_argument(
        "--engine",
        choices=["auto", "infernix", "sglang"],
        default="auto",
        help="Inference engine selection (default: auto = Infernix with SGLang fallback).",
    )
    parser.add_argument(
        "--max-concurrency",
        type=int,
        default=2,
        help="Max concurrent sequences for infernix-serve (1-8, default: 2).",
    )
    parser.add_argument(
        "--no-drive-cache",
        action="store_true",
        help="Disable Google Drive cache read/write and download directly from HuggingFace.",
    )
    return parser.parse_args(argv)


def main(argv: Optional[list[str]] = None) -> int:
    ensure_standard_path()
    args = parse_args(argv)
    if not (1 <= args.max_concurrency <= 8):
        emit_event("error", f"--max-concurrency must be 1..8 (got {args.max_concurrency})")
        return 2
    try:
        if args.mode == "status":
            return run_status(args)
        if args.mode == "warmup":
            return run_warmup(args)
        if args.mode == "bg-sync":
            return run_bg_sync(args)
        return run_serve(args)
    except Exception as exc:
        update_state(stage="error", error=str(exc)[:500])
        emit_event("error", str(exc))
        return 1


if __name__ == "__main__":
    sys.exit(main())
