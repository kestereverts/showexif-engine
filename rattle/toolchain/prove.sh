#!/bin/bash
# Proves the crates with Anthropic's own compiler, where that is: RATTLE_ROOT has the checkout `official`,
# built, at the commit that COMMIT names.
#
#   prove.sh CRATES OUT CRATE..     lists the goals that are open in these crates. It takes the contracts of those below as
#                                  given. ONLY=PREFIX looks only at the functions so named, and those that they use.
#   prove.sh CRATES OUT             proves `driver` and every crate below it, the library too, and gives the verdict:
#                                  OUT/driver.proved, the program that was proved.
#
# `rattle-prove` is Anthropic's script with the steps of a whole proof in order, as Bazel's rules have them.
set -euo pipefail
crates_dir=$(realpath "$1"); mkdir -p "$2"; out=$(realpath "$2"); shift 2
root=${RATTLE_ROOT:-/rattle} source=$root/official/rattle here=$(realpath "$(dirname "$0")") ; steps=$here/rattle-prove
for stage in 5 4 3 2; do rattle=$source/build/stage$stage/rattle; [ ! -x "$rattle" ] || break; done
commit=$(cat "$root/official.commit" 2> /dev/null || git -C "$root/official" rev-parse HEAD)
[ "$commit" = "$(cat "$here/COMMIT")" ] || { echo "fatal: the compiler is of commit $commit, not of that in COMMIT" >&2; exit 1; }
threads=${THREADS:-}; threads=${threads:-$(nproc)}
source "$(dirname "$0")/crates.sh"

if [ $# = 0 ]; then
  words=()
  for crate in $(below driver); do
    [ ! -d "$crates_dir/$crate" ] || words+=("$crate=$crates_dir/$crate,$(own "$crate" | paste -sd, - | sed 's/$/,/; s/^,$//')std")
  done
  # The official compiler has one target, and so no option for it.
  sed 's/^target_words=.*/target_words=()/' "$steps" > /tmp/rattle-prove
  exec bash /tmp/rattle-prove --rattle "$rattle" --source "$source" --threads "$threads" --cache "$out/library" \
    --work "$out/crates" --output "$out/driver.proved" "${words[@]}"
fi

# The checked logic, by the same functions.
cache=$out/library source_dir=$source rattle_sum=$(sha256sum "$rattle" | cut -d' ' -f1) key_source='' verbose=0
mkdir -p "$cache" "$out/trial"
say() { echo "$*" >&2; }; die() { say "error: $*"; exit 1; }
functions() { awk -v names=" $* " '{ name = $1; sub(/\(\)$/, "", name) }
  !on && /^[a-z0-9_]+\(\) \{/ && index(names, " " name " ") { on = 1; print; if (/}$/) on = 0; next }
  on { print; if (/^}/) on = 0 }' "$steps"; }
eval "$(sed -n '/^if command -v sha256sum/,/^fi/p' "$steps"; functions sha256_files sha256_of sha256_stdin run logic_sets write_call_table hash_library antt_files prepare_logic spec_words proof_words)"
set +e; prepare_logic; set -e  # Its functions are written without `set -e`.

attribute() { sed -En "s/^    $2 = (.*),\$/\1/p" "$1/BUILD.bazel"; }
order=($(below "$@"))
for crate in "${order[@]}"; do
  folder=$crates_dir/$crate; is_ours=1; [ -d "$folder" ] || { folder=$source/library/$crate is_ours=; }
  code=$folder/src/lib.rt; [ -f "$code" ] || code=$folder/src/main.rt
  dir=$out/trial interfaces=() layouts=() contracts=() libraries=()
  mapfile -t used < <(deps "$crate" | sort -u)
  for it in "${used[@]}"; do [ -z "$it" ] || { interfaces+=(--interface "$dir/$it.interface"); layouts+=(--codegen-interface "$dir/$it.rtc"); }; done
  for it in $(below "$crate"); do
    [ "$it" = "$crate" ] || [ -d "$crates_dir/$it" ] || { libraries+=("$it"); contracts+=(--contracts "$dir/$it.contracts"); }
  done
  for it in $(below "$crate"); do [ "$it" = "$crate" ] || [ ! -d "$crates_dir/$it" ] || contracts+=(--contracts "$dir/$it.contracts"); done
  own_library=(); [ -n "$is_ours" ] || { own_library=(--library-crates "$crate"); libraries+=("$crate"); }
  all_libraries=(--library-crates "$(IFS=,; echo "${libraries[*]}")")
  depth=$(attribute "$folder" needs_type_depth); limits=(); [ -z "$depth" ] || limits=(--max-type-depth "$depth")
  constants=(); [ "$(attribute "$folder" const_eval)" != True ] || constants=("${layouts[@]}")
  mapfile -t specs < <(spec_words "$folder"); mapfile -t proofs < <(proof_words "$folder")

  # Its interface and contracts, unless nothing changed in them or in what they come from.
  sum=$({ echo "$rattle_sum"; for it in "${used[@]}"; do [ -z "$it" ] || cat "$dir/$it.sum"; done
    { find "$folder"/{src,specs,lemmas} "$folder"/proofs/Impls* -type f 2> /dev/null || true; } | sort | xargs cat; } | sha256sum | cut -c1-32)
  if [ "$(cat "$dir/$crate.sum" 2> /dev/null || true)" != "$sum" ]; then
    rm -rf "$dir/$crate".{sum,interface,rtc,contracts,contracts.*}
    run "$crate" interface --crate-name "$crate" "${own_library[@]}" --threads "$threads" --output "$dir/$crate.interface" \
      "${interfaces[@]}" "${layouts[@]}" --codegen-output "$dir/$crate.rtc" "$code"
    run "$crate" contracts --crate-name "$crate" "${all_libraries[@]}" --threads "$threads" --output "$dir/$crate.contracts" \
      "${logic_words[@]}" --checked-logic "$logic_dir/checked" "${limits[@]}" "${interfaces[@]}" "${constants[@]}" \
      "${contracts[@]}" "${specs[@]}" --untracked "$code"
    echo "$sum" > "$dir/$crate.sum"
  fi
  [[ " $* " == *" $crate "* ]] || continue
  # Beside the others, since it only needs their contracts.
  only=(); [ -z "${ONLY:-}" ] || only=(--only "$ONLY")
  { "$rattle" theorem --trial --crate-name "$crate" --threads 3 --output "$dir/$crate.trial" "${only[@]}" \
    "${logic_words[@]}" --checked-logic "$logic_dir/checked" "${limits[@]}" "${interfaces[@]}" "${constants[@]}" \
    "${contracts[@]}" --contracts "$dir/$crate.contracts" "${proofs[@]}" --untracked "$code" && echo "$crate: none"; } \
    > "$dir/$crate.log" 2>&1 &
done
wait
status=0
for crate; do
  echo "== $crate: the goals that are open"; cat "$out/trial/$crate.log"
  grep -qx "$crate: none" "$out/trial/$crate.log" || status=1
done
exit $status
