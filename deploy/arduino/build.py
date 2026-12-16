"""Build an offline AVR compiler image. Only checksum-verified inputs enter Docker."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import zipfile


def install_library(archive, target):
    # Arduino libraries use either flat sources or a recursive src/ tree
    # (e.g. Servo's src/avr/ServoTimers.h). Exclude examples and tools.
    with zipfile.ZipFile(archive) as library:
        for member in library.infolist():
            path = Path(member.filename)
            if path.is_absolute() or ".." in path.parts:
                raise ValueError("Invalid library path: " + member.filename)
            if member.is_dir() or len(path.parts) < 2:
                continue
            relative = Path(*path.parts[1:])
            if len(relative.parts) > 1 and relative.parts[0] != "src":
                continue
            if relative.suffix not in (".h", ".cpp", ".c", ".S") and relative.name.lower() not in (
                "library.properties", "license", "license.txt", "copying", "readme.md"
            ):
                continue
            output = target / relative
            output.parent.mkdir(parents=True, exist_ok=True)
            with output.open("xb") as file:
                file.write(library.read(member))
    if not (target / "library.properties").is_file():
        raise ValueError("Missing Arduino library metadata: " + archive.name)


HERE = Path(__file__).resolve().parent
parser = argparse.ArgumentParser()
parser.add_argument("--tag", default="cove-arduino:avr-v1")
parser.add_argument("--cache", type=Path, default=HERE.parents[1] / 'test-results/arduino-local/deps')
args = parser.parse_args()
args.cache.mkdir(parents=True, exist_ok=True)
arch = subprocess.check_output(['docker', 'version', '--format', '{{.Server.Arch}}'], text=True).strip()
lock = json.loads((HERE / "avr-v1.json").read_text())
platform = lock[arch]
del lock["arm64"], lock["amd64"]
with tempfile.TemporaryDirectory() as temp:
    # The enclosing temp directory stays private. Inside the image, the
    # unprivileged compiler user needs read access to the public toolchain.
    os.umask(0o022)
    dest = Path(temp)
    for folder, spec in {**lock, **platform}.items():
        archive = args.cache / spec["url"].split("/")[-1]
        if not archive.is_file():
            subprocess.run(["curl", "--fail", "--location", "--retry", "3", "--max-time", "180",
                            "--output", archive, spec["url"]], check=True)
        if hashlib.sha256(archive.read_bytes()).hexdigest() != spec["sha256"]:
            raise SystemExit("Unexpected SHA-256 for " + archive.name)
        target = dest / "avr" / folder
        target.mkdir(parents=True)
        if archive.suffix == ".zip":
            install_library(archive, target)
        else:
            subprocess.run(["tar", "-xf", archive, "-C", target,
                            "--strip-components=" + ("0" if folder == "bin" else "1")], check=True)
    # The CLI discovers installed platforms locally. Empty indexes prevent downloads.
    for name, field in (('package', 'packages'), ('library', 'libraries')):
        (dest / "avr/data" / (name + "_index.json")).write_text(json.dumps({field: []}))
    for name in ("Dockerfile", "compile.mjs", "avr-v1.json"):
        shutil.copyfile(HERE / name, dest / name)
    subprocess.run(["docker", "build", "--network=none", "-t", args.tag, dest], check=True)
