/**
 * Finds out where a clean copy has room for free bytes, with a reason for each place. This reads the copy with code of its
 * own, that shares nothing with the engine: it is the second opinion on what a copy holds. Everything that isn't in one of
 * these places has to be fixed, or a number that can't spell a word.
 */
export interface Place {
  from: number
  to: number
  why: string
}
const PIXELS = 'coded pixels'
const COLOURS = 'colours that the pixels are numbers of'
const TABLE = 'a table that turns the colours of a device into others'
const TABLES = 'tables that the coded pixels need'

const text = (d: Buffer, at: number, n = 4) => d.toString('latin1', at, at + n)

/** Tables with a point for many colours, in the profile at `at`. */
export function inProfile(d: Buffer, at: number, size: number): Place[] {
  const out: Place[] = []
  for (let i = 0; i < d.readUInt32BE(at + 128); i++) {
    const e = at + 132 + 12 * i
    const [from, len] = [at + d.readUInt32BE(e + 4), d.readUInt32BE(e + 8)]
    if (from + len > at + size) throw new Error('A field of the profile lies outside of it')
    const kind = text(d, from)
    if (/^mft[12]$/.test(kind)) out.push({ from: from + 48, to: from + len, why: TABLE })
    if (/^m(AB|BA) $/.test(kind)) {
      const table = d.readUInt32BE(from + 24)
      if (table) out.push({ from: from + table + 20, to: from + len, why: TABLE })
    }
  }
  return out
}

function inPng(d: Buffer): Place[] {
  const out: Place[] = []
  for (let at = 8; at < d.length; ) {
    const [len, kind] = [d.readUInt32BE(at), text(d, at + 4)]
    const [from, to] = [at + 8, at + 8 + len]
    if (kind === 'IDAT') out.push({ from, to, why: PIXELS })
    if (kind === 'fdAT') out.push({ from: from + 4, to, why: PIXELS })
    if (/^(PLTE|tRNS|bKGD)$/.test(kind)) out.push({ from, to, why: COLOURS })
    // It is stored in blocks of 65535 bytes, so this only holds for the first one.
    if (kind === 'iCCP' && len < 60_000) out.push(...inProfile(d, from + 12, len - 16))
    at = to + 4
  }
  return out
}
function inGif(d: Buffer): Place[] {
  const out: Place[] = []
  const colours = (flags: number) => (flags & 0x80 ? 3 << ((flags & 7) + 1) : 0)
  const blocks = (at: number) => {
    while (d[at]) at += (d[at] as number) + 1
    return at + 1
  }
  let at = 13 + colours(d[10] as number)
  out.push({ from: 13, to: at, why: COLOURS })
  while (d[at] !== 0x3b) {
    if (d[at] === 0x21) at = blocks(at + 2)
    else {
      const from = at + 10
      const to = from + colours(d[at + 9] as number)
      out.push({ from, to, why: COLOURS })
      at = blocks(to + 1)
      out.push({ from: to + 1, to: at, why: PIXELS })
    }
  }
  return out
}
function inWebp(d: Buffer, start = 12, end = d.length): Place[] {
  const out: Place[] = []
  for (let at = start; at < end; ) {
    const [kind, len] = [text(d, at), d.readUInt32LE(at + 4)]
    const [from, to] = [at + 8, at + 8 + len]
    if (/^(VP8 |VP8L|ALPH)$/.test(kind)) out.push({ from, to, why: PIXELS })
    if (kind === 'ANMF') out.push(...inWebp(d, from + 16, to))
    if (kind === 'ICCP') out.push(...inProfile(d, from, len))
    at = to + (len & 1)
  }
  return out
}
function inJxl(d: Buffer): Place[] {
  const out: Place[] = []
  for (let at = 0; at < d.length; ) {
    const len = d.readUInt32BE(at)
    if (text(d, at + 4) === 'jxlc') out.push({ from: at + 8, to: at + len, why: PIXELS })
    at += len
  }
  return out
}
function inJpeg(d: Buffer, start = 0, end = d.length): Place[] {
  const out: Place[] = []
  let profile = 0
  for (let at = start + 2; at < end; ) {
    const mark = d[at + 1] as number
    if (mark === 0xd9) break
    const len = d.readUInt16BE(at + 2)
    const next = at + 2 + len
    if (mark === 0xdb || mark === 0xc4 || mark === 0xcc) out.push({ from: at + 4, to: next, why: TABLES })
    // A profile in one piece can be looked into. Larger ones have tables.
    if (mark === 0xe2 && profile++ === 0 && d[at + 17] === 1) out.push(...inProfile(d, at + 18, len - 16))
    else if (mark === 0xe2) out.push({ from: at + 18, to: next, why: TABLE })
    at = next
    if (mark !== 0xda) continue
    while (d[at] !== 0xff || d[at + 1] === 0 || ((d[at + 1] as number) & 0xf8) === 0xd0) at++
    out.push({ from: next, to: at, why: PIXELS })
  }
  return out
}
function inTiff(d: Buffer): Place[] {
  const out: Place[] = []
  const big = text(d, 0, 2) === 'MM'
  const n16 = (at: number) => (big ? d.readUInt16BE(at) : d.readUInt16LE(at))
  const n32 = (at: number) => (big ? d.readUInt32BE(at) : d.readUInt32LE(at))
  for (let ifd = n32(4); ifd; ifd = n32(ifd + 2 + 12 * n16(ifd))) {
    const field = new Map<number, { from: number; list: number[]; len: number }>()
    for (let i = 0; i < n16(ifd); i++) {
      const e = ifd + 2 + 12 * i
      const [kind, count] = [n16(e + 2), n32(e + 4)]
      const size = [0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8, 4][kind] ?? 0
      const from = size * count > 4 ? n32(e + 8) : e + 8
      const list =
        size === 2 || size === 4
          ? Array.from({ length: count }, (_, k) => (size === 2 ? n16(from + 2 * k) : n32(from + 4 * k)))
          : []
      field.set(n16(e), { from, list, len: size * count })
    }
    for (const [offsets, sizes] of [
      [273, 279],
      [324, 325],
    ] as const)
      field.get(offsets)?.list.forEach((from, i) => {
        const to = from + (field.get(sizes)?.list[i] ?? 0)
        if (field.get(259)?.list[0] === 7) out.push(...inJpeg(d, from, to))
        else out.push({ from, to, why: PIXELS })
      })
    const map = field.get(320)
    if (map) out.push({ from: map.from, to: map.from + map.len, why: COLOURS })
    const tables = field.get(347)
    if (tables) out.push({ from: tables.from, to: tables.from + tables.len, why: TABLES })
    const profile = field.get(34675)
    if (profile) out.push(...inProfile(d, profile.from, profile.len))
  }
  return out
}

/** The boxes in this part of a file. */
function* boxes(d: Buffer, from: number, to: number) {
  for (let at = from; at < to; ) {
    const len = d.readUInt32BE(at)
    if (len < 8) throw new Error('A box without a length')
    yield { kind: text(d, at + 4), from: at + 8, to: at + len }
    at += len
  }
}
function inHeif(d: Buffer): Place[] {
  const out: Place[] = []
  const meta = [...boxes(d, 0, d.length)].find((b) => b.kind === 'meta')
  if (!meta) throw new Error('No list of contents')
  const kinds = new Map<number, string>()
  for (const b of boxes(d, meta.from + 4, meta.to)) {
    if (b.kind === 'iinf')
      for (const e of boxes(d, b.from + 6, b.to)) kinds.set(d.readUInt16BE(e.from + 4), text(d, e.from + 8))
    if (b.kind === 'iprp')
      for (const c of boxes(d, b.from, b.to))
        if (c.kind === 'ipco')
          for (const p of boxes(d, c.from, c.to)) {
            if (p.kind === 'colr' && text(d, p.from) === 'prof')
              out.push(...inProfile(d, p.from + 4, p.to - p.from - 4))
          }
  }
  const iloc = [...boxes(d, meta.from + 4, meta.to)].find((b) => b.kind === 'iloc')
  if (!iloc) throw new Error('No places of contents')
  const idat = [...boxes(d, meta.from + 4, meta.to)].find((b) => b.kind === 'idat')
  const version = d[iloc.from] as number
  const sizes = d.readUInt16BE(iloc.from + 4)
  const [offset, length, base, index] = [sizes >> 12, (sizes >> 8) & 15, (sizes >> 4) & 15, version ? sizes & 15 : 0]
  let at = iloc.from + 6
  const take = (n: number) => {
    at += n
    return n ? Number(BigInt(`0x${d.toString('hex', at - n, at) || '0'}`)) : 0
  }
  const wide = version < 2 ? 2 : 4
  for (let left = take(wide); left > 0; left--) {
    const kind = kinds.get(take(wide)) ?? ''
    const method = version ? take(2) & 15 : 0
    take(2)
    const start = take(base) + (method === 1 ? (idat?.from ?? 0) : 0)
    for (let n = take(2); n > 0; n--) {
      take(index)
      const from = start + take(offset)
      const to = from + take(length)
      if (/^(hvc1|hev1|av01|avc1)$/.test(kind)) out.push({ from, to, why: PIXELS })
      if (kind === 'jpeg') out.push(...inJpeg(d, from, to))
    }
  }
  return out
}

/** All places with free bytes in a clean copy. */
export function places(d: Buffer): Place[] {
  if (d[0] === 0xff && d[1] === 0xd8) return inJpeg(d)
  if (text(d, 1, 3) === 'PNG') return inPng(d)
  if (text(d, 0, 3) === 'GIF') return inGif(d)
  if (text(d, 0) === 'RIFF') return inWebp(d)
  if (text(d, 4) === 'JXL ') return inJxl(d)
  if (/^(MM\0\*|II\*\0)$/.test(text(d, 0))) return inTiff(d)
  if (text(d, 4) === 'ftyp') return inHeif(d)
  throw new Error('No known format')
}
