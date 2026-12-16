#!/usr/bin/env bash
set -euo pipefail

python_bin="${VJ_ENGINE_PYTHON:-/opt/homebrew/bin/python3}"
export PYTHONDONTWRITEBYTECODE=1

if [[ ! -x "$python_bin" ]]; then
  echo "Python executable not found or not executable: $python_bin" >&2
  echo "Install arm64 Python with: /opt/homebrew/bin/brew install python@3.14" >&2
  exit 1
fi

exec "$python_bin" -B "$@"
