"""Looks through or copies an app's data folder while the app keeps running.

home-ai runs this inside the app's own container, since only programs in there can safely share a database with the app.

  copy <folder>                   prints a tar file with everything in it
  fingerprint <folder> <ignored>  prints a short text that's only different when something changed. <ignored> is JSON
                                  with what the app refreshes by itself: which rows, for each table
"""

import hashlib
import io
import json
import os
import re
import sqlite3
import sys
import tarfile
import tempfile

DATABASE_START = b"SQLite format 3\0"
DATABASE_LEFTOVERS = re.compile(r"-(wal|shm|journal)$")
LOG_FILE = re.compile(r"\.log(\.\d+)?$")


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


def list_files(folder, names):
    """The files in a folder, without links and what SQLite keeps next to a database."""
    for name in sorted(names):
        path = os.path.join(folder, name)
        main_file = DATABASE_LEFTOVERS.sub("", path)
        if os.path.islink(path) or not os.path.isfile(path):
            continue
        if main_file != path and is_database(main_file):
            continue
        yield name, path


def copy_data(data_folder):
    with tarfile.open(fileobj=sys.stdout.buffer, mode="w|") as archive:
        for folder, _, names in os.walk(data_folder, onerror=stop):
            relative_folder = os.path.relpath(folder, data_folder)
            add_folder(archive, relative_folder)
            for name, path in list_files(folder, names):
                add_file(archive, path, os.path.join(relative_folder, name))


def add_database_rows(fingerprint, path, ignored_rows):
    database = sqlite3.connect(path, timeout=30)
    try:
        database.execute("BEGIN")  # so all tables are from the same moment
        tables = database.execute(
            "SELECT name, sql FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name"
        ).fetchall()
        for table, sql in tables:
            fingerprint.update(f"{table} {sql}\n".encode())
            ignored = ignored_rows.get(table, "0")
            for row in database.execute(f'SELECT * FROM "{table}" WHERE NOT ({ignored})'):
                fingerprint.update(f"{row!r}\n".encode())
    finally:
        database.close()


def print_fingerprint(data_folder, ignored_rows):
    fingerprint = hashlib.sha256()
    for folder, subfolders, names in os.walk(data_folder, onerror=stop):
        subfolders.sort()
        for name, path in list_files(folder, names):
            if LOG_FILE.search(name):
                continue
            fingerprint.update(f"{path}\n".encode())
            if is_database(path):
                add_database_rows(fingerprint, path, ignored_rows)
            else:
                details = os.stat(path)
                fingerprint.update(f"{details.st_size} {details.st_mtime_ns}\n".encode())
    print(fingerprint.hexdigest())


if sys.argv[1] == "copy":
    copy_data(sys.argv[2])
else:
    print_fingerprint(sys.argv[2], json.loads(sys.argv[3]))
