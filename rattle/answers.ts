/**
 * The proofs are about the Rattle, and what runs is the Rust that to-rust.ts makes of it. This asks both the same: the
 * program that was proven, and the Rust. About every file in the folders, and about damaged versions of them.
 *
 *   node answers.ts [FOLDER..]     needs what remote.sh needs, after `remote.sh prove`
 */
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const ROUNDS = 12
const root = join(import.meta.dirname, '..')
const named = process.argv.slice(2)
const folders = named.length ? named : ['tests/photos', '.cache/exiftool-13.70/t/images'].map((f) => join(root, f))

let seed = 7
/** A number below n. Always the same ones, so that a difference can be found again. */
function below(n: number): number {
  seed = (Math.imul(seed, 1_103_515_245) + 12_345) >>> 0
  return Math.floor((seed / 2 ** 32) * n)
}
function damaged(d: Buffer): Buffer {
  const out = Buffer.from(d)
  for (let i = 0; i <= below(8) && out.length; i++)
    out[below(below(4) ? Math.min(out.length, 8192) : out.length)] = [0, 1, 0x7f, 0x80, 0xff, below(256)][
      below(6)
    ] as number
  return below(7) ? out : out.subarray(0, below(out.length + 1))
}
const parts: Buffer[] = []
let count = 0
function add(...message: (Buffer | string)[]) {
  const all = Buffer.concat(message.map((m) => (typeof m === 'string' ? Buffer.from(m) : m)))
  const size = Buffer.alloc(4)
  size.writeUInt32LE(all.length)
  parts.push(size, all)
  count++
}
add(readFileSync(join(root, 'data/tables.bin')))
add(readFileSync(join(root, 'data/cities.bin')))
for (const folder of folders)
  for (const f of readdirSync(folder, { recursive: true, withFileTypes: true }).filter((f) => f.isFile())) {
    const d = readFileSync(join(f.parentPath, f.name))
    // Read it, copy it, and take pictures out of it.
    for (const what of 'rcxp') add(what, f.name, '\0', d)
    for (let i = 0; i < ROUNDS; i++) {
      const bad = damaged(d)
      for (const what of 'rc') add(what, f.name, '\0', bad)
    }
  }
const temporary = mkdtempSync(join(tmpdir(), 'answers-'))
const asked = join(temporary, 'asked.bin')
writeFileSync(asked, Buffer.concat(parts))
const options = { maxBuffer: 2 ** 32 }
const proven = execFileSync(join(import.meta.dirname, 'remote.sh'), ['answer', asked], options)
const cargo = ['run', '--release', '--quiet', '--manifest-path', join(root, 'Cargo.toml'), '--bin', 'answers']
const derived = execFileSync('cargo', cargo, { ...options, input: readFileSync(asked) })
rmSync(temporary, { recursive: true })
const sum = (d: Buffer) => createHash('sha256').update(d).digest('hex').slice(0, 16)
console.log(
  `${count - 2} questions. Proven program: ${proven.length} bytes, ${sum(proven)}. Rust: ${derived.length} bytes, ${sum(derived)}`,
)
if (!proven.equals(derived)) throw new Error('The Rust does not do the same as the program that was proven')
