#!/bin/sh
# Checks every shell script in the repository with ShellCheck: sh test/shellcheck.sh
# Each script is sent on stdin, because Docker cannot mount every folder on Windows.
set -eu
image="koalaman/shellcheck:v0.12.0"

cd "$(dirname "$0")/.."
scripts="$(find rootfs test -type f ! -path 'test/pages/screenshots/*' | sort | while IFS= read -r file; do
  head -n 1 "$file" | grep -Eq '^#!.*[/ ]sh$' && echo "$file"
done)" || true

failed=0
checked=0
for script in $scripts; do
  checked=$((checked + 1))
  docker run --rm -i "$image" -s sh - <"$script" || {
    echo "FAIL: $script" >&2
    failed=1
  }
done
# Nothing found would mean that this script is broken, not that everything is fine.
[ "$checked" -gt 5 ] || { echo "FAIL: only $checked scripts found" >&2; exit 1; }
[ "$failed" -eq 0 ] || exit 1
echo "ok: $checked scripts checked"
