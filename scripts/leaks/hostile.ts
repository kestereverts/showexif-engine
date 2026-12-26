/**
 * Files with a name in places where nobody would look for it, and with structures that no honest program writes. Each may be
 * refused, but a copy must not have the name in it.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { crc32, deflateSync } from 'node:zlib'

export const NAME = Buffer.from('Kimberly')
const root = join(import.meta.dirname, '../..')
export const fixture = (name: string) => readFileSync(join(root, 'tests/copies', name))

const u16 = (n: number) => Buffer.from([(n >> 8) & 255, n & 255])
const u32 = (n: number) => {
  const b = Buffer.alloc(4)
  b.writeUInt32BE(n >>> 0)
  return b
}
const le32 = (n: number) => Buffer.from(u32(n)).reverse()
const join_ = (...parts: (Buffer | string | number[])[]) =>
  Buffer.concat(parts.map((p) => (typeof p === 'string' ? Buffer.from(p, 'latin1') : Buffer.from(p))))
/** Puts these bytes at a place in a file. */
const insert = (d: Buffer, at: number, ...parts: (Buffer | string | number[])[]) =>
  join_(d.subarray(0, at), ...parts, d.subarray(at))

// ---- Colour profiles

const word = (s: string | Buffer) => join_('text\0\0\0\0', s, '\0')
type Tag = [name: string, at: number, len: number]
/** A profile with these fields in its list, and this data after it. */
export function profile(tags: Tag[], body: Buffer): Buffer {
  const start = 132 + 12 * tags.length
  const head = Buffer.alloc(128)
  head.writeUInt32BE(start + body.length)
  head.write('\x02\x10\0\0mntrRGB XYZ ', 8, 'latin1')
  head.write('acsp', 36)
  return join_(head, u32(tags.length), ...tags.map(([name, at, len]) => join_(name, u32(start + at), u32(len))), body)
}
const own = fixture('profile.icc')
function profiles(): Record<string, Buffer> {
  const colour = join_('XYZ \0\0\0\0', Buffer.alloc(12))
  const table = join_(
    'mft2\0\0\0\0',
    [3, 3, 2, 0],
    ...Array.from({ length: 9 }, (_, i) => u32(i % 4 ? 0 : 65536)),
    u16(2),
    u16(2),
    Buffer.alloc(72),
  )
  return {
    'a copyright': profile([['cprt', 0, 17]], word(NAME)),
    'a colour that covers a copyright': profile(
      [
        ['rXYZ', 0, 37],
        ['cprt', 20, 17],
      ],
      join_(colour, word(NAME)),
    ),
    'a colour with something behind it': profile([['rXYZ', 0, 28]], join_(colour, NAME)),
    'a name as colours': profile([['rXYZ', 0, 20]], join_('XYZ \0\0\0\0', NAME, u32(0))),
    'a name as a curve': profile([['rTRC', 0, 20]], join_('curv\0\0\0\0', u32(4), NAME)),
    'a name as a formula': profile([['rTRC', 0, 24]], join_('para\0\0\0\0', u16(1), u16(0), NAME, u32(0))),
    'a table with something behind it': profile([['A2B0', 0, table.length + 8]], join_(table, NAME)),
    'something that no field has': join_(profile([['rXYZ', 0, 20]], join_(colour, NAME))),
    'something behind the profile': join_(own, NAME),
    'a name in a field for numbers': profile([['chad', 0, 17]], word(NAME)),
  }
}

// ---- Files

const chunk = (kind: string, d: Buffer) => join_(u32(d.length), kind, d, u32(crc32(join_(kind, d))))
export const png = (...more: Buffer[]) =>
  join_(
    '\x89PNG\r\n\x1a\n',
    chunk('IHDR', join_(u32(1), u32(1), [8, 2, 0, 0, 0])),
    ...more,
    chunk('IDAT', deflateSync(Buffer.from([0, 9, 9, 9]))),
    chunk('IEND', Buffer.alloc(0)),
  )
export const profiled = (p: Buffer) => chunk('iCCP', join_('ICC\0\0', deflateSync(p)))
const segment = (mark: number, d: Buffer | string) => join_([0xff, mark], u16(d.length + 2), d)
const riff = (d: Buffer, ...more: Buffer[]) => {
  const all = join_(d, ...more)
  all.writeUInt32LE(all.length - 8, 4)
  return all
}
const box = (kind: string, ...parts: (Buffer | string | number[])[]) => {
  const d = join_(...parts)
  return join_(u32(d.length + 8), kind, d)
}
/** Puts something behind the end of a chunk of a WebP file. */
function behindChunk(d: Buffer, kind: string, more: Buffer): Buffer {
  const at = d.indexOf(kind)
  const len = d.readUInt32LE(at + 4)
  const out = insert(d, at + 8 + len, more)
  out.writeUInt32LE(len + more.length, at + 4)
  return riff(out)
}
/** Puts a box into the list of contents of a HEIC file, without moving anything: in place of its first box of free size. */
function inMeta(d: Buffer, b: Buffer): Buffer {
  const meta = d.indexOf('meta') - 4
  const out = insert(d, meta + 12, b)
  out.writeUInt32BE(d.readUInt32BE(meta) + b.length, meta)
  // All places in the file are behind it, and move.
  const iloc = out.indexOf('iloc')
  const [sizes, count] = [out.readUInt16BE(iloc + 8), out.readUInt16BE(iloc + 10)]
  if (out[iloc + 4] !== 0 && out[iloc + 4] !== 1) return out
  let at = iloc + 12
  for (let i = 0; i < count; i++) {
    at += 2
    const method = out[iloc + 4] === 1 ? out.readUInt16BE(at) & 15 : 0
    if (out[iloc + 4] === 1) at += 2
    at += 2
    const base = (sizes >> 4) & 15
    if (base === 4 && method === 0) out.writeUInt32BE(out.readUInt32BE(at) + b.length, at)
    at += base
    const extents = out.readUInt16BE(at)
    at += 2
    for (let k = 0; k < extents; k++) {
      if (base === 0 && method === 0 && sizes >> 12 === 4) out.writeUInt32BE(out.readUInt32BE(at) + b.length, at)
      at += (sizes >> 12) + ((sizes >> 8) & 15)
    }
  }
  return out
}

/** Puts something behind the data of the item whose data ends the file. */
function inPicture(d: Buffer, more: Buffer): Buffer {
  const out = join_(d, more)
  const iloc = d.indexOf('iloc')
  const list = d.subarray(iloc, iloc - 4 + d.readUInt32BE(iloc - 4))
  const mdat = d.lastIndexOf('mdat') - 4
  // A place, a count of 1, a place after the first one, and a length.
  for (let at = 0; at + 14 <= list.length; at++) {
    const len = list.readUInt32BE(at + 10)
    if (list.readUInt16BE(at + 4) === 1 && list.readUInt32BE(at) + list.readUInt32BE(at + 6) + len === d.length) {
      out.writeUInt32BE(len + more.length, iloc + at + 10)
      out.writeUInt32BE(d.readUInt32BE(mdat) + more.length, mdat)
      return out
    }
  }
  throw new Error('No item ends the file')
}

export function hostile(): Record<string, Buffer> {
  const out: Record<string, Buffer> = {}
  for (const [what, p] of Object.entries(profiles())) out[`profile.png: ${what}`] = png(profiled(p))
  const pixels = deflateSync(Buffer.from([0, 9, 9, 9]))
  const head = png().subarray(0, 33)
  const end = chunk('IEND', Buffer.alloc(0))
  Object.assign(out, {
    'a.png: frames without an animation': png(chunk('fdAT', join_(u32(0), NAME))),
    'a.png: a frame that is too short': png(
      chunk('acTL', join_(u32(2), u32(0))),
      chunk('fcTL', join_(NAME, NAME, NAME, u16(0))),
    ),
    'a.png: a kind of chunk that does not exist': png(chunk('kiMb', NAME)),
    'a.png: behind the pixels': join_(head, chunk('IDAT', join_(pixels, NAME)), end),
    'a.png: behind the pixels, in a chunk of its own': join_(head, chunk('IDAT', pixels), chunk('IDAT', NAME), end),
    'a.png: more rows than there are': join_(head, chunk('IDAT', deflateSync(join_([0, 9, 9, 9], [0], NAME))), end),
    'a.png: a palette without a use': png(chunk('PLTE', join_(NAME, [0]))),
    'a.png: behind the file': join_(png(), NAME),
    'a.png: a checksum of the pixels': join_(
      head,
      chunk('IDAT', join_(pixels.subarray(0, -4), NAME.subarray(0, 4))),
      end,
    ),
    'a.png: the size of pixels': png(chunk('pHYs', join_(NAME, [1]))),
    'a.png: a source type that does not exist': png(
      chunk(
        'iTXt',
        join_(
          "XML:com.adobe.xmp\0\0\0\0\0<x:xmpmeta xmlns:x='adobe:ns:meta/'><rdf:RDF xmlns:rdf='http://www.w3.org/1999/02/22-rdf-syntax-ns#'><rdf:Description xmlns:Iptc4xmpExt='http://iptc.org/std/Iptc4xmpExt/2008-02-29/'><Iptc4xmpExt:DigitalSourceType>http://cv.iptc.org/newscodes/digitalsourcetype/",
          NAME,
          '</Iptc4xmpExt:DigitalSourceType></rdf:Description></rdf:RDF></x:xmpmeta>',
        ),
      ),
    ),
  })

  const jpg = fixture('baseline.jpg')
  const plain = fixture('grey.jpg')
  const scan = jpg.indexOf(Buffer.from([0xff, 0xda]))
  const tables = join_(
    [0x13],
    Array.from({ length: 16 }, (_, i) => (i === 7 ? 8 : 0)),
    NAME,
  )
  Object.assign(out, {
    'a.jpg: a comment': insert(jpg, 2, segment(0xfe, NAME)),
    'a.jpg: a segment of a program': insert(jpg, 2, segment(0xeb, NAME)),
    'a.jpg: between segments': insert(jpg, scan, NAME),
    'a.jpg: behind the end of a segment': insert(jpg, scan, segment(0xdd, join_(u16(0), NAME))),
    'a.jpg: a Huffman table without a use': insert(jpg, scan, segment(0xc4, tables)),
    'a.jpg: a table of quantisation without a use': insert(
      jpg,
      scan,
      segment(0xdb, join_([3], ...Array(8).fill(NAME))),
    ),
    'a.jpg: settings for arithmetic coding': insert(jpg, scan, segment(0xcc, NAME)),
    'a.jpg: behind the last pixel': insert(plain, plain.length - 2, NAME),
    'a.jpg: behind the picture': join_(jpg, NAME),
    'a.jpg: a second picture': join_(jpg, insert(plain, 2, segment(0xfe, NAME))),
    "a.jpg: Adobe's note": insert(plain, 2, segment(0xee, join_('Adobe', NAME.subarray(0, 6), [1], NAME))),
  })

  const gif = fixture('grey.gif')
  const last = gif.length - 1
  Object.assign(out, {
    'a.gif: a comment': insert(gif, last, [0x21, 0xfe, 8], NAME, [0]),
    'a.gif: a program': insert(gif, last, [0x21, 0xff, 11], NAME, 'abc', [8], NAME, [0]),
    'a.gif: an extension of an unknown kind': insert(gif, last, [0x21, 0x77, 8], NAME, [0]),
    'a.gif: behind the last pixel': insert(gif, last - 1, [8], NAME),
    'a.gif: behind the picture': join_(gif, NAME),
    'a.gif: how often it repeats': insert(gif, last, [0x21, 0xff, 11], 'NETSCAPE2.0', [3, 1, 0, 0, 8], NAME, [0]),
  })

  const webp = fixture('exact.webp')
  const moving = fixture('moving.webp')
  const some = (kind: string) => join_(kind, le32(8), NAME)
  Object.assign(out, {
    'a.webp: EXIF': riff(webp, some('EXIF')),
    'a.webp: a chunk of an unknown kind': riff(webp, some('KIMB')),
    'a.webp: behind the file': join_(webp, NAME),
    // Twice, so that a chunk keeps an even size.
    'a.webp: behind the last pixel, without losses': behindChunk(webp, 'VP8L', join_(NAME, NAME)),
    'a.webp: behind the last pixel': behindChunk(fixture('clear.webp'), 'VP8 ', join_(NAME, NAME)),
    'a.webp: behind what is see-through': behindChunk(fixture('clear.webp'), 'ALPH', join_(NAME, NAME)),
    'a.webp: behind an animation': riff(moving, some('XMP ')),
  })

  const jxl = fixture('boxes.jxl')
  Object.assign(out, {
    'a.jxl: a box of an unknown kind': join_(jxl, box('kimb', NAME)),
    'a.jxl: XMP': join_(jxl, box('xml ', NAME)),
    'a.jxl: behind the last frame': (() => {
      const at = jxl.indexOf('jxlc') - 4
      const len = jxl.readUInt32BE(at)
      const out = insert(jxl, at + len, NAME)
      out.writeUInt32BE(len + NAME.length, at)
      return out
    })(),
    'a.jxl: data of a JPEG': join_(jxl, box('jbrd', NAME)),
  })

  for (const name of ['clear.heic', 'clear.avif']) {
    const d = fixture(name)
    for (const count of [0, 1, 2, 0xffffffff])
      out[`${name}: a group with a count of ${count}`] = inMeta(
        d,
        box('grpl', box('altr', u32(0), u32(1), u32(count), NAME)),
      )
    // A note of an encoder, and a part of an unknown kind.
    const notes = name.endsWith('.heic')
      ? [join_(u32(12), [0x4e, 1, 5, 8], NAME), join_(u32(10), [0x7e, 1], NAME)]
      : [join_([0x2a, 9, 4], NAME), join_([0x4a, 8], NAME)]
    notes.forEach((note, i) => {
      out[`${name}: a note behind the pixels, ${i + 1}`] = inPicture(d, note)
    })
    out[`${name}: a box of an unknown kind`] = inMeta(d, box('kimb', NAME))
    out[`${name}: a second handler`] = inMeta(d, box('hdlr', u32(0), u32(0), 'pict', Buffer.alloc(12), NAME, '\0'))
    out[`${name}: paths of other files`] = inMeta(
      d,
      box('dinf', box('dref', u32(0), u32(1), box('url ', u32(0), NAME))),
    )
    out[`${name}: free space`] = join_(d, box('free', NAME))
    out[`${name}: more data`] = join_(d, box('mdat', NAME))
  }

  const tif = fixture('tiles.tif')
  Object.assign(out, {
    'a.tif: behind the file': join_(tif, NAME),
    'a.tif: what no field points to': (() => {
      const all = join_(tif.subarray(0, 8), NAME, tif.subarray(8))
      return all
    })(),
  })
  return out
}

/** Small files that ask for much work. */
export function slow(): Record<string, Buffer> {
  const words = word(Buffer.alloc(1 << 20, 'copyright '))
  const curve = join_('curv\0\0\0\0', u32(500_000), Buffer.alloc(1_000_000))
  const same = (name: string, d: Buffer, count: number) =>
    png(
      profiled(
        profile(
          Array.from({ length: count }, (_, i) => [name, 0, d.length - i] as Tag),
          d,
        ),
      ),
    )
  return {
    'slow.png: 200 fields that share a long text': same('cprt', words, 200),
    'slow.png: 200 descriptions that share a long text': same('desc', words, 200),
    'slow.png: 200 curves in the same place': same('rTRC', curve, 200),
  }
}
