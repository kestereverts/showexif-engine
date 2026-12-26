# What this is made from, and what was changed

This is **not ExifTool**, and Phil Harvey doesn't maintain or endorse it. Please don't send questions about it to the ExifTool forum. The real one, which does far more, is at **https://exiftool.org** and https://github.com/exiftool/exiftool.

## ExifTool

Copyright 2003-2026, Phil Harvey. The module `InfiRay.pm` is Copyright 2003-2026, Marcos Del Sol Vives. Both are free software under the same terms as Perl itself: the GPL or the Artistic License. So is this port: see [LICENSE](LICENSE).

The port was made in December 2026 from version 13.70, whose checksum is in [`scripts/exiftool-source.ts`](scripts/exiftool-source.ts). Since then, the history of this repository says what changed in each file and when.

| Files                                          | How they were changed                                                                                                                                                                               |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `rattle/*/src`                                 | Rewritten by hand in Rattle, from the Perl that takes files apart and prints values. The crates `copies`, `profile` and `pictures` are new                                                          |
| `src/*/`, which builds make                    | The same in Rust, made from the Rattle by `rattle/to-rust.ts`                                                                                                                                       |
| `data/tables.bin`, `rattle/store/src/names.rt` | ExifTool's definitions of tags, lists of names and the Perl code that converts values, compiled and packed by `tables/export.pl` and `tables/pack.ts`. Definitions for what is left out are missing |
| `data/cities.bin`                              | ExifTool's `Geolocation.dat`, packed in another way by `tables/cities.ts`                                                                                                                           |
| `tests/perl/*.txt`, `tests/perl/*.tsv`         | What ExifTool says of the files in `tests/perl`, which were made up for this                                                                                                                        |

[README.md](README.md) says what is left out and where the engine differs on purpose.

## From others

| What                                       | Source                                                                          | Licence                                                                     |
| ------------------------------------------ | ------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| City names and places in `data/cities.bin` | [GeoNames](https://www.geonames.org), via ExifTool, which left out part of them | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)                   |
| `rattle/toolchain/rattle-prove`            | [Rattle](https://github.com/anthropics/rattle), Copyright 2026 Anthropic PBC    | [Apache-2.0](LICENSES/Apache-2.0.txt), [NOTICE](LICENSES/Rattle-NOTICE.txt) |
| Photos in `tests/photos`                   | Wikimedia Commons and raw.pixls.us, see below                                   | [CC0](https://creativecommons.org/publicdomain/zero/1.0/)                   |

The photos were scaled down, converted, or cut off after their first part:

- `dome.jpg`, `iphone.heic` and `layers.psd`: [Dome of the New St. Nicholas of Tolentino Cathedral (Crypta)](https://commons.wikimedia.org/wiki/File:Dome_of_the_New_St._Nicholas_of_Tolentino_Cathedral_(Crypta).jpg)
- `desert-shrub.jpg` and `edited.jpg`: [Creosote bush, in Borrego Palm Canyon](https://commons.wikimedia.org/wiki/File:Creosote_bush,_in_Borrego_Palm_Canyon.jpg)
- `warsaw-dusk.jpg`, `plain.jpg` and `plain.png`: [2026 Warszawa rejon ronda Daszyńskiego z Muranowa, 1](https://commons.wikimedia.org/wiki/File:2026_Warszawa_rejon_ronda_Daszy%C5%84skiego_z_Muranowa,_1.jpg)
- `warsaw-night.jpg`: [2026 Warszawa plac Inwalidów nocą, 1](https://commons.wikimedia.org/wiki/File:2026_Warszawa_plac_Inwalid%C3%B3w_noc%C4%85,_1.jpg)
- `sony-a200.arw`, `sony-a5100.arw`, `olympus-e450.orf` and `samsung-nx11.srw`: [Sony DSLR-A200](https://raw.pixls.us/getfile.php/2271), [Sony ILCE-5100](https://raw.pixls.us/getfile.php/2191), [Olympus E-450](https://raw.pixls.us/getfile.php/5782) and [Samsung NX11](https://raw.pixls.us/getfile.php/5985)

All other pictures in `tests` were generated. The names, places and serial numbers in them are made up.

## If you use the engine

The Artistic License asks a few things of who passes on a compiled version, such as a website that has the WebAssembly. The easiest way to do what it asks:

- Link to the source of exactly the version that you use, with your changes if you made any.
- Keep the copyright lines and the disclaimer of LICENSE with it, or link to them.
- Don't call it ExifTool. Say that it is a port of parts of it, and where the real one is.
- Don't use the name of Phil Harvey to promote what you make, and don't ask money for the engine itself.

Name GeoNames too if you use the list of cities. This is a summary and no legal advice: what counts is the text of the licence.
