/**
 * Plants mistakes in the code for clean copies, and checks that the proof fails for each of them. So it is known that what
 * is proven has a meaning: a proof that also holds for a cleaner with a leak is worth nothing.
 *
 *   node planted.ts            needs what remote.sh needs
 *
 * A proof looks at one function at a time, and takes the contracts of the others as given. So all mistakes, each in a
 * function of its own, go into one copy of the sources. Every one of those functions must have an open goal, and no other.
 */
import { spawnSync } from 'node:child_process'
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

interface Mistake {
  file: string
  /** The function that it is in. */
  in: string
  what: string
  from: string
  to: string
}
/** For each format: a piece of the file gets into the copy, a check is gone, and something else is written. */
const MISTAKES: Mistake[] = [
  ...['png', 'gif', 'webp', 'jxl', 'jpeg', 'tiff'].map((format) => ({
    file: `copies/src/${format}.rt`,
    in: 'clean',
    what: 'the end of the file goes behind the copy',
    from: 'Ok(write(&it, about))',
    to: '{\n        let mut out = write(&it, about);\n        base::write::add(&mut out, base::bytes::tail(d, 9));\n        Ok(out)\n    }',
  })),
  {
    file: 'copies/src/png.rt',
    in: 'is_palette',
    what: 'a palette of any length',
    from: 'it.palette.len() <= 3 * depth',
    to: 'true',
  },
  {
    file: 'copies/src/png.rt',
    in: 'are_looks',
    what: 'the same setting twice',
    from: 'least = n + 1;',
    to: 'least = n;',
  },
  {
    file: 'copies/src/png.rt',
    in: 'are_frames',
    what: 'a frame that nobody sees',
    from: 'f.x + f.width > width || ',
    to: '',
  },
  {
    file: 'copies/src/png.rt',
    in: 'control',
    what: 'a place as it is, twice',
    from: 'add32(&mut v, it.y);',
    to: 'add32(&mut v, it.x);',
  },
  {
    file: 'profile/src/sound.rt',
    in: 'do_all_fit',
    what: 'a value that its field does not have',
    from: 'return false;',
    to: 'return true;',
  },
  {
    file: 'profile/src/sound.rt',
    in: 'are_points',
    what: 'a curve with few points',
    from: 'list.len() >= 256',
    to: 'list.len() >= 3',
  },
  { file: 'copies/src/gif.rt', in: 'is_frame', what: 'any size of numbers', from: 'it.bits <= 8', to: 'true' },
  {
    file: 'copies/src/gif.rt',
    in: 'head',
    what: 'the colour behind the frames',
    from: 'add(&mut out, &[0, 0]);',
    to: 'add(&mut out, &[it.colours.size, 0]);',
  },
  { file: 'copies/src/webp.rt', in: 'is_frame', what: 'a frame of any size', from: 'is_size(it.width)', to: 'true' },
  {
    file: 'copies/src/webp.rt',
    in: 'is_picture',
    what: 'any number of parts',
    from: 'it.parts.len() <= 8',
    to: 'true',
  },
  {
    file: 'copies/src/webp.rt',
    in: 'chunk',
    what: 'a byte behind an odd chunk',
    from: 'add8(out, 0);',
    to: 'add8(out, 1);',
  },
  {
    file: 'copies/src/heif.rt',
    in: 'clean',
    what: 'the end of the file goes behind the copy',
    from: 'Some(out) => Ok(out)',
    to: 'Some(out) => {\n            let mut out = out;\n            base::write::add(&mut out, base::bytes::tail(d, 9));\n            Ok(out)\n        }',
  },
  {
    file: 'copies/src/heif.rt',
    in: 'are_slices',
    what: 'data that does not start as a slice',
    from: '(*b >= 128) != first',
    to: 'false',
  },
  { file: 'copies/src/heif.rt', in: 'is_clip', what: 'any size of numbers', from: 'it.height.0 <= LARGE', to: 'true' },
  {
    file: 'copies/src/heif_write.rt',
    in: 'info',
    what: 'an item with a name',
    from: 'add(&mut v, b"\\0");',
    to: 'add(&mut v, b"A\\0");',
  },
  {
    file: 'copies/src/heif_write.rt',
    in: 'group',
    what: 'a number that means nothing',
    from: 'add32(&mut v, 2);',
    to: 'add32(&mut v, id);',
  },
  {
    file: 'copies/src/heif.rt',
    in: 'are_helpers',
    what: 'many pictures of one kind',
    from: 'least = kind + 1;',
    to: 'least = kind;',
  },
  {
    file: 'copies/src/gain_map.rt',
    in: 'is_amount',
    what: 'any number for a field',
    from: 'n <= largest(kind)',
    to: 'true',
  },
  {
    file: 'copies/src/hevc.rt',
    in: 'are_details',
    what: 'the same settings twice',
    from: 'least = it.number + 1;',
    to: 'least = it.number;',
  },
  {
    file: 'copies/src/jxl.rt',
    in: 'is_point',
    what: 'a colour of any size',
    from: 'it.0 <= 20_020',
    to: 'true',
  },
  {
    file: 'copies/src/jxl.rt',
    in: 'layer',
    what: 'a layer with a name',
    from: 'put(out, 2, 0);',
    to: 'put(out, 2, 1);',
  },
  { file: 'copies/src/jxl.rt', in: 'is_time', what: 'any time', from: 'n <= 1_000_000', to: 'true' },
  {
    file: 'copies/src/jpeg.rt',
    in: 'is_codes',
    what: 'more symbols than codes',
    from: 'it.symbols.len() == sum(&it.counts)',
    to: 'true',
  },
  { file: 'copies/src/jpeg.rt', in: 'are_new', what: 'a symbol that is there twice', from: ' || seen[n]', to: '' },
  { file: 'copies/src/jpeg.rt', in: 'stuffed', what: 'a marker in the coded data', from: 'b == 255', to: 'b == 254' },
  {
    file: 'copies/src/jpeg.rt',
    in: 'are_turns',
    what: 'a scan that another one replaces',
    from: 'return false;',
    to: 'return true;',
  },
  {
    file: 'copies/src/tiff.rt',
    in: 'are_shown',
    what: 'a strip that no page shows',
    from: 'jpeg::are_true(&shown)',
    to: 'jpeg::are_true(&shown) || true',
  },
  {
    file: 'copies/src/tiff.rt',
    in: 'is_field',
    what: 'any numbers',
    from: 'are_numbers(it.which, &it.numbers)',
    to: 'true',
  },
  {
    file: 'copies/src/tiff.rt',
    in: 'even',
    what: 'a byte behind an odd strip',
    from: 'add8(out, 0);',
    to: 'add8(out, 1);',
  },
  {
    file: 'copies/src/about.rt',
    in: 'is_source',
    what: 'a source type that is not in the list',
    from: 'it.word < COUNT',
    to: 'it.word <= COUNT',
  },
  {
    file: 'copies/src/exif.rt',
    in: 'short',
    what: 'a value in the bytes that nobody reads',
    from: 'n16(out, 0, big);',
    to: 'n16(out, v, big);',
  },
  {
    file: 'profile/src/sound.rt',
    in: 'are_rising',
    what: 'a curve that goes up and down',
    from: 'n < least',
    to: 'false',
  },
  {
    file: 'profile/src/sound.rt',
    in: 'is_table',
    what: 'a table of any size',
    from: 'it.numbers.len() ==',
    to: 'it.numbers.len() >=',
  },
  {
    file: 'profile/src/write.rt',
    in: 'zeros',
    what: 'reserved bytes that are not zero',
    from: 'add8(out, 0)',
    to: 'add8(out, 1)',
  },
]

const folder = mkdtempSync(join(tmpdir(), 'planted-'))
cpSync(import.meta.dirname, folder, { recursive: true })
for (const { file, in: name, from, to } of MISTAKES) {
  const [path, text] = [join(folder, file), readFileSync(join(folder, file), 'utf8')]
  const start = text.search(new RegExp(`^(pub |pub\\(crate\\) )?fn ${name}\\(`, 'm'))
  const at = text.indexOf(from, start)
  const next = text.slice(start).search(/\n\}/) + start
  if (start < 0 || at < 0 || at > next) throw new Error(`${file}: there is no \`${from}\` in ${name}`)
  writeFileSync(path, text.slice(0, at) + to + text.slice(at + from.length))
}
const run = (command: string, ...args: string[]) =>
  spawnSync(command, args, { cwd: folder, encoding: 'utf8', maxBuffer: 1e9, env: { ...process.env, WIDTH: '200' } })
run('node', 'invariants.ts')
const said = run('./remote.sh', 'prove', 'profile', 'copies')
rmSync(folder, { recursive: true })
const open = new Set([...said.stdout.matchAll(/^error: `(\S+)` has goals/gm)].map((m) => m[1] as string))
const nameOf = (it: Mistake) => `${it.file.replace(/.*\/|\.rt$/g, '')}-${it.in}`
let wrong = 0
for (const it of MISTAKES) {
  const noticed = open.delete(nameOf(it))
  if (!noticed) wrong++
  console.log(`${noticed ? 'noticed' : 'NOT NOTICED'}: ${it.what} (${nameOf(it)})`)
}
// Then something else is wrong too, and the proof may have failed for that.
if (open.size) console.log(`Also open: ${[...open].join(', ')}`)
if (!said.stdout.includes('error: `')) console.log(said.stdout, said.stderr)
process.exitCode = wrong || open.size ? 1 : 0
