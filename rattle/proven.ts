/**
 * Keeps a record of what was proven, in PROVEN.json: the hash of all sources, contracts and proofs, that of the Rust made
 * from them, and with which compiler. So a change that wasn't proven can't go unnoticed.
 *
 *   node proven.ts             proves everything, compares the proven program with the Rust, and writes the record. Needs
 *                              what remote.sh needs
 *   node proven.ts --check     fails if anything isn't what the record says. Needs no compiler
 */
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'

const root = import.meta.dirname
const rust = join(root, '../src')
const record = join(root, 'PROVEN.json')

/** The hash of all files in a folder, with their names. */
function hash(folder: string, wanted: (path: string) => boolean): string {
  const files = readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((f) => f.isFile())
    .map((f) => relative(folder, join(f.parentPath, f.name)))
    .filter(wanted)
    .sort()
  const all = createHash('sha256')
  for (const f of files) {
    const d = readFileSync(join(folder, f))
    all.update(`${f}\0${d.length}\0`).update(d)
  }
  return all.digest('hex')
}
const state = () => ({
  sources: hash(root, (f) => /\.(rt|antt)$|BUILD\.bazel$|^toolchain\//.test(f)),
  rust: hash(rust, (f) => f.endsWith('.rs')),
  tables: createHash('sha256')
    .update(readFileSync(join(root, '../data/tables.bin')))
    .digest('hex'),
})
const run = (file: string, ...args: string[]) => execFileSync('node', [join(root, file), ...args], { stdio: 'inherit' })

if (process.argv[2] === '--check') {
  const was = JSON.parse(readFileSync(record, 'utf8'))
  const before = state()
  // The invariants that this writes have to be the same as they were.
  run('invariants.ts')
  run('to-rust.ts')
  const now = state()
  if (now.sources !== before.sources)
    throw new Error('The invariants in proofs/ are not those of the sources: run `node rattle/invariants.ts`')
  for (const [what, sum] of Object.entries(now))
    if (was[what] !== sum)
      throw new Error(`The ${what} changed since the last proof. Run \`node rattle/proven.ts\` where the compiler is`)
  console.log(`These are the sources that were proven on ${was.date}, and the Rust that was made from them`)
} else {
  run('invariants.ts')
  run('to-rust.ts')
  const before = state()
  const remote = (...args: string[]) =>
    execFileSync(join(root, 'remote.sh'), args, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'inherit'],
      maxBuffer: 1e9,
    })
  const verdict = remote('prove')
  if (!/^rattle-prove: driver: the verdict holds/m.test(verdict)) throw new Error(`There is no verdict:\n${verdict}`)
  run('answers.ts')
  if (JSON.stringify(state()) !== JSON.stringify(before))
    throw new Error('The sources changed while they were being proven')
  const [compiler, program] = remote('about').trim().split('\n')
  const date = new Date().toISOString().slice(0, 10)
  const commit = readFileSync(join(root, 'toolchain/COMMIT'), 'utf8').trim()
  writeFileSync(record, `${JSON.stringify({ date, ...before, commit, compiler, program }, null, 2)}\n`)
  console.log('Proven, and written down in PROVEN.json')
}
