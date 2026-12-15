"""Access only owner-private files in Routing Map's data directory."""

from contextlib import contextmanager
import os
from pathlib import Path
import stat


PACKAGE_ROOT = Path(__file__).resolve().parents[1]
NO_FOLLOW = os.O_NOFOLLOW | os.O_NONBLOCK


def private_mode(info, expected):
    return info.st_uid == os.geteuid() and stat.S_IMODE(info.st_mode) == expected


@contextmanager
def private_directory(path):
    if (not path.is_absolute() or path.is_relative_to(PACKAGE_ROOT)
            or path.resolve().is_relative_to(PACKAGE_ROOT)):
        raise ValueError
    directory = os.open(path, os.O_RDONLY | os.O_DIRECTORY | NO_FOLLOW)
    try:
        if not private_mode(os.fstat(directory), 0o700):
            raise ValueError
        yield directory
    finally:
        os.close(directory)


def private_file(directory, name, flags=os.O_RDONLY, mode="rb"):
    fd = os.open(name, flags | NO_FOLLOW, 0o600, dir_fd=directory)
    try:
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode) or not private_mode(info, 0o600) or info.st_nlink != 1:
            raise ValueError
        return os.fdopen(fd, mode)
    except BaseException:
        os.close(fd)
        raise


def admin_key(directory):
    with private_file(directory, "admin.key") as stream:
        raw = stream.read(4097)
    if len(raw) > 4096:
        return None
    key = raw.removesuffix(b"\n").removesuffix(b"\r")
    if not key or not all(33 <= byte <= 126 for byte in key):
        return None
    return key.decode("ascii")
