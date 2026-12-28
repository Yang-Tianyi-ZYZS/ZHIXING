"""Write the Linux supplement from the locked, cached packages. Requires Python 3.11+."""

import argparse
import json
import os
from pathlib import Path
import re
import subprocess
import tomllib

ROOT = Path(__file__).resolve().parents[1]
CARGO = ROOT / "src-tauri"
REGISTRY = Path(os.getenv("CARGO_HOME", Path.home() / ".cargo")) / "registry" / "src"
TARGET = "x86_64-unknown-linux-gnu"
OUTPUT = ROOT / "THIRD_PARTY_LINUX.txt"
DLOPEN = "cc80e4a0a90d499b677fdf7743699b4b3a43a989"
DLOPEN_LICENSE = f"https://raw.githubusercontent.com/OpenByteDev/dlopen2/{DLOPEN}/LICENSE"


def dependencies():
    tree = subprocess.check_output([
        "cargo", "tree", "--offline", "--locked", "--target", TARGET, "--edges", "normal",
        "--prefix", "none", "--format", "{p}|{l}|{f}",
    ], cwd=CARGO, encoding="utf-8")
    packages = {}
    for line in tree.splitlines()[1:]:
        item, license_id, features = line.removesuffix(" (*)").split("|")
        name, version = item.removesuffix(" (proc-macro)").split()
        if not license_id or not version.startswith("v"):
            raise ValueError(f"Unrecognized dependency {item}")
        if name == "libdbus-sys" and "vendored" in features.split(","):
            raise ValueError("Include bundled D-Bus notices and update the system library list")
        packages[name, version[1:]] = license_id
    return packages


def revision(directory):
    return json.loads((directory / ".cargo_vcs_info.json").read_text("utf-8"))["git"]["sha1"]


def notices(name, version, license_id):
    directories = sorted(REGISTRY.glob(f"index.crates.io-*/{name}-{version}"))
    if not directories:
        raise FileNotFoundError(f"Missing cached crate {name} {version}")
    directory = directories[0]
    metadata = tomllib.loads((directory / "Cargo.toml").read_text("utf-8"))["package"]
    if (metadata["name"], metadata["version"], metadata["license"]) != (name, version, license_id):
        raise ValueError(f"Inconsistent Cargo metadata for {name} {version}")
    # These subcrates ship without the repository's top-level license.
    if name == "libappindicator-sys":
        workspace = directory.parent / f"libappindicator-{version}"
        if revision(workspace) != revision(directory):
            raise ValueError("Review the libappindicator-sys license at its new revision")
        directory = workspace
    if name in ("dlopen2", "dlopen2_derive"):
        if revision(directory) != DLOPEN or license_id != "MIT":
            raise ValueError("Review dlopen2's repository license at its new revision")
        # Preserve the upstream MIT terms independently of Zhixing’s license.
        yield "LICENSE", """MIT License

Copyright (c) 2017 Szymon Wieloch
Copyright (C) 2019 Ahmed Masud <ahmed.masud@saf.ai>
Copyright (C) 2022 OpenByte <development.openbyte@gmail.com>
Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:
The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.
THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE."""
        return
    files = [p for p in sorted(directory.iterdir()) if p.is_file() and
             p.name.upper().startswith(("LICENSE", "LICENCE", "COPYING", "NOTICE", "COPYRIGHT"))]
    if not any(p.name.upper().startswith(("LICENSE", "LICENCE", "COPYING")) for p in files):
        raise ValueError(f"No license text found for {name} {version}")
    for path in files:
        yield path.name, path.read_text("utf-8").rstrip("\n")


def generate():
    version = tomllib.loads((CARGO / "Cargo.toml").read_text("utf-8"))["package"]["version"]
    main = (ROOT / "THIRD_PARTY_NOTICES.txt").read_text("utf-8")
    existing = set(re.findall(r"^(\S+) (\S+) \| .*? \| https://crates\.io/crates/", main, re.M))
    packages = dependencies()
    additional = sorted(packages.keys() - existing)
    groups = {}
    lines = [
        f"知行 / Zhixing {version} — Linux 第三方许可补充清单",
        "Linux third-party notices supplement",
        "",
        "本文件与 THIRD_PARTY_NOTICES.txt 配套使用。相同名称及版本的依赖沿用主清单中的许可。",
        "Read with THIRD_PARTY_NOTICES.txt for shared Rust packages and frontend notices.",
        f"Target: {TARGET}. Normal dependencies include procedural macros.",
        "Build-only and development dependencies are excluded.",
        f"Rust packages: {len(packages)} total, {len(packages)-len(additional)} in the main inventory, "
        f"{len(additional)} additional packages below.",
        "Generated by scripts/linux-notices.py from the locked Cargo dependency graph.",
        "",
        "系统库与工具 / External system libraries and tools",
        "Linux uses system libraries for GTK 3 and GDK (including X11 and Wayland backends),",
        "GLib, GObject, GIO, ATK, GdkPixbuf, Cairo, Pango, WebKitGTK 4.1, JavaScriptCoreGTK 4.1,",
        "libsoup 3, D-Bus, X11 and the platform C runtime. The tray uses Ayatana AppIndicator",
        "or AppIndicator for GTK 3. File pickers use Zenity. Font discovery uses Fontconfig (fc-list).",
        "The Rust bindings have their own licenses below. Consult the distribution's packages",
        "for system library license texts, source and version information. Any copies of system",
        "libraries bundled by a distributor require separate review against that package's contents.",
        "",
        "额外的 Rust 依赖 / Additional Rust packages",
    ]
    for name, release in additional:
        license_id = packages[name, release]
        item = f"{name} {release}"
        lines.append(f"{item} | {license_id} | https://crates.io/crates/{name}/{release}")
        for filename, body in notices(name, release, license_id):
            groups.setdefault(body, []).append(f"{item} / {filename}")
    lines.extend([
        "",
        "许可与版权声明 / License and copyright texts",
        "Identical texts are grouped by package and source filename.",
        "libappindicator-sys uses the workspace license files from libappindicator at the same revision.",
        "dlopen2 and dlopen2_derive use their repository's license from the published source revision.",
        DLOPEN_LICENSE,
    ])
    for index, (body, sources) in enumerate(groups.items(), start=1):
        lines.extend(["", "=" * 54, f"[{index}] " + "\n      ".join(sources), "", body])
    return "\n".join(lines) + "\n"


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="Verify the committed notice text")
    args = parser.parse_args()
    content = generate()
    if args.check:
        if content != OUTPUT.read_text("utf-8"):
            raise SystemExit("Regenerate THIRD_PARTY_LINUX.txt")
    else:
        OUTPUT.write_text(content, encoding="utf-8", newline="\n")
    print(content.splitlines()[7])
