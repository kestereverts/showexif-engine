#!/bin/bash
# The hashes of the compiler, and of the program that was proven last: about.sh CRATES OUT
set -euo pipefail
source=${RATTLE_ROOT:-/rattle}/official/rattle
for stage in 5 4 3 2; do rattle=$source/build/stage$stage/rattle; [ ! -x "$rattle" ] || break; done
sha256sum "$rattle" "$2/driver.proved" | cut -d' ' -f1
