#!/usr/bin/env bash
# Smoke-tests a FreeBSD build (CI's freebsd job, in the VM): every shared
# library resolves, and the app starts under a virtual X server (Xvfb), stays
# up, and maps a window, which it screenshots as an X window dump.
#
#   desktop/scripts/smoke-freebsd.sh <Boson-…-freebsd-<arch>.tar.gz> <out dir>
#
# Writes <out dir>/boson.log (the app's output), ldd.txt and screen.xwd
# (convert it to PNG with ImageMagick). Needs pkg: xorg-vfbserver xwd
# xwininfo dbus.
#
# Environment: SMOKE_SECONDS, how long to give it (default 45; more under
# emulation).
set -euo pipefail

tarball="${1:?usage: smoke-freebsd.sh <tarball> <out dir>}"
out="${2:?usage: smoke-freebsd.sh <tarball> <out dir>}"
seconds="${SMOKE_SECONDS:-45}"
mkdir -p "$out"
out="$(cd "$out" && pwd)"
work="$(mktemp -d)"
cleanup() {
  [[ -n "${app:-}" ]] && kill "$app" 2>/dev/null || true
  [[ -n "${xvfb:-}" ]] && kill "$xvfb" 2>/dev/null || true
  rm -rf "$work"
}
trap cleanup EXIT

tar -C "$work" -xzf "$tarball"
bin="$work/Boson/boson"
file "$bin"
ldd "$bin" | tee "$out/ldd.txt"
if grep -q 'not found' "$out/ldd.txt"; then
  echo "::error::unresolved shared libraries" >&2
  exit 1
fi
for lib in libgtk-4 libwebkitgtk-6.0 libjavascriptcoregtk-6.0 libsoup-3.0; do
  grep -q "$lib" "$out/ldd.txt" || { echo "::error::$lib isn't linked" >&2; exit 1; }
done

export DISPLAY=:99
Xvfb :99 -screen 0 1280x800x24 -nolisten tcp >"$out/xvfb.log" 2>&1 &
xvfb=$!
for _ in $(seq 1 50); do xwininfo -root >/dev/null 2>&1 && break; sleep 0.2; done
xwininfo -root >/dev/null

# No GPU in the VM: software rendering, no WebKit compositing.
export HOME="$work/home" XDG_RUNTIME_DIR="$work/run"
mkdir -p "$HOME" "$XDG_RUNTIME_DIR"
chmod 700 "$XDG_RUNTIME_DIR"
export LIBGL_ALWAYS_SOFTWARE=1 GSK_RENDERER=cairo WEBKIT_DISABLE_COMPOSITING_MODE=1
dbus-run-session -- "$bin" >"$out/boson.log" 2>&1 &
app=$!

# It has to stay up the whole time, with its window mapped by the end.
deadline=$((SECONDS + seconds))
while ((SECONDS < deadline)); do
  if ! kill -0 "$app" 2>/dev/null; then
    wait "$app" && status=0 || status=$?
    echo "::error::boson exited after $((seconds - (deadline - SECONDS)))s (status $status)" >&2
    tail -50 "$out/boson.log" >&2
    exit 1
  fi
  sleep 1
done
xwininfo -root -tree | tee "$out/windows.txt"
xwd -root -silent >"$out/screen.xwd"
# GTK 4 under a bare X server (no window manager) leaves the window's
# name unset, so look for a mapped top-level window of app size.
if ! awk '$1 ~ /^0x/ && match($0, /[0-9]+x[0-9]+\+/) {
      split(substr($0, RSTART, RLENGTH - 1), wh, "x")
      if (wh[1] >= 400 && wh[2] >= 300) found = 1
    } END { exit !found }' "$out/windows.txt"; then
  echo "::error::no Boson window" >&2
  tail -50 "$out/boson.log" >&2
  exit 1
fi
echo "boson ran ${seconds}s with its window up"
tail -20 "$out/boson.log"
