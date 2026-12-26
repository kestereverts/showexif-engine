/**
 * Tries to get a name through a clean copy, with the WebAssembly:
 *
 * 1. Writes it over every place of small files of every format, one after the other.
 * 2. Hides it in files with structures that no honest program writes: `leaks/hostile.ts`.
 * 3. Reads the files with which reviewers got a text through.
 * 4. Gives it small files that ask for much work.
 *
 * The name may only be where `leaks/places.ts` finds room for free bytes, such as the coded pixels. Needs `pnpm build`.
 */
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { inflateSync } from 'node:zlib'
import { fixture, hostile, NAME, slow } from './leaks/hostile.ts'
import { places } from './leaks/places.ts'
import { load } from './load.ts'

const root = join(import.meta.dirname, '..')
const engine = await load()
const clean = (d: Buffer, name: string): Buffer | null => {
  try {
    return Buffer.from(engine.clean(new Uint8Array(d), name))
  } catch (error) {
    // A crash is no refusal.
    if ((error as Error).cause) throw error
    return null
  }
}
const problems: string[] = []
const unread = new Set<string>()

/** A copy that `places.ts` can't read has no place that is free for a reason. */
function freeIn(copy: Buffer) {
  try {
    return places(copy)
  } catch (error) {
    unread.add(String(error))
    return []
  }
}
/** A text as it can be in a file: with a byte for each letter, or as numbers of two or four bytes. */
const ways = (name: Buffer) => [
  name,
  Buffer.from([...name].flatMap((b) => [0, b])),
  Buffer.from([...name].flatMap((b) => [b, 0])),
  Buffer.from([...name].flatMap((b) => [0, 0, 0, b])),
]
/**
 * The same data without its first bits, for formats that count in bits. In JPEG XL the lowest bit of a byte comes first, in
 * HEVC and AV1 the highest.
 */
const shifted = (d: Buffer, bits: number, lowFirst: boolean) => {
  const out = Buffer.alloc(d.length)
  for (let i = 0; i < d.length; i++) {
    const [now, next] = [d[i] as number, d[i + 1] ?? 0]
    out[i] = lowFirst ? (now >> bits) | (next << (8 - bits)) : (now << bits) | (next >> (8 - bits))
  }
  return out
}
const isJxl = (d: Buffer) => d.toString('latin1', 4, 8) === 'JXL '
const isHeif = (d: Buffer) => d.toString('latin1', 4, 8) === 'ftyp'
/** Where the name is in a copy, without the places that have room for free bytes. Also looks into packed profiles. */
function found(copy: Buffer, name = NAME, mayBeFree = true): string[] {
  const out: string[] = []
  const shifts = isJxl(copy) || isHeif(copy) ? [0, 1, 2, 3, 4, 5, 6, 7] : [0]
  let free: ReturnType<typeof places> | undefined
  for (const bits of shifts) {
    const d = bits ? shifted(copy, bits, isJxl(copy)) : copy
    for (const it of ways(name))
      for (let at = d.indexOf(it); at >= 0; at = d.indexOf(it, at + 1)) {
        free ??= mayBeFree ? freeIn(copy) : []
        if (!free.some((p) => at >= p.from && at + it.length <= p.to)) out.push(`at ${at} of ${copy.length}`)
      }
  }
  const packed = copy.indexOf('iCCP')
  if (packed > 0) {
    const profile = inflateSync(copy.subarray(copy.indexOf(0, packed + 4) + 2))
    if (ways(name).some((it) => profile.includes(it))) out.push('in the profile')
  }
  return out
}

// ---- 1. Every place

const files = readdirSync(join(root, 'tests/copies')).filter((f) => /\.\w+$/.test(f) && !f.endsWith('.icc'))
let tried = 0
let refused = 0
const why = new Map<string, number>()
for (const f of files) {
  const d = fixture(f)
  const plain = clean(d, f)
  if (!plain) {
    problems.push(`${f} has no copy`)
    continue
  }
  // What the files say about someone.
  for (const s of ['Someone', 'Delft', 'SERIAL', 'comment', 'AliceDoe']) {
    const name = Buffer.from(s)
    for (const x of found(plain, name, false)) problems.push(`${f}: "${s}" ${x}`)
  }
  const wrong: number[] = []
  for (let at = 0; at + NAME.length <= d.length; at++) {
    const other = Buffer.from(d)
    NAME.copy(other, at)
    const copy = clean(other, f)
    tried++
    if (!copy) refused++
    else {
      if (found(copy).length) wrong.push(at)
      else if (copy.includes(NAME)) {
        const it = copy.indexOf(NAME)
        const reason = freeIn(copy).find((p) => it >= p.from && it < p.to)?.why ?? ''
        why.set(reason, (why.get(reason) ?? 0) + 1)
      }
    }
  }
  if (wrong.length)
    problems.push(`${f}: gets through from ${wrong.length} places, such as ${wrong.slice(0, 5).join(', ')}`)
}

// ---- 2. Structures

const structures = Object.entries(hostile())
let none = 0
for (const [what, d] of structures) {
  const copy = clean(d, what.split(':')[0] as string)
  if (!copy) none++
  // Here the name is never a part of the picture, so it may not even be among the pixels.
  else for (const x of found(copy, NAME, false)) problems.push(`${what}: ${x}`)
}

// ---- 3. Files that reviewers made, whose text once got through

const TEXTS =
  'kimberly,Kimberl,Alice Doe,London,Wilson,Alexis,abbott,Deirdre,26-12-24,F2LX8K7Q,4.8951,Delft,Kimberly Mi,Miller,2026-12-24,1 Main,52.37'.split(
    ',',
  )
const made = readdirSync(join(root, 'tests/copies/found'))
for (const f of made) {
  const copy = clean(fixture(`found/${f}`), f)
  if (copy)
    for (const s of TEXTS) for (const x of found(copy, Buffer.from(s), false)) problems.push(`found/${f}: "${s}" ${x}`)
}

// ---- 4. Time

for (const [what, d] of Object.entries(slow())) {
  const start = performance.now()
  clean(d, what.split(':')[0] as string)
  const took = performance.now() - start
  if (took > 500) problems.push(`${what}: takes ${took.toFixed(0)} ms for ${d.length} bytes`)
}

console.log(
  `${files.length} files, ${tried} places tried (${refused} refused), ${structures.length} hostile files (${none} refused), and ${made.length} of reviewers`,
)
for (const [reason, n] of why) console.log(`  stays ${n} times in ${reason}`)
for (const it of unread) problems.push(`A copy can't be read: ${it}`)
console.log(problems.length ? `${problems.length} problems:` : 'No name got through anywhere else')
for (const p of problems.slice(0, 60)) console.log(`  ${p}`)
process.exitCode = problems.length ? 1 : 0
