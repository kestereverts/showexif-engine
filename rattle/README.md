# The engine in Rattle

[Rattle](https://github.com/anthropics/rattle) is a language like Rust in which the compiler checks proofs about a program. The engine is written in it here. A program, `to-rust.ts`, makes the Rust in `../src` from it, by taking the proofs away. So change the engine here, not there.

## What is proven, and what isn't

Each claim stands beside the place that makes it true, and beside what it does not say. "Proven" means for every possible input, for computers of 32 bits (as WebAssembly is) and of 64 bits.

| Claim                                                                                                                    | Proven by                                                       | What it does not say                                                                                                                                                                                |
| ------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| No reading outside of data, no numbers that overflow, no endless loops, no `panic`                                       | `#![total]` in every crate, with the goals of each function     | Memory and stack can still run out. The code has limits for both, which are only tested: `../tests/hostile.rs`, `../tests/memory.rs`                                                                |
| A clean copy is what `write` makes of a picture that `IsSound`. `write` never sees the file                              | `IsCopy` in `copies/specs/Lib.antt`, the contract of `clean`    | That it is the right picture, or that its pixels are pixels: a picture has data of any length for those, and where it is cut off is up to `read`. What else a picture can hold is in the list below |
| The same for the colour profile in it                                                                                    | `IsTidy` in `profile/specs/Lib.antt`                            | The colours of a table can be any                                                                                                                                                                   |
| The only words in a copy about how it was made are the twenty of the IPTC                                                | `sources_are_words` in `copies/proofs/Excluded.antt`            | That the statement is true                                                                                                                                                                          |
| No fraction in a profile and no size of a PNG picture can spell four letters                                             | `no_letters_in_fractions`, `no_letters_in_sizes`, the same file | Other numbers can hold up to two letters, and some of them come in lists                                                                                                                            |
| A city that is found by name has that name and lies in the places that were asked for, and all names lie inside the list | `cities/specs`                                                  | That it is the city that someone meant                                                                                                                                                              |
| The size of the picture of a Photoshop file follows from the file and is limited                                         | `pictures/specs`                                                | That the colours are right                                                                                                                                                                          |

Only tested:

| Claim                                                                            | Tested by                                                                                                                                                                                                                                         | What it does not say                                                                |
| -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| The shipped WebAssembly lets a name through only in the places of the list below | `pnpm test:leaks` writes a name over every place of small files of every format, and into structures that no honest program writes. It also has the files with which reviewers once got a text through, and reads the copies with code of its own | Only for these files                                                                |
| The data of pixels ends where its codes end, where a program can know that       | `pnpm test:leaks`, with text behind the end in every format, and `../tests/clean.rs`                                                                                                                                                              | See the list below for the kinds of data where it can't                             |
| The proof would notice a leak                                                    | `node planted.ts` plants mistakes in the cleaner of every format, and wants the proof to fail in each of those functions                                                                                                                          | Only for these mistakes                                                             |
| It reads what ExifTool reads                                                     | `pnpm test:parity`, `pnpm test:cameras`, `../tests/perl_*.rs`                                                                                                                                                                                     | They also list differences that are expected, with their number                     |
| The Rust does what the Rattle does                                               | The translation only takes things away or renames them (`tests/unit/to-rust.test.ts`). `answers.ts` compares the proven program with the Rust, byte for byte                                                                                      | Only for the files that it asks about                                               |
| What was proven is what is in the repository                                     | `PROVEN.json` has the hashes, and `pnpm test:proven` compares them                                                                                                                                                                                | It trusts whoever ran the proof. It can't be run in CI, as it needs a large machine |

Trusted are Rattle's own checker and library (a research preview), the Rust compiler, and `../src/wasm.rs`, the only unsafe code.

### What a clean copy can still hold

Nobody can tell the pixels of a photo from a message in them, so this list can't be empty. It has to be complete: anything else in a copy is fixed, or a number with a meaning and a range. The types in `copies/src` name each of these `pixels`, or a table.

- **The coded pixels**, of every format. That includes pixels that nobody sees: fully clear ones, those outside of the canvas or the shown part, the rest of the tiles and rows beside a picture, frames that a viewer skips, and extra channels such as depth. Photos can also be recognised by the noise of their sensor.
- **Pictures that help the main one**, in a HEIC or AVIF: how bright it can be on an HDR screen, what is see-through, how far away things are, and what the other eye sees. They show the same scene. If a program blurred or cropped only the main picture, one of these can still show what was there. Previews and all other pictures go.
- **Colours that pixels are numbers of:** the palettes of PNG, GIF and TIFF. In PNG and GIF, those that no pixel uses become black. In TIFF they stay. Also the tables with colours in a profile and the curves that belong to those, whether a program uses them or not.
- **What the pixels are coded with:** how long the code of each value is, in PNG, TIFF, WebP and JPEG, also of values that don't occur; settings of WebP that have no effect in some places, and the palette of one without losses; the quantisation steps of a JPEG, if a component uses them (64 or 128 bytes each, and typical for a camera or a program), and its Huffman codes, in which no symbol is there twice. A HEIC can have such steps too, in the headers that its pixels use: up to five for each picture in it, each with twenty lists of 16 to 65. The start of each slice of a HEIC and of each frame of an AVIF is taken over as it is, also what it says about film grain.
- **Behind the end of the codes,** where only a complete decoder could find that end: inside the sections of a JPEG XL picture, the slices of a HEIC, the frames of an AVIF, and the blocks of a TIFF with Zstandard. All other data is cut off at the last bit of the codes, and a JPEG or TIFF with a kind of coding for which that can't be done is refused.
- **Numbers:** sizes, positions, times of frames, resolutions, the fractions of a colour profile, and how many frames or pages there are. Each has a range, so one alone holds two letters at most. But some stand next to each other. The size of a picture and those of its parts can spell a short word, the eight numbers for the colours of a PNG can be one letter each, every second byte of a curve in a profile can be any, and an animation has numbers for each of its frames.
- **The colours of a screen.** The profile of a calibrated screen loses its name and serial number, but keeps the exact colours that were measured. Someone with two screenshots of the same screen could see by those that they belong together.

A clean copy protects against what a program or a phone writes into a file, and against text in the usual hiding places. It doesn't stop someone who builds a file on purpose to carry a message through it: in all the reviews of this, there was always a way to do that.

## Working on it

1. Change a `.rt` file.
2. `pnpm derive` makes the Rust, as `pnpm build` and `pnpm test:rust` do too.
3. `node invariants.ts` writes the facts about loops, which stand beside them in comments, to where the checker reads them.
4. `./remote.sh prove engine` lists the goals that are open. `engine: none` is the aim. That takes a minute.
5. For clean copies: `node planted.ts` checks that the proof still notices leaks. Give a new check or a new part of a format a mistake of its own there. `pnpm test:leaks` tries to get a name through.
6. Before a release: `node proven.ts` proves everything, compares the proven program with the Rust, and writes `PROVEN.json`. Without that, `pnpm test:proven` fails.

A build doesn't need the compiler. It makes the Rust with `to-rust.ts`, which only needs Node and rustfmt.

### The machine with the compiler

The compiler runs on Linux on x86-64. Proving everything takes some 8 GB of memory, and twenty minutes the first time. `RATTLE_BUILDER=user@host:folder` names a machine that has it. There, `RATTLE_ROOT` has the folder `official`: Rattle, built, at the commit in `toolchain/COMMIT`. The proof refuses any other. `toolchain/rattle-prove` is Anthropic's script that runs the compiler's steps in order.

`folder/run.sh` runs its arguments where that is, for example in a container.

## The crates

| Crate      | Role                                                                                  |
| ---------- | ------------------------------------------------------------------------------------- |
| `base`     | Bytes, numbers, floats as Perl prints them, UTF-8, the calendar, checksums, unpacking |
| `regex`    | Regular expressions as in Perl, with a limit on the work                              |
| `store`    | The tables, and all values while reading a file: texts, lists and hashes              |
| `engine`   | Reads files. `vm.rt` runs the translated Perl, `tags.rt` keeps what is found          |
| `cities`   | The list of cities                                                                    |
| `copies`   | Clean copies: takes the picture out of a file, and makes a new file from it           |
| `profile`  | The same for colour profiles                                                          |
| `pictures` | The picture of a Photoshop file as PNG                                                |
| `driver`   | A program that uses all of them, for the verdict                                      |

## How it is made

- **No references between values.** A value (`V`) is a small number that says where the real thing is in the store, so it can be copied freely. Everything goes at once after a file.
- **The tables are read where they are.** `store` finds a definition in the packed file when it is asked for, so starting costs next to nothing.
- **Functions that call each other take `depth`.** It gets smaller with each call, and at 0 they return. That proves that they end, and limits the stack. A file can also only ask for so many steps, bytes, tags and boxes.
- **Numbers from a file** are added with `saturating_add` and the like, and bytes are read with `at`, `part`, `tail` and `exact` from `base::bytes`, which can't go outside of the data. Don't use these where they would hide a mistake: test for it instead. In `copies` and `profile`, `saturating_` and `wrapping_` are only allowed where a format itself asks for them: `tests/unit/engine-rules.test.ts` has the list.
- **A clean copy is made from a picture, not from a file.** `read` gives a type without room for text, `is_sound` checks its numbers, and `write` makes the file. Take something new into a copy only as a number with a range or a choice from a list, and say so in `copies/specs`.
- `// size:` above a loop says what gets smaller in it, and `// inv:` what always holds.
- A label of a loop and a function that is called near it can't have the same name, nor can a value of an enum and a type. A module can't be called `text`.
