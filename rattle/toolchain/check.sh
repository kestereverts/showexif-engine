#!/bin/bash
# Checks names, types and borrows of the crates, with no proofs: check.sh CRATES OUT CRATE..
# Run it in the VM as prove.sh, which has to have made the library's interfaces in OUT/trial once.
set -euo pipefail
crates_dir=$(realpath "$1"); out=$(realpath "$2")/trial; shift 2
source=${RATTLE_ROOT:-/rattle}/official/rattle
for stage in 5 4 3 2; do rattle=$source/build/stage$stage/rattle; [ ! -x "$rattle" ] || break; done
source "$(dirname "$0")/crates.sh"
mkdir -p "$out/check"
for crate in $(below "$@"); do
  [ -d "$crates_dir/$crate" ] || continue
  code=$crates_dir/$crate/src/lib.rt; [ -f "$code" ] || code=$crates_dir/$crate/src/main.rt
  sum=$(find "$crates_dir/$crate/src" -name '*.rt' | sort | xargs cat | sha256sum | cut -c1-32)
  words=()
  for it in $(deps "$crate" | sort -u); do
    dir=$out; [ ! -d "$crates_dir/$it" ] || { dir=$out/check; sum=$( (echo "$sum"; cat "$dir/$it.sum") | sha256sum | cut -c1-32); }
    words+=(--interface "$dir/$it.interface" --codegen-interface "$dir/$it.rtc")
  done
  [ "$(cat "$out/check/$crate.sum" 2> /dev/null || true)" != "$sum" ] || continue
  rm -f "$out/check/$crate.sum"
  "$rattle" interface --crate-name "$crate" --threads "$(nproc)" --output "$out/check/$crate.interface" "${words[@]}" \
    --codegen-output "$out/check/$crate.rtc" "$code" && echo "$sum" > "$out/check/$crate.sum" && echo "$crate: types are right"
done
