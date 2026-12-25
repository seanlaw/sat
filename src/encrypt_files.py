#!/usr/bin/env python3
"""Read and write the files in encrypted/, which hold everything taken from the PDFs.

The other scripts use read() and write(), so that readable text exists only in
memory. Files are named by their path inside encrypted/ without the .enc ending,
such as math/math.json. File names are not encrypted.

To look at a file or edit it, use a folder that Git ignores:

    pip install -r src/requirements.txt
    python src/encrypt_files.py decrypt FOLDER            # readable copies of all files
    python src/encrypt_files.py decrypt FOLDER NAME ...   # or only of these
    python src/encrypt_files.py encrypt FOLDER NAME ...   # put these back
    python src/encrypt_files.py check [FOLDER]            # can all files be read, and do
                                                          # those in FOLDER match them?

encrypt writes only files that are new or changed. It needs the names of the files
you edited, so that outdated copies in FOLDER do not replace newer files.
decrypt leaves a file in FOLDER that differs alone, unless --force is given.

The password is read from the environment variable GITHUB_SAT_DECRYPTION_KEY and
from nowhere else. Never write it in this repository.

THE FORMAT MUST NEVER CHANGE, or files already in Git could no longer be read:

  bytes 0-7    the text SATENC01
  bytes 8-23   salt for scrypt
  bytes 24-35  nonce for AES-GCM, new for every file written
  the rest     AES-256-GCM ciphertext followed by its 16-byte tag

  key              scrypt(password in UTF-8, salt, n=2**17, r=8, p=1), 32 bytes
  associated data  bytes 0-35
"""

import argparse
import os
import subprocess
import sys
from functools import lru_cache
from pathlib import Path

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.scrypt import Scrypt

ROOT = Path(__file__).resolve().parent.parent
ENCRYPTED = ROOT / "encrypted"
VARIABLE = "GITHUB_SAT_DECRYPTION_KEY"
GITHUB_LIMIT = 100 * 1024 * 1024  # GitHub refuses larger files

# Part of the format: never change these.
MAGIC = b"SATENC01"
SALT_SIZE, NONCE_SIZE = 16, 12
HEADER_SIZE = len(MAGIC) + SALT_SIZE + NONCE_SIZE


@lru_cache(maxsize=None)
def cipher(salt):
    password = os.environ.get(VARIABLE, "")
    if not password:
        raise SystemExit(f"{VARIABLE} is not set. Set it in ~/.bashrc and open a new terminal.")
    return AESGCM(Scrypt(salt=salt, length=32, n=2**17, r=8, p=1).derive(password.encode("utf-8")))


@lru_cache(maxsize=None)
def shared_salt():
    """The salt of the existing files: one for all means the slow key derivation runs once."""
    existing = names()
    if not existing:
        return os.urandom(SALT_SIZE)
    read(existing[0])  # stops here if the password is not the one used so far
    return location(existing[0]).read_bytes()[len(MAGIC) : HEADER_SIZE - NONCE_SIZE]


def location(name):
    return ENCRYPTED / f"{name}.enc"


def names(folder=""):
    """Names of all encrypted files, or of those in one folder."""
    found = (p.relative_to(ENCRYPTED).as_posix()[: -len(".enc")] for p in (ENCRYPTED / folder).rglob("*.enc"))
    return sorted(n for n in found if not Path(n).name.startswith("."))


def read(name):
    """Return the decrypted content of a file as bytes."""
    path = location(name)
    if not path.is_file():
        raise SystemExit(f"{path.relative_to(ROOT)} does not exist")
    blob = path.read_bytes()
    header = blob[:HEADER_SIZE]
    if len(header) < HEADER_SIZE or not header.startswith(MAGIC):
        raise SystemExit(f"{path.relative_to(ROOT)} was not written by this script")
    try:
        return cipher(header[len(MAGIC) : -NONCE_SIZE]).decrypt(header[-NONCE_SIZE:], blob[HEADER_SIZE:], header)
    except InvalidTag:
        raise SystemExit(f"{path.relative_to(ROOT)}: wrong password in {VARIABLE}, or the file is damaged") from None


def write(name, data):
    """Encrypt data into a file. Return False if the file already holds the same data."""
    if location(name).is_file() and read(name) == data:
        return False  # a new nonce would only make Git see a change
    header = MAGIC + shared_salt() + os.urandom(NONCE_SIZE)
    blob = header + cipher(shared_salt()).encrypt(header[-NONCE_SIZE:], data, header)
    if len(blob) > GITHUB_LIMIT:
        raise SystemExit(f"{name} is over 100 MB, which GitHub refuses")
    replace(location(name), blob)
    return True


def replace(path, data):
    """Write a file in one step, so that an interruption cannot leave half of it."""
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name(f".{path.name}.tmp")
    temporary.write_bytes(data)
    temporary.replace(path)


# --- commands ----------------------------------------------------------------


def names_in(folder):
    return sorted(
        p.relative_to(folder).as_posix() for p in folder.rglob("*") if p.is_file() and not p.name.startswith(".")
    )


def is_private(folder):
    """True if nothing in the folder can be committed to this repository."""
    if folder != ROOT and ROOT not in folder.parents:
        return True
    probe = ["git", "-C", str(ROOT), "check-ignore", "-q", str(folder / "file")]
    return folder != ROOT and subprocess.run(probe).returncode == 0


def encrypt(folder, chosen):
    missing = [n for n in chosen if not (folder / n).is_file()]
    if missing:
        raise SystemExit(f"not in {folder}: {', '.join(missing)}")
    written = sum(write(n, (folder / n).read_bytes()) for n in chosen)
    print(f"encrypted {written} new or changed files of {len(chosen)}")
    return 0


def decrypt(folder, chosen, force):
    if not is_private(folder):
        raise SystemExit(f"{folder} is not ignored by Git, so readable files could be committed. Choose another folder.")
    written = kept = 0
    for name in chosen or names():
        data, path = read(name), folder / name
        if path.is_file():
            if path.read_bytes() == data:
                continue
            if not force:
                print(f"  {name}: differs from the encrypted file, left alone (--force replaces it)")
                kept += 1
                continue
        replace(path, data)
        written += 1
    print(f"decrypted {written} files" + (f", left {kept} alone" if kept else ""))
    return 1 if kept else 0


def check(folder):
    stored = names()
    copies = names_in(folder) if folder else []
    problems = [f"{n}: not encrypted" for n in copies if n not in stored]
    for name in stored:
        data = read(name)
        if name in copies and (folder / name).read_bytes() != data:
            problems.append(f"{name}: the copy in {folder.name} differs")
    for p in problems:
        print("  " + p)
    print(f"{len(stored)} encrypted files can be read" + (f", {len(copies)} compared" if folder else ""))
    return 1 if problems else 0


def main():
    parser = argparse.ArgumentParser(description="Encrypt, decrypt or check the files in encrypted/.")
    parser.add_argument("action", choices=("encrypt", "decrypt", "check"))
    parser.add_argument("folder", nargs="?", type=Path, help="folder with the readable copies")
    parser.add_argument("names", nargs="*", help="only these files, such as math/math.json")
    parser.add_argument("--force", action="store_true", help="let decrypt replace copies that differ")
    args = parser.parse_args()
    folder = args.folder and args.folder.resolve()
    if args.action == "check":
        return check(folder)
    if not folder:
        parser.error(f"{args.action} needs a folder")
    if args.action == "encrypt" and not args.names:
        parser.error("encrypt needs the names of the files, such as math/math.json")
    return encrypt(folder, args.names) if args.action == "encrypt" else decrypt(folder, args.names, args.force)


if __name__ == "__main__":
    sys.exit(main())
