# showexif-engine

Reads the metadata of photos and writes clean copies without it, in WebAssembly or Rust. This is the engine of showexif.com, which runs it in the browser.

It is a port of parts of [ExifTool](https://exiftool.org) 13.70, by Phil Harvey. It is written in [Rattle](https://github.com/anthropics/rattle), with proofs that it never reads outside of its data and always ends, and turned into Rust by a program. No dependencies.

**This is not ExifTool.** It only reads pictures, leaves out [what a web page has no use for](#what-is-left-out), and changes no tags. For anything else, get the original from https://exiftool.org.

## Try it

Needs Rust from [rustup.rs](https://rustup.rs), and Node 24 or 26. The first line makes the Rust from the Rattle:

```sh
node rattle/to-rust.ts
cargo run --release --bin read photo.jpg     # all tags as JSON, like exiftool -json -long -hex -G0:1:4 -a -u -struct
```

For the WebAssembly and the tests, also pnpm:

```sh
pnpm install
pnpm build           # target/wasm32-unknown-unknown/release/showexif_engine.wasm
pnpm check           # lint, types, unit tests, the Rust and its tests
pnpm test:proven     # whether the sources are those that were proven
pnpm test:leaks      # tries to get a name through a clean copy
pnpm test:parity     # needs perl, and ImageMagick for the pixels; downloads the original ExifTool
pnpm test:cameras    # the same for 7,121 cameras; downloads 150 MB the first time
```

```ts
import { ExifEngine } from './js/exif.ts'

const engine = await ExifEngine.create(await WebAssembly.compileStreaming(fetch('showexif_engine.wasm')))
const [tags] = JSON.parse(engine.read(bytes, 'photo.jpg'))
const copy = engine.clean(bytes, 'photo.jpg') // throws if it can't be made
```

## How it works

ExifTool is two things: code that takes files apart, and some 16,000 definitions of tags with small pieces of Perl that turn stored values into readable ones.

- **The code that takes files apart is written by hand**, in [`rattle/`](rattle/README.md). That also says what is proven and what isn't. Every build makes the Rust in `src` from it, which isn't in the repository.
- **The definitions are translated by a program.** `tables/export.pl` loads ExifTool and lets Perl print its own compiled code. `tables/pack.ts` parses that and packs everything into `data/tables.bin`. `vm.rt` evaluates it. There is no Perl in the result.
- **The city list** is packed by `tables/cities.ts` into `data/cities.bin` and compressed with Brotli for download. Each subregion appears just before its first city. When a city name matches all or part of the subregion name, the reader reuses those bytes directly. For example, Zürich uses the last seven bytes of Bezirk Zürich.

`pnpm tables` regenerates both from the pinned release. The results are in the repository, so a build needs no Perl.

| Path               | Role                                                                     |
| ------------------ | ------------------------------------------------------------------------ |
| `rattle/`          | The source, with its proofs                                              |
| `src/*/`           | The Rust that a build makes from it. Don't change it by hand             |
| `src/lib.rs`       | What Rust code calls                                                     |
| `src/wasm.rs`      | The interface for JavaScript                                             |
| `js/exif.ts`       | What JavaScript calls. Works in workers and in Node                      |
| `src/bin/read.rs`  | Prints tags as JSON, for trying things out: `cargo run --bin read x.jpg` |
| `tables/`, `data/` | The programs that pack ExifTool's tables and cities, and what they made  |
| `tests/perl_*.rs`  | Small files that take rare branches, with ExifTool's own answers         |
| `tests/hostile.rs` | Files that ask for as much work, memory or stack as they can             |

## What is left out

On purpose, because showexif.com has no use for it:

- Video, audio and documents. Such files are named, not read.
- Rare picture formats that no browser shows, such as BPG, FLIF, OpenEXR and PCX. These are named too.
- FlashPix files. The FlashPix segments of a JPEG are read, but not the kinds of data that only such files have: documents, and how the picture is stored.
- Canon's editing recipes (VRD), ExifTool's own MIE format, and undocumented debugging data of Qualcomm and Google phones.
- Translations, and text in rare encodings.
- Writing, except for clean copies.
- The tags of films in animated HEIC and AVIF files, such as the name of the encoder.

Metadata in JPEG XL that is compressed with Brotli is reported, not read. ExifTool needs an extra module for it.

## Clean copies

A clean copy is not the old file with things taken out. It is a new file. The crate `copies` reads the picture into a type that has room for nothing but numbers with a meaning, choices from a list and the coded pixels. It checks the range of all those numbers, and writes a new file from that alone. The part that writes never sees the old file. That is proven for every format, and [`rattle/README.md`](rattle/README.md#what-is-proven-and-what-isnt) says what that means and what a copy can still hold.

What stays besides the picture: orientation, colour space, colour profile, and the IPTC statement of how the picture was made (`DigitalSourceType`), if it is one of the twenty from the IPTC's list. For helper pictures, such as gain maps for HDR, the numbers that say how to combine them stay. A file with a structure that is not understood is refused, and so are animated HEIC and AVIF files.

The crate `profile` does the same for colour profiles. A Mac puts the serial number of a display in the profile of a screenshot, and people name the profiles that they measure. A profile is made anew from its curves, colours and tables, with a common name such as "Display P3" if it had that, and "Custom" if not.

## Where it differs from ExifTool on purpose

- A clean copy of a TIFF file also loses the camera, dates, names and serial numbers. ExifTool leaves those in place.
- A clean copy of a JPEG XL file loses the data to rebuild an original JPEG, because it can contain that file's metadata.
- The orientation in a clean copy is only taken from the picture itself. ExifTool also takes that of a thumbnail, or of a camera's own data, which turns some copies on their side.
- A clean copy has no second picture for HDR screens if the original is a JPEG or JPEG XL file. HEIC and AVIF files keep it. On some iPhone photos it has no effect then, because how strong it is only stands in Apple's own camera data, which goes.

## How it compares with ExifTool

- `pnpm test:parity` reads ExifTool's own test images and those in `tests/photos` with both, and compares every tag, picture and clean copy.
- `pnpm test:cameras` does so for the tags of [7,121 cameras of 109 makers](https://exiftool.org/sample_images.html). The first time it downloads 150 MB.

Both list what is left out on purpose, and other differences that are expected, by reason and with the number of files. Anything else makes them fail, and so does an expected difference that isn't there any more. Those of the cameras are JPEGs. RAW files and the other formats were compared too, but those files are too large, or not ours, to keep here.

## Update ExifTool

Change the version and SHA-256 in `scripts/exiftool-source.ts`, then run `pnpm tables && pnpm build && pnpm test:parity && pnpm test:cameras`. New tags and lenses come along by themselves. New file structures may need code in `rattle`: these tests show which.

## Licence

Like ExifTool, this is free software under the same terms as Perl itself: the Artistic License or the GPL. See [LICENSE](LICENSE), and [NOTICE.md](NOTICE.md) for what was changed, what comes from others, and what to do if you use the engine.
