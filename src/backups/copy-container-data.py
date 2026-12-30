"""Copies an app's data folder while the app keeps running.

home-ai runs this inside the app's own container, since only programs in there can safely share a database with the app.
It prints a tar file.
"""

import io
import os
import re
import sqlite3
import sys
import tarfile
import tempfile

DATABASE_START = b"SQLite format 3\0"
DATABASE_LEFTOVERS = re.compile(r"-(wal|shm|journal)$")


def is_database(path):
    try:
        with open(path, "rb") as file:
            return file.read(len(DATABASE_START)) == DATABASE_START
    except FileNotFoundError:
        return False


def copy_database(path):
    """SQLite makes the copy, since the app can be in the middle of a change."""
    with tempfile.TemporaryDirectory() as folder:
        copy_path = os.path.join(folder, "copy.db")
        original = sqlite3.connect(path, timeout=30)
        copy = sqlite3.connect(copy_path)
        try:
            original.backup(copy)
        finally:
            copy.close()
            original.close()
        with open(copy_path, "rb") as file:
            return file.read()


def read_contents(path):
    if is_database(path):
        return copy_database(path)
    with open(path, "rb") as file:
        return file.read()


def add_file(archive, path, name):
    try:
        details = os.lstat(path)
        contents = read_contents(path)
    except FileNotFoundError:
        return  # the app just removed it
    entry = tarfile.TarInfo(name)
    entry.size = len(contents)
    entry.mtime = int(details.st_mtime)
    entry.mode = 0o600
    archive.addfile(entry, io.BytesIO(contents))


def add_folder(archive, name):
    entry = tarfile.TarInfo(name)
    entry.type = tarfile.DIRTYPE
    entry.mode = 0o700
    archive.addfile(entry)


def stop(error):
    raise error


def main(data_folder):
    with tarfile.open(fileobj=sys.stdout.buffer, mode="w|") as archive:
        for folder, _, names in os.walk(data_folder, onerror=stop):
            relative_folder = os.path.relpath(folder, data_folder)
            add_folder(archive, relative_folder)
            for name in names:
                path = os.path.join(folder, name)
                main_file = DATABASE_LEFTOVERS.sub("", path)
                if os.path.islink(path) or not os.path.isfile(path):
                    continue
                if main_file != path and is_database(main_file):
                    continue
                add_file(archive, path, os.path.join(relative_folder, name))


main(sys.argv[1])
