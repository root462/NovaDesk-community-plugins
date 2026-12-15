#!/usr/bin/env python3
"""Run the isolated NovaDesk HTTP smoke against a locally installed npm package."""

from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_PACKAGE = Path.home() / ".config/novadesk/plugins/node_modules/novadesk-context-folding"


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--package", type=Path, default=DEFAULT_PACKAGE,
                        help="installed novadesk-context-folding package directory")
    parser.add_argument("--expected-version", help="require this installed package version")
    parser.add_argument("--novadesk", default=shutil.which("novadesk"))
    parser.add_argument("--bun", default=shutil.which("bun"))
    parser.add_argument("--bwrap", default=shutil.which("bwrap"))
    args = parser.parse_args()

    missing = [name for name in ("novadesk", "bun", "bwrap") if not getattr(args, name)]
    if missing:
        parser.error("required executable(s) unavailable: " + ", ".join(missing))
    package = args.package.expanduser().resolve()
    metadata = json.loads((package / "package.json").read_text(encoding="utf-8"))
    if metadata.get("name") != "novadesk-context-folding":
        parser.error(f"expected installed novadesk-context-folding, found {metadata.get('name')}")
    if args.expected_version and metadata.get("version") != args.expected_version:
        parser.error(f"expected version {args.expected_version}, found {metadata.get('version')}")
    source = package / "src"
    if not (source / "context.hooks.ts").is_file() or not (source / "cli.ts").is_file():
        parser.error("installed npm package is missing its hook or CLI TypeScript source")
    for name, value in (("novadesk", args.novadesk), ("bun", args.bun), ("bwrap", args.bwrap)):
        path = Path(value).expanduser().resolve()
        if not path.is_file() or not os.access(path, os.X_OK):
            parser.error(f"{name} executable is not runnable: {path}")

    with tempfile.TemporaryDirectory(prefix="novadesk-installed-smoke-") as temporary:
        directory = Path(temporary)
        (directory / "package.json").write_bytes((package / "package.json").read_bytes())
        shutil.copytree(source, directory / "src")
        shutil.copytree(package / "dist", directory / "dist")
        modules = package.parent
        if (modules / "zod").exists():
            (directory / "node_modules").mkdir()
            shutil.copytree(modules / "zod", directory / "node_modules" / "zod")
        smoke = subprocess.run([
            "python3", "-I", str(ROOT / "scripts/host-smoke.py"),
            "--novadesk", str(Path(args.novadesk).resolve()),
            "--bun", str(Path(args.bun).resolve()),
            "--bwrap", str(Path(args.bwrap).resolve()),
            "--project", str(directory),
        ], cwd=ROOT, check=False, capture_output=True, text=True)
        if smoke.stdout:
            print(smoke.stdout, end="")
        if smoke.stderr:
            print(smoke.stderr, end="", file=__import__("sys").stderr)
        raise SystemExit(smoke.returncode)


if __name__ == "__main__":
    main()
