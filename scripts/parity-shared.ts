/** What the two comparisons with the original ExifTool share. */
import { execFile } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fetchExifTool } from './exiftool-source.ts'
import { load } from './load.ts'

export type Report = Record<string, { val: unknown } | undefined>
export const root = join(import.meta.dirname, '..')
export const dir = await fetchExifTool()
export const temporary = mkdtempSync(join(tmpdir(), 'parity-'))

// Loads all of ExifTool's modules first, so that results do not depend on the order of the files.
const starter = join(temporary, 'exiftool.pl')
writeFileSync(
  starter,
  `BEGIN { unshift @INC, '${dir}/lib' } use Image::ExifTool;
for (qw(Exif GPS XMP IPTC Photoshop ICC_Profile PNG GIF JPEG QuickTime Jpeg2000 JXL Canon Nikon Sony Pentax Olympus Minolta
  Panasonic FujiFilm Kodak Casio Samsung Sigma SigmaRaw CanonRaw MinoltaRaw PanasonicRaw KyoceraRaw PhaseOne DNG Ricoh Reconyx
  FLIR DJI Google Apple Leaf RIFF Stim MPF APP12 InfiRay FlashPix)) { eval "require Image::ExifTool::$_" or die $@ }
$0 = '${dir}/exiftool'; do $0; die $@ if $@;`,
)
export const perl = (args: string[]) =>
  new Promise<Buffer>((resolve, reject) => {
    const env = { ...process.env, TZ: 'UTC', LC_ALL: 'C' }
    execFile('perl', [starter, ...args], { env, maxBuffer: 1e9, encoding: 'buffer' }, (error, stdout) => {
      // ExifTool exits with 1 when any file has a problem, yet still reports the rest.
      if (error && error.code !== 1) reject(error)
      else resolve(stdout)
    })
  })
export const READ = '-json -long -hex -G0:1:4 -a -u -struct -api geolocation -api largefilesupport=1'.split(' ')

export const engine = await load()

/** A kind of difference that is known. Keep it as narrow as can be: what doesn't fit is reported. */
export interface Expected {
  why: string
  /** The files that have it. Leave it out only for what every file has. */
  files?: string[]
  /** The tags, by their whole name. A number of a copy, such as `Copy1:`, is left out of it. */
  tags: RegExp
  /** What each side says. Null if it doesn't have the tag. */
  theirs?: string | RegExp | null
  ours?: string | RegExp | null
  /** If neither says enough: a rule for both values. */
  fits?: (theirs: unknown, ours: unknown) => boolean
}
/** Differences in one or more reports, sorted into those that are expected and those that aren't. */
export class Differences {
  readonly #expected: Expected[]
  readonly #found = new Map<Expected, { count: number; files: Set<string> }>()
  readonly #unexpected: string[] = []
  /** How many tags were compared. */
  tags = 0
  constructor(expected: Expected[]) {
    this.#expected = expected
  }
  /** Compares two reports of a file. True if there is no difference, or an expected one. */
  compare(file: string, theirs: Report, ours: Report): boolean {
    let good = true
    for (const tag of new Set([...Object.keys(theirs), ...Object.keys(ours)])) {
      this.tags++
      if (JSON.stringify(theirs[tag]) !== JSON.stringify(ours[tag]))
        good = this.add(file, tag, theirs[tag], ours[tag]) && good
    }
    return good
  }
  /** Notes a difference. True if it is expected. */
  add(file: string, tag: string, theirs: unknown, ours: unknown): boolean {
    const plain = tag.replace(/Copy\d+:/, '')
    const reason = this.#expected.find(
      (e) =>
        (!e.files || e.files.includes(file)) &&
        e.tags.test(plain) &&
        says(theirs, e.theirs) &&
        says(ours, e.ours) &&
        (!e.fits || e.fits(theirs, ours)),
    )
    if (!reason) {
      this.fault(`${file} ${tag}: ExifTool has ${show(theirs)}, the engine ${show(ours)}`)
      return false
    }
    const found = this.#found.get(reason) ?? { count: 0, files: new Set() }
    found.count++
    found.files.add(file)
    this.#found.set(reason, found)
    return true
  }
  /** Notes something that is wrong whatever ExifTool says. */
  fault(line: string) {
    this.#unexpected.push(line)
  }
  /** Prints all differences, the expected ones by reason. Something unexpected makes the program fail. */
  print(what: string, isWhole = true) {
    const n = (count: number, thing: string) => `${count.toLocaleString('en')} ${thing}${count === 1 ? '' : 's'}`
    const total = [...this.#found.values()].reduce((sum, f) => sum + f.count, 0)
    console.log(
      `${what}: ${n(this.#unexpected.length, 'unexpected difference')}, ${total.toLocaleString('en')} expected`,
    )
    for (const line of this.#unexpected.slice(0, 30)) console.log(`  ! ${line}`)
    if (this.#unexpected.length > 30)
      console.log(`  ! and ${this.#unexpected.length - 30} more; PARITY_ALL=FILE writes all`)
    const reasons = [...Map.groupBy(this.#found, ([{ why }]) => why)].map(([why, found]) => ({
      why,
      count: found.reduce((sum, [, f]) => sum + f.count, 0),
      files: new Set(found.flatMap(([, f]) => [...f.files])),
    }))
    for (const { why, count, files } of reasons.sort((a, b) => b.count - a.count))
      console.log(`  ${count.toLocaleString('en').padStart(9)} in ${n(files.size, 'file')}: ${why}`)
    // An exemption that is of no use any more could hide something new. So could a file in it that has none of it.
    const unused = isWhole
      ? this.#expected.flatMap((e) => {
          const files = this.#found.get(e)?.files
          const gone = files ? (e.files ?? []).filter((f) => !files.has(f)).join(', ') : 'all'
          return gone ? [`${e.why}: ${e.tags.source.slice(0, 60)} (${gone})`] : []
        })
      : []
    for (const why of unused) console.log(`  ! This doesn't happen any more, so take it out: ${why}`)
    if (this.#unexpected.length || unused.length) process.exitCode = 1
    if (process.env.PARITY_ALL)
      writeFileSync(process.env.PARITY_ALL, this.#unexpected.map((l) => `${l}\n`).join(''), { flag: 'a' })
  }
}
/** Whether a tag has this value. */
export const says = (value: unknown, expected: Expected['theirs']) => {
  if (expected === undefined) return true
  if (value === undefined || expected === null) return value === undefined && expected === null
  const text = String((value as { val?: unknown }).val ?? value)
  return typeof expected === 'string' ? text === expected : expected.test(text)
}
export const show = (value: unknown) => {
  if (value === undefined) return 'nothing'
  const { val, num } = Object(value) as { val?: unknown; num?: unknown }
  return JSON.stringify(val ?? value).slice(0, 80) + (num === undefined ? '' : ` (${String(num).slice(0, 40)})`)
}

/** What a disk says of a file. The engine only gets the name and the contents. */
export const ABOUT_THE_DISK: Expected = {
  why: 'about the disk, not the file',
  tags: /^SourceFile$|^File:System:(Directory|FileModifyDate|FileAccessDate|FileInodeChangeDate|FilePermissions)$/,
}
/** The last of the 15 digits of roots and powers depends on the maths library. */
export const LAST_DIGIT: Expected = {
  why: 'another last digit, since the maths library is another',
  tags: /./,
  fits: function near(a, b): boolean {
    if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) <= Math.abs(a) * 1e-13
    if (typeof a === 'string' && typeof b === 'string') {
      // Long numbers in a text stand at the odd places.
      const [x, y] = [a, b].map((t) => t.split(/(\d+\.\d{10,})/)) as [string[], string[]]
      return x.length === y.length && x.every((t, i) => (i % 2 ? near(Number(t), Number(y[i])) : t === y[i]))
    }
    if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return a === b
    const keys = Object.keys(a)
    return (
      keys.join() === Object.keys(b).join() &&
      keys.every((k) => near((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]))
    )
  },
}
/** Hundreds of thousands of numbers and names of programs, which only their makers understand. */
export const debugging = (maker: 'Google' | 'Qualcomm', files: string[]): Expected => ({
  why: `debugging data of ${maker}, without documentation`,
  files,
  tags: maker === 'Google' ? /^MakerNotes:Google:(HDRPlusMakerNote|ShotLogData)_[\w-]+$/ : /^MakerNotes:Qualcomm:\w+$/,
  ours: null,
})
export const plainThumbnail = (file: string, bytes: number): Expected => ({
  why: 'uncompressed thumbnails, which browsers cannot show',
  files: [file],
  tags: /^EXIF:IFD\d:ThumbnailTIFF$/,
  theirs: `(Binary data ${bytes} bytes, use -b option to extract)`,
  ours: null,
})
