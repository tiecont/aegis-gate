#!/usr/bin/env bash
set -euo pipefail

cd "$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)"

python3 - <<'PY'
from pathlib import Path
import subprocess
import sys

MAX_FILE_BYTES = 5 * 1024 * 1024
FORBIDDEN_DIRS = {'node_modules', 'dist', 'build', '.next', 'target', 'coverage', '.local'}
FORBIDDEN_SUFFIXES = ('.zip', '.tar.gz', '.bak', '.tmp', '.pem', '.key', '.tsbuildinfo')
FORBIDDEN_PREFIXES = ('scratch.', 'test-local.', 'seed-local.')

tracked = subprocess.check_output(['git', 'ls-files', '-z']).split(b'\0')
violations = []

for raw in tracked:
    if not raw:
        continue
    rel = raw.decode('utf-8', errors='strict')
    path = Path(rel)
    name = path.name
    if any(part in FORBIDDEN_DIRS for part in path.parts):
        violations.append(f'forbidden generated/cache path: {rel}')
    if rel.endswith(FORBIDDEN_SUFFIXES):
        violations.append(f'forbidden archive/temp/key artifact: {rel}')
    if rel.endswith('.log') and (not path.parts or path.parts[0] != 'evidence'):
        violations.append(f'forbidden log artifact outside evidence/: {rel}')
    if name.startswith(FORBIDDEN_PREFIXES):
        violations.append(f'forbidden scratch/local file: {rel}')
    if name == '.env' or (name.startswith('.env.') and name != '.env.example'):
        violations.append(f'forbidden environment secret file: {rel}')
    if path.is_file() and path.stat().st_size > MAX_FILE_BYTES:
        violations.append(f'oversized tracked file ({path.stat().st_size} bytes > {MAX_FILE_BYTES}): {rel}')

if violations:
    for item in violations:
        print(f'FAIL repo-hygiene: {item}', file=sys.stderr)
    raise SystemExit(1)

print('PASS repo-hygiene: no forbidden tracked artifacts, secrets, archives, or oversized files')
PY
