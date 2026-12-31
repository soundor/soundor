"""Pack and unpack one native dependency install (native-deps-release.mjs).

An install is a directory of the Soundor cache that CMake names after what made
it: skia-<...>, angle-<...>, or one flavor of a Hermes build, hermes-<...>/<flavor>.
Archives are read as data: never follow links or archive paths outside the
install, and write it under a temporary name renamed into place when complete.
"""
import gzip
import os
import re
import shutil
import sys
import tarfile
import zlib
from pathlib import Path, PurePosixPath

MAX_BYTES = 8 * 1024**3
INSTALL = re.compile(r"(?:(?:skia|angle)-[a-z0-9_-]+|hermes-[a-z0-9_-]+/(?:release|md|mdd|mt|mtd))")
MARKERS = {"skia": "defines.txt", "angle": "libs.txt", "hermes": "hermes.txt"}


def checked(install):
    if not INSTALL.fullmatch(install):
        raise ValueError("Not a native dependency install: " + install)
    return install


def marker(install):
    return MARKERS[install.split("-", 1)[0]]


def check_notices(root, install):
    # These tarballs are released on their own, before engine staging.
    kind = install.split("-", 1)[0]
    linux = "-linux-" in install
    if kind == "angle":
        required = ["licenses/angle/LICENSE", "licenses/khronos-headers/NOTICE",
                    "licenses/khronos-headers/COPYRIGHT", "licenses/xxhash-header/NOTICE",
                    "licenses/third_party_spirv-headers_src/COPYRIGHT"]
        if linux:
            required += ["licenses/angle_ffx_spd/NOTICE", "licenses/angle_volk/NOTICE",
                         "licenses/angle_etc_decoder/NOTICE",
                         "licenses/third_party_libdrm_src/NOTICE"]
    else:
        source = Path(__file__).resolve().parents[2] / "engine/licenses" / kind
        required = ["LICENSE"]
        for file in sorted(source.rglob("*")):
            relative = file.relative_to(source)
            if file.is_file() and (linux or relative.parts[0] != "quickjs-ng"):
                required.append("licenses/" + relative.as_posix())
        if kind == "hermes":
            required.append("licenses/unicode/LICENSE")
    for name in required:
        path = root / name
        if not path.is_file() or not path.read_bytes().strip():
            raise ValueError(f"{install}: missing license notice {name}")


def pack(cache, install, output):
    checked(install)
    root = cache / install
    if root.is_symlink() or not (root / marker(install)).is_file():
        raise ValueError("Incomplete install: " + install)
    for child in root.rglob("*"):
        if child.is_symlink() or not (child.is_file() or child.is_dir()):
            raise ValueError("Installs cannot contain links or special files: " + str(child))
    check_notices(root, install)
    output.parent.mkdir(parents=True, exist_ok=True)
    with tarfile.open(output, "w:gz") as archive:
        archive.add(root, arcname=install)


def checked_entries(archive, install):
    # Reject traversal, links, devices and duplicates before writing anything.
    entries = archive.getmembers()
    names = set()
    total = 0
    for item in entries:
        path = PurePosixPath(item.name)
        if (path.is_absolute() or ".." in path.parts or "\\" in item.name or ":" in item.name
                or item.name.rstrip("/") != path.as_posix() or item.name in names
                or not (item.isdir() or item.isfile())
                or (item.name != install and not item.name.startswith(install + "/"))):
            raise ValueError("Unsafe archive member: " + item.name)
        names.add(item.name)
        total += item.size
        if total > MAX_BYTES:
            raise ValueError("Archive exceeds size limit")
    if install + "/" + marker(install) not in names:
        raise ValueError("Archive is not a complete install: " + install)
    return entries


def check(source, install):
    # Before a release, which is permanent. tarfile takes damage for the
    # archive's end, so read it to gzip's own checksum first.
    checked(install)
    try:
        with gzip.open(source) as stream:
            while stream.read(1024**2):
                pass
    except (OSError, EOFError, zlib.error) as error:
        raise ValueError(f"Damaged archive: {install}: {error}") from error
    with tarfile.open(source, "r:gz") as archive:
        checked_entries(archive, install)


def unpack(source, cache, install):
    # Called after the archive's digest and attestation are verified.
    checked(install)
    final = cache / install
    if (final / marker(install)).exists():
        raise ValueError("Install already exists: " + install)
    partial = final.with_name(final.name + ".fetching")
    shutil.rmtree(partial, ignore_errors=True)
    with tarfile.open(source, "r:gz") as archive:
        entries = checked_entries(archive, install)
        partial.mkdir(parents=True)
        for item in entries:
            relative = PurePosixPath(item.name).relative_to(install)
            path = partial / relative
            if item.isdir():
                path.mkdir(parents=True, exist_ok=True)
            else:
                path.parent.mkdir(parents=True, exist_ok=True)
                with archive.extractfile(item) as source_file, path.open("wb") as target:
                    shutil.copyfileobj(source_file, target)
                path.chmod(item.mode & 0o777)
    # What a build left without its marker is incomplete: the install replaces it.
    if final.is_symlink() or final.is_file():
        final.unlink()
    elif final.exists():
        shutil.rmtree(final)
    os.replace(partial, final)


if __name__ == "__main__":
    command, *args = sys.argv[1:]
    if command == "pack":
        pack(Path(args[0]), args[1], Path(args[2]))
    elif command == "check":
        check(Path(args[0]), args[1])
    elif command == "unpack":
        unpack(Path(args[0]), Path(args[1]), args[2])
    else:
        raise ValueError("Unknown archive operation")
