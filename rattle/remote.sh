#!/usr/bin/env bash
# Runs a step on a machine that has the compiler (README.md says what it needs):
#   remote.sh check CRATE..    names and types of what a crate offers (seconds)
#   remote.sh prove CRATE..    the goals that are open. FULL=1 shows the facts too, ONLY=PREFIX only looks at functions so named.
#   remote.sh prove            everything, and the verdict on a program that uses it all: driver
#   remote.sh about            the hashes of the compiler and of the program that was proven
#   remote.sh answer FILE      what that program answers to the questions in FILE, on the standard output
# RATTLE_BUILDER is the machine, as USER@HOST:FOLDER. The folder has `run.sh`, which runs its arguments where the compiler
# is, with the same folder as the working directory.
set -euo pipefail
cd "$(dirname "$0")"
: "${RATTLE_BUILDER:?set it to USER@HOST:FOLDER of the machine with the compiler}"
host=${RATTLE_BUILDER%%:*} folder=${RATTLE_BUILDER#*:} step=$1; shift
run() { ssh -o BatchMode=yes "$host" "cd '$folder' && ONLY=${ONLY:-} THREADS=${THREADS:-3} ./run.sh $*"; }
if [ "$step" = answer ]; then
  rsync -a "$1" "$host:$folder/asked.bin"
  run "bash -c './driver.proved < asked.bin'"
  exit
fi
# The whole program takes long. It gets a copy of its own, so that work can go on.
from=src; [ "$step$*" != prove ] || from=whole
rsync -a --delete ./ "$host:$folder/$from/"
filter() { if [ "$step" != prove ] || [ "${FULL:-}" ]; then cut -c1-1500; else grep -E "^(error|==)|^    goal|^    given|: none|-->|^warning|^  = |fatal|verdict" | cut -c1-${WIDTH:-420} || true; fi; }
run bash "$from/toolchain/$step.sh" "$from" . "$@" 2>&1 | filter
