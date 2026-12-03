#!/bin/sh
# Run the API with auto-reload for local development.
# On Apple-silicon Macs Homebrew keeps Pango (needed for PDFs) in /opt/homebrew/lib, which isn't searched by default.
[ -d /opt/homebrew/lib ] && export DYLD_FALLBACK_LIBRARY_PATH="/opt/homebrew/lib${DYLD_FALLBACK_LIBRARY_PATH:+:$DYLD_FALLBACK_LIBRARY_PATH}"
cd "$(dirname "$0")" && exec .venv/bin/uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
