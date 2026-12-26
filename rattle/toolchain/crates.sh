# The crates and what each is built on, from their BUILD.bazel. The other scripts source this, with $crates_dir as the
# folder with the crates and $source as the compiler's `rattle` folder.

own() { sed -En 's|^ *"//([a-z0-9]+)",|\1|p' "$crates_dir/$1/BUILD.bazel"; }
library() { sed -En 's|^ *(deps = \[)?"//library/([a-z]+)".*|\2|p' "$source/library/$1/BUILD.bazel"; }
deps() { if [ -d "$crates_dir/$1" ]; then own "$1"; printf '%s\n' std core; else [ "$1" = core ] || echo core; library "$1"; fi; }

# below CRATE..: these and all below them, each after those that it uses.
below() {
  local seen=" "
  visit() { local d; seen+="$1 "; for d in $(deps "$1"); do [[ $seen == *" $d "* ]] || visit "$d"; done; echo "$1"; }
  local it; for it; do [[ $seen == *" $it "* ]] || visit "$it"; done
}
