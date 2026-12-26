/**
 * Derives the Rust engine from the proven Rattle: every crate here becomes a module of ../src. It only takes things
 * away or renames them, so that what was proven is what runs:
 *
 * - contracts, ghost code, invariants and the marks for them go, and so do labels of loops that nothing refers to
 * - a float whose NaN has no bits (MaybeNan<f64>) is an f64, and `n.cast()` is `n as _`
 * - `Drop` is no trait to derive or to ask for
 * - another crate's items are in a module of this crate
 *
 *   node to-rust.ts                  every build does this first, so that Rust is not in the repository
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'

const root = import.meta.dirname
const crates = readdirSync(root).filter((c) => existsSync(join(root, c, 'src/lib.rt')))

/** Where the group that opens at `at` ends. Skips strings, characters and comments of Rust. */
function closing(t: string, at: number): number {
  let level = 0
  for (let i = at; i < t.length; i++) {
    const c = t[i] as string
    if (c === '{') level++
    else if (c === '}' && --level === 0) return i
  }
  throw new Error(`no end for ${t.slice(at, at + 60)}`)
}
/** Comments, strings and characters. */
const LITERALS = /\/\/[^\n]*|b?"(?:\\[\s\S]|[^"\\])*"|b?'(?:\\x..|\\u\{\w+\}|\\.|[^'\\\n])'/g
/** Blanks out strings, characters and comments, so that words in them aren't taken for code. */
function blank(t: string): string {
  return t.replace(LITERALS, (m) => m.replace(/[^\n]/g, '\u0001'))
}

/**
 * Puts a mark in place of every string, character and comment, which nothing below may change, and gives a function that
 * puts them back. Comments of proofs are gone by then.
 */
function protect(t: string): [string, (t: string) => string] {
  const kept: string[] = []
  const marked = t.replace(LITERALS, (m) => {
    kept.push(m)
    return `«${kept.length - 1}»`
  })
  return [marked, (t) => t.replace(/«(\d+)»/g, (_, n) => kept[Number(n)] as string)]
}

export function translate(source: string, crate: string): string {
  let t = source
  const cut = (pattern: RegExp, whole = false) => {
    for (;;) {
      const m = pattern.exec(blank(t))
      if (!m) return
      const open = m.index + m[0].length - 1
      let end = closing(t, open) + 1
      if (whole) while (/[,;]/.test(t[end] ?? '')) end++
      t = t.slice(0, m.index) + t.slice(end)
    }
  }
  cut(/\bghost \{/, true)
  cut(/\bprove! \{/, true)
  cut(/\bghost \w+: \{/, true)
  cut(/\b(?:requires|ensures|total_if|panics_only_if|spec)(?: [a-z_]\w*)? \{/)
  t = t.replace(/^\s*\/\/ (?:inv|size|depth): .*\n(?:\s*\/\/ {3,}\S.*\n)*/gm, '')
  const [marked, restore] = protect(t)
  t = marked
  t = t.replace(/^#!\[(?:total|never_panics)\]\n/gm, '').replace(/^\s*#\[(?:total|partial|never_panics)\]\n/gm, '')
  t = t.replace(/^(\s*)#\[derive\(([^)]*)\)\]\n/gm, (_, pad, list: string) => {
    const kept = list
      .split(',')
      .map((x) => x.trim())
      .filter((x) => x !== 'Drop')
    return kept.length ? `${pad}#[derive(${kept.join(', ')})]\n` : ''
  })
  t = t.replace(/<(\w+): Drop>/g, '<$1>')
  t = t.replace(/^use std::num::(?:MaybeNan|casts::FloatCast);\n/gm, '')
  t = t
    .replace(/MaybeNan<(f64|f32)>/g, '$1')
    .replace(/MaybeNan::<f\d\d>::new\(/g, '(')
    .replace(/\bF::new\(/g, '(')
  t = t.replace(/([\w:]*(?:\([\w:().]*\))?)\.cast\(\)/g, '($1 as _)')
  const code = blank(t)
  const labels = new Set([...code.matchAll(/\b(?:break|continue) '(\w+)/g)].map((m) => m[1]))
  t = t.replace(/^(\s*)'(\w+): (?=while|loop|for)/gm, (m, pad, name) => (labels.has(name) ? m : pad))
  t = t.replace(/\bcrate::/g, `crate::${crate}::`)
  for (const other of crates)
    if (other !== crate) t = t.replace(new RegExp(`(?<![\\w:])${other}::`, 'g'), `crate::${other}::`)
  return restore(t)
}

function run() {
  const target = join(root, '../src')
  const files = new Map<string, string>()
  for (const crate of crates) {
    const from = join(root, crate, 'src')
    for (const f of readdirSync(from, { recursive: true, withFileTypes: true }).filter((f) => f.isFile())) {
      const path = relative(from, join(f.parentPath, f.name))
      const text = translate(readFileSync(join(from, path), 'utf8'), crate)
      const to = path === 'lib.rt' ? `${crate}/mod.rs` : `${crate}/${path.replace(/\.rt$/, '.rs')}`
      files.set(to, `// Derived from rattle/${crate}/src/${path} by to-rust.ts. Do not edit.\n${text}`)
    }
  }
  for (const crate of crates) rmSync(join(target, crate), { recursive: true, force: true })
  for (const [path, text] of files) {
    mkdirSync(dirname(join(target, path)), { recursive: true })
    writeFileSync(join(target, path), text)
  }
  const paths = [...files.keys()].map((f) => join(target, f))
  // In this folder, so that it is the version that rust-toolchain.toml names.
  execFileSync('rustfmt', ['--edition', '2024', '--config-path', join(root, '../rustfmt.toml'), ...paths], {
    cwd: root,
    stdio: 'inherit',
  })
  console.log(`${files.size} files of Rust`)
}
if (process.argv[1] === import.meta.filename) run()
