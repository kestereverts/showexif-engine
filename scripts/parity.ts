/**
 * Runs ExifTool's own test images, and the photos in tests/photos, through
 * the original ExifTool and through the WebAssembly.
 * Other folders with files can be named too. Of files with the same name, only the first is used.
 * Compares every tag, every embedded picture and every clean copy.
 * Needs `perl` on the PATH, and a built engine (`pnpm build`).
 */
import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { availableParallelism } from 'node:os'
import { basename, join } from 'node:path'
import { EXIFTOOL_VERSION } from './exiftool-source.ts'
import {
  ABOUT_THE_DISK,
  Differences,
  debugging,
  dir,
  type Expected,
  engine,
  LAST_DIGIT,
  perl,
  plainThumbnail,
  READ,
  type Report,
  root,
  says,
  show,
  temporary,
} from './parity-shared.ts'

/** Picture formats that are recognised but not read: rare, and no browser shows them. Only their type is compared. */
const NAMED_ONLY = /\.(bpg|djvu|dpx|exr|fits|flif|fpf|hdr|lfp|mie|mrc|pcd|pcx|pfm|pgf|pict|pmp|ppm|psp|wpg|xcf|czi)$/

/** Files that the page only names, by their first bytes or the end of their name. ExifTool reads more of them for that. */
const named = (file: string, what: 'FileType' | 'MIMEType', theirs: string, ours: string | null): Expected => ({
  why: 'files that the page only names, less exactly than ExifTool',
  files: [file],
  tags: new RegExp(`^File:${what}$`),
  theirs,
  ours,
})
const VRD = 'edits by Canon’s own software (VRD)'
const MIE = 'a block in MIE, a format that only ExifTool writes'
const BROTLI = 'other words for “Brotli is not supported”'
const EXPECTED: Expected[] = [
  ABOUT_THE_DISK,
  LAST_DIGIT,
  debugging('Google', ['Google.jpg']),
  debugging('Qualcomm', ['ExifTool.jpg']),
  plainThumbnail('DNG.dng', 408),
  plainThumbnail('PhaseOne.iiq', 219),
  { why: VRD, files: ['ExifTool.jpg'], tags: /^CanonVRD:\w+$/, ours: null },
  { why: VRD, files: ['CanonRaw.crw'], tags: /^XMP:XMP-dc:Description$/, theirs: 'CRW with embedded XMP', ours: null },
  { why: VRD, files: ['CanonRaw.crw'], tags: /^XMP:XMP-x:XMPToolkit$/, theirs: 'Image::ExifTool 8.31', ours: null },
  { why: MIE, files: ['ExifTool.jpg'], tags: /^MIE:MIE-Doc:Copyright$/, theirs: '© 2006 Phil Harvey', ours: null },
  { why: MIE, files: ['ExifTool.jpg'], tags: /^MIE:MIE-Main:TrailerSignature$/, theirs: '', ours: null },
  {
    // It is there in both, but the one in the MIE block gives it another number.
    why: MIE,
    files: ['ExifTool.jpg'],
    tags: /^EXIF:IFD0:Copyright$/,
    fits: (a, b) => (a === undefined || b === undefined) && says(a ?? b, 'Copyright 2004 Phil Harvey'),
  },
  {
    why: BROTLI,
    files: ['JXL2.jxl', 'JXL4.jxl'],
    tags: /^ExifTool:Warning$/,
    theirs: /^Install IO::Uncompress::Brotli to (decode|process) Brotli-compressed (metadata|jbrd-JXL)( \[x2\])?$/,
    ours: /^\[minor\] Brotli-compressed metadata is not read( \[x2\])?$/,
  },
  {
    why: BROTLI,
    files: ['JXL4.jxl'],
    tags: /^ExifTool:Warning$/,
    theirs:
      /^(Error processing JPEGReconstructionData box|Install IO::Uncompress::Brotli to decode Brotli-compressed metadata \[x2\])$/,
    ours: null,
  },
  named('DjVu.djvu', 'FileType', 'DJVU (multi-page)', 'DJVU'),
  named('EXE.a', 'FileType', 'Mach-O static library', 'A'),
  named('EXE.dylib', 'FileType', 'Mach-O dynamic link library', 'DYLIB'),
  named('EXE.elf', 'FileType', 'ELF executable', 'EXE'),
  named('EXE.exe', 'FileType', 'Win32 EXE', 'EXE'),
  named('EXE.macho', 'FileType', 'Mach-O executable', 'EXE'),
  named('EXE.so', 'FileType', 'ELF shared library', 'SO'),
  named('Font.afm', 'FileType', 'AFM', 'Font'),
  named('Font.afm', 'MIMEType', 'application/x-font-afm', 'application/x-font-type1'),
  named('Font.pfb', 'FileType', 'PFB', 'Font'),
  named('Font.pfm', 'FileType', 'PFM', 'Font'),
  named('Geotag.log', 'FileType', 'TXT', 'M2TS'),
  named('Geotag.log', 'MIMEType', 'text/plain', 'video/m2ts'),
  named('ISO.iso', 'FileType', 'ISO', null),
  named('ISO.iso', 'MIMEType', 'application/x-iso9660-image', null),
  named('MIE.mie', 'MIMEType', 'image/x-mie-jpeg', 'application/x-mie'),
  named('MISB.ts', 'FileType', 'M2T', 'M2TS'),
  named('MISB.ts', 'MIMEType', 'video/mpeg', 'video/m2ts'),
  named('MISB2.ts', 'FileType', 'M2T', 'M2TS'),
  named('MISB2.ts', 'MIMEType', 'video/mpeg', 'video/m2ts'),
  named('PFM.pfm', 'FileType', 'PFM', 'TXT'),
  named('PFM.pfm', 'MIMEType', 'image/x-pfm', 'text/plain'),
  named('PLIST-bin.plist', 'MIMEType', 'application/x-plist', 'application/xml'),
  named('PhotoCD.pcd', 'FileType', 'PCD', null),
  named('PhotoCD.pcd', 'MIMEType', 'image/x-photo-cd', null),
  named('Real.rm', 'MIMEType', 'audio/x-pn-realaudio', 'application/vnd.rn-realmedia'),
  named('XMP.inx', 'FileType', 'INX', 'XML'),
  named('XMP.inx', 'MIMEType', 'application/x-indesign-interchange', 'application/xml'),
]
/** Clean copies, compared with those that ExifTool makes, or a TIFF with the original. */
const JPEG_DATA = 'without the data to rebuild a JPEG, since that can hold its metadata'
const bytes = (size: unknown) => Number((size as { num?: number } | undefined)?.num)
const value = (tag: unknown) => (tag as { val?: unknown } | undefined)?.val
const WITH_PROFILE = ['ExifTool.jpg', 'GIF.gif', 'XMP.jpg', 'desert-shrub.jpg', 'dome.jpg', 'iphone.heic']
const profile = (tags: RegExp, ours: string | null, files = WITH_PROFILE): Expected => ({
  why: 'colour profiles without anything that tells who made them, where or when',
  files,
  tags,
  ours,
})
const EXPECTED_OF_COPIES: Expected[] = [
  profile(/^ICC_Profile:ICC-header:(ProfileCMMType|DeviceManufacturer|DeviceModel|ProfileCreator)$/, ''),
  profile(/^ICC_Profile:ICC-header:ProfileDateTime$/, '0000:00:00 00:00:00'),
  profile(/^ICC_Profile:ICC-header:PrimaryPlatform$/, 'Unknown ()'),
  profile(/^ICC_Profile:ICC-header:ProfileID$/, '0', ['dome.jpg']),
  profile(/^ICC_Profile:ProfileCopyright$/, 'Unknown'),
  profile(/^ICC_Profile:(DeviceMfgDesc|DeviceModelDesc|ViewingCondDesc|Technology|Luminance)$/, null, ['XMP.jpg']),
  profile(/^ICC_Profile:ICC-(view:ViewingCond|meas:Measurement)\w+$/, null, ['XMP.jpg']),
  profile(/^ICC_Profile:ICC-chrm:Chromaticity\w+$/, null, ['desert-shrub.jpg']),
  {
    why: 'curves in those profiles with 2 zeros more, up to a multiple of 4 bytes',
    files: ['ExifTool.jpg', 'GIF.gif'],
    tags: /^ICC_Profile:(Red|Green|Blue)TRC$/,
    theirs: '(Binary data 14 bytes, use -b option to extract)',
    ours: '(Binary data 16 bytes, use -b option to extract)',
  },
  {
    why: 'files that are written anew, which are up to 2,000 bytes smaller or larger',
    tags: /^File:System:FileSize$/,
    fits: (a, b) => Math.abs(bytes(a) - bytes(b)) <= 2000,
  },
  {
    why: 'data of HEIC and AVIF files that is written anew, up to 10 bytes smaller or larger, at another place',
    files: ['QuickTime.avif', 'iphone.heic'],
    tags: /^QuickTime:MediaDataSize$/,
    fits: (a, b) => Math.abs(Number(value(a)) - Number(value(b))) <= 10,
  },
  {
    why: 'data of HEIC and AVIF files that is written anew, up to 10 bytes smaller or larger, at another place',
    files: ['QuickTime.avif', 'iphone.heic'],
    tags: /^QuickTime:MediaData(Offset)?$/,
  },
  {
    why: 'items of HEIC files with new numbers',
    files: ['iphone.heic'],
    tags: /^QuickTime:Meta:PrimaryItemReference$/,
    theirs: '7',
    ours: '1',
  },
  {
    why: 'how a grid was stored, which the copy stores in another place',
    files: ['iphone.heic'],
    tags: /^QuickTime:Meta:MetaImageSize$/,
    theirs: '900x1237',
    ours: null,
  },
  {
    why: 'settings that follow from others: a picture has one layer in time',
    files: ['iphone.heic'],
    tags: /^QuickTime:TemporalIDNested$/,
    theirs: 'No',
    ours: 'Yes',
  },
  {
    why: 'settings of a decoder for each kind of picture, where the file had one for all',
    files: ['QuickTime.avif'],
    tags: /^QuickTime:(AV1ConfigurationVersion|Chroma\w+|HighBitDepth|InitialDelaySamples|Seq\w+|TwelveBit|Image\w+)$/,
    theirs: null,
  },
  {
    why: 'how bright a picture is, for the parts of a grid too',
    files: ['iphone.heic'],
    tags: /^QuickTime:MaxContentLightLevel$/,
    theirs: null,
    ours: '203',
  },
  {
    why: 'how bright a picture is, for the parts of a grid too',
    files: ['iphone.heic'],
    tags: /^QuickTime:MaxPicAverageLightLevel$/,
    theirs: null,
    ours: '64',
  },
  {
    why: 'kinds of a file in the order of the standard',
    files: ['QuickTime.avif'],
    tags: /^QuickTime:CompatibleBrands$/,
    fits: (a, b) => [value(a)].flat().sort().join() === [value(b)].flat().sort().join(),
  },
  {
    why: 'that a TIFF has a whole picture, which it also has if it says nothing',
    files: ['ExifTool.tif'],
    tags: /^EXIF:IFD0:SubfileType$/,
    theirs: 'Full-resolution image',
    ours: null,
  },
  {
    why: 'the colour behind a PNG, which no browser uses',
    files: ['PNG.png'],
    tags: /^PNG:BackgroundColor$/,
    theirs: '0',
    ours: null,
  },
  {
    why: 'the shape of pixels in a GIF, which no browser uses',
    files: ['GIF.gif'],
    tags: /^GIF:PixelAspectRatio$/,
    theirs: '1',
    ours: null,
  },
  {
    why: 'a colour space that does not exist',
    files: ['GoPro.jpg'],
    tags: /^EXIF:ExifIFD:ColorSpace$/,
    theirs: 'Unknown (0x0)',
    ours: 'Uncalibrated',
  },
  {
    why: 'files without a whole picture',
    files: ['JXL2.jxl', 'QuickTime.heic'],
    tags: /^clean copy$/,
    theirs: 'made one',
    ours: /^The file (has no picture in it|is damaged or incomplete)\.$/,
  },
  { why: JPEG_DATA, files: ['JXL3.jxl'], tags: /^Jpeg2000:JXL:JPEGReconstructionData$/, theirs: 'Exists', ours: null },
  {
    why: 'a JPEG XL file with parts in Brotli, which ExifTool refuses without an extra module',
    files: ['JXL4.jxl'],
    tags: /^clean copy$/,
    theirs: 'refused',
    ours: 'made one',
  },
  {
    why: 'no clean copy of a kind of AVIF that is still a draft',
    files: ['Mini.avif'],
    tags: /^clean copy$/,
    theirs: 'made one',
    ours: 'Clean copies of this type of file are not supported.',
  },
]

/** What must never be in a clean copy, wherever it is. */
const PERSONAL =
  /:(GPS\w*|Make|Model|Artist|Creator\w*|By-line|Copyright\w*|Credit|Rights|OwnerName|\w*SerialNumber|\w*UniqueID|DateTimeOriginal|CreateDate|ModifyDate|MetadataDate|Software|HostComputer|UserComment|Comment|ImageDescription|Description|Title|Subject|Keywords|HandlerDescription|City|Location\w*|ThumbnailImage|PreviewImage)$/
/**
 * A colour profile can name its maker, a display and a day. In a clean copy, each of its tags has to be in here, with one of
 * these values if it is a text. Numbers for colours can have any.
 */
const PROFILE: [tags: RegExp, values?: RegExp][] = [
  [/^(MediaWhitePoint|MediaBlackPoint|ChromaticAdaptation|(Red|Green|Blue)MatrixColumn|\w+TRC|[AB]ToB\d|BToA\d)$/],
  [/^(ProfileVersion|ProfileClass|ColorSpaceData|ProfileConnectionSpace|RenderingIntent|ConnectionSpaceIlluminant)$/],
  [/^ProfileFileSignature$/, /^acsp$/],
  [/^CMMFlags$/, /^Not Embedded, Independent$/],
  [/^DeviceAttributes$/, /^Reflective, Glossy, Positive, Color$/],
  [/^(ProfileCMMType|DeviceManufacturer|DeviceModel|ProfileCreator)$/, /^$/],
  [/^ProfileID$/, /^0$/],
  [/^PrimaryPlatform$/, /^Unknown \(\)$/],
  [/^ProfileDateTime$/, /^0000:00:00 00:00:00$/],
  [/^ProfileCopyright$/, /^Unknown$/],
  // The names that profiles in the test images have, if many people have the same.
  [
    /^ProfileDescription$/,
    /^(Custom|sRGB IEC61966-2\.1|sRGB built-in|Adobe RGB \(1998\)|Display P3|Nikon Adobe RGB 4\.0\.0\.3000)$/,
  ],
]
const isPersonal = (tag: string, value: unknown) => {
  if (!tag.startsWith('ICC_Profile:')) return PERSONAL.test(tag)
  const name = tag.split(':').pop() ?? ''
  const text = String((value as { val?: unknown }).val ?? '')
  return !PROFILE.some(([tags, values]) => tags.test(name) && (values?.test(text) ?? true))
}
/** The fields of a TIFF that decide what the picture looks like. Positions change in a copy. */
const TIFF_PICTURE =
  /^(ImageWidth|ImageHeight|BitsPerSample|Compression|PhotometricInterpretation|Orientation|SamplesPerPixel|RowsPerStrip|PlanarConfiguration|[XY]Resolution|ResolutionUnit|Predictor|ColorMap|ExtraSamples|SampleFormat|Tile(Width|Length)|YCbCr\w+|ReferenceBlackWhite|SubfileType|FillOrder)$/

const CLEAN = (
  '-all= -tagsfromfile @ -IFD0:Orientation -ColorSpaceTags -ICC_Profile -XMP-iptcExt:DigitalSourceType ' +
  '-XMP-iptcExt:DigitalSourceFileType'
).split(' ')
const PICTURES = ['JpgFromRaw', 'PreviewImage', 'OtherImage', 'ThumbnailImage', 'ScreenNail']

const read = (data: Uint8Array, name: string) => (JSON.parse(engine.read(data, name)) as Report[])[0] ?? {}

/** A digest of the decoded pixels, if ImageMagick is installed and knows the format. */
const digest = (command: string[], file: string) =>
  new Promise<string>((resolve) =>
    execFile(command[0] as string, [...command.slice(1), '-quiet', '-format', '%#%[orientation]', file], (_, stdout) =>
      resolve(stdout),
    ),
  )
const sample = join(root, 'tests/photos/dome.jpg')
let pictureOf: ((file: string) => Promise<string>) | null = null
// Version 7 and version 6.
for (const command of [['magick', 'identify'], ['identify']]) {
  if (!pictureOf && (await digest(command, sample))) pictureOf = (file) => digest(command, file)
}
if (!pictureOf && process.env.CI) throw new Error('Install ImageMagick to compare the pictures of clean copies')

const tags = new Differences(EXPECTED)
const copies = new Differences(EXPECTED_OF_COPIES)
const count = { files: 0, pictures: 0, copies: 0, identical: 0, decoded: 0 }
/** The names of files that are left out of a part of the comparison. */
const left = { named: [] as string[], notOffered: [] as string[], refused: [] as string[], unseen: [] as string[] }

const type = (report: Report, name: string) =>
  String(Object.entries(report).find(([key]) => key.endsWith(`:${name}`))?.[1]?.val ?? '')

/** Without what the disk says. This program wrote both copies there itself, so that means nothing. */
const contents = (copy: Report): Report =>
  Object.fromEntries(Object.entries(copy).filter(([key]) => !ABOUT_THE_DISK.tags.test(key)))

/** Photoshop files do not count as images for ExifTool, but the page shows them. */
const shown = (report: Report) =>
  type(report, 'MIMEType').startsWith('image/') || /^PS[DB]$/.test(type(report, 'FileType'))

async function check(path: string, want: Report) {
  const name = path.split('/').pop() ?? path
  const data = new Uint8Array(readFileSync(path))
  const got = read(data, name)
  if (NAMED_ONLY.test(name) || !shown(want)) {
    // The page only says what such a file is.
    left.named.push(name)
    const kind = (r: Report): Report => ({ 'File:FileType': r['File:FileType'], 'File:MIMEType': r['File:MIMEType'] })
    tags.compare(name, kind(want), kind(got))
    return
  }
  count.files++
  tags.compare(name, want, got)
  for (const tag of PICTURES.filter((t) => Object.keys(want).some((key) => key.endsWith(`:${t}`)))) {
    count.pictures++
    const [theirs, ours] = [await perl(['-b', `-${tag}`, path]), engine.extract(data, name, tag)]
    if (!theirs.equals(ours)) tags.add(name, `bytes of ${tag}`, `${theirs.length} bytes`, `${ours.length} bytes`)
  }
  await checkCopy(path, name, data, want)
}

/** Inspects a clean copy with the original ExifTool, so that a blind spot of the engine cannot hide anything. */
async function checkCopy(path: string, name: string, data: Uint8Array, want: Report) {
  // The same types as in canClean(), on the page.
  if (!/^image\/(jpeg|png|webp|hei[cf]|avif|tiff|gif|jxl)$/.test(type(want, 'MIMEType'))) {
    left.notOffered.push(name)
    return
  }
  const [ours, theirs] = [join(temporary, 'ours', name), join(temporary, 'theirs', name)]
  const isTiff = type(want, 'FileType') === 'TIFF'
  if (!isTiff) await perl([...CLEAN, '-o', theirs, path])
  const made = (yes: boolean) => (yes ? 'made one' : 'refused')
  let copy: Uint8Array
  try {
    copy = engine.clean(data, name)
  } catch (error) {
    if (existsSync(theirs)) copies.add(name, 'clean copy', made(true), (error as Error).message)
    else left.refused.push(name)
    return
  }
  count.copies++
  writeFileSync(ours, copy)
  const inspect = async (file: string, ...more: string[]) =>
    (JSON.parse((await perl([...READ, ...more, file])).toString()) as Report[])[0] ?? {}
  const report = await inspect(ours)

  // Look everywhere, also where metadata does not belong.
  for (const [key, value] of Object.entries(await inspect(ours, '-ee', '-api', 'scanforxmp=1')))
    if (isPersonal(key, value)) copies.fault(`${name}: the clean copy still has ${key}: ${show(value)}`)
  if (pictureOf) {
    const [before, after] = await Promise.all([pictureOf(path), pictureOf(ours)])
    // Files that ImageMagick cannot read at all are checked by their tags only.
    if (before) count.decoded++
    else left.unseen.push(name)
    if (before !== after) copies.add(name, 'pixels', before.slice(0, 12), after.slice(0, 12) || 'cannot be opened')
  }

  if (isTiff) {
    // ExifTool leaves most of a TIFF in place, so compare with the original instead.
    for (const [key, value] of Object.entries(want)) {
      const field = /^EXIF:(?:IFD|SubIFD)\d*:(?:Copy\d+:)?(\w+)$/.exec(key)?.[1]
      const colour = /^EXIF:(ExifIFD|InteropIFD):(ColorSpace|Gamma|InteropIndex)$/.test(key)
      if (!colour && (!field || !TIFF_PICTURE.test(field))) continue
      copies.tags++
      if (JSON.stringify(report[key]) !== JSON.stringify(value)) copies.add(name, key, value, report[key])
    }
    return
  }
  if (!existsSync(theirs)) copies.add(name, 'clean copy', made(false), made(true))
  else if (readFileSync(theirs).equals(copy)) count.identical++
  // ExifTool pads some things and writes others in another order. What a reader sees must be the same.
  else copies.compare(name, contents(await inspect(theirs)), contents(report))
}

// Not images, and ExifTool writes the tags of some in Perl's hash order, which changes between runs.
const SKIP = /\.(docx|eip|ods|numbers|gpx|kml|xml|xisf|url)$/i
const seen = new Set<string>()
const all = [join(dir, 't/images'), join(root, 'tests/photos'), ...process.argv.slice(2)]
  .flatMap((d) => readdirSync(d).map((f) => join(d, f)))
  .filter((f) => statSync(f).isFile() && !seen.has(basename(f)) && seen.add(basename(f)))
const list = all.filter((f) => !SKIP.test(f))

for (const folder of ['ours', 'theirs']) mkdirSync(join(temporary, folder))
const workers = Math.min(8, availableParallelism())
await Promise.all(
  Array.from({ length: workers }, async (_, i) => {
    const mine = list.filter((_, k) => k % workers === i)
    const reports = JSON.parse((await perl([...READ, ...mine])).toString()) as Report[]
    for (const [k, path] of mine.entries()) await check(path, reports[k] ?? {})
  }),
)
rmSync(temporary, { recursive: true })
console.log(
  `ExifTool ${EXIFTOOL_VERSION}: ${count.files} images, ${tags.tags} tags, ${count.pictures} embedded pictures, ` +
    `${count.copies} clean copies (${count.identical} identical byte for byte, ${count.decoded} decoded, ${copies.tags} tags)`,
)
tags.print('Tags and embedded pictures')
copies.print('Clean copies')
console.log('Left out:')
const names = (files: string[]) =>
  files
    .map((f) => f.split('/').pop())
    .sort()
    .join(', ')
console.log(`  only the type is compared, since the page doesn't show them: ${left.named.length} files`)
console.log(`  no clean copy, since the page doesn't offer it: ${left.notOffered.length} files`)
console.log(`  no clean copy, and ExifTool makes none either: ${names(left.refused) || 'none'}`)
console.log(`  copies that ImageMagick can't open, so only their tags are compared: ${names(left.unseen) || 'none'}`)
console.log(`  not images: ${names(all.filter((f) => SKIP.test(f)))}`)
