/**
 * Writes proofs/Invariants.antt of each crate from comments in its source, so that a loop's invariant stands beside the
 * loop. A comment is one or more of these lines, right above a loop:
 *
 *   // inv: .i ≤ length .d.now        what holds each time around. `.x` is the variable x as it is then.
 *   // size: length .d - .i           a number that gets smaller, so that the loop ends
 *
 * A function that calls itself, perhaps through others, has a parameter `depth` that gets smaller. If it is not that
 * alone, this comes above the function:
 *
 *   // depth: depth * 2 + 1
 *
 *   node invariants.ts [CRATE..]     all of them without names, but not `driver`, which proves nothing of its own
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const root = import.meta.dirname
const names = process.argv.slice(2)
const crates = (names.length ? names : readdirSync(root)).filter((c) => existsSync(join(root, c, 'src/lib.rt')))

const RESERVED = new Set([
  'open',
  'data',
  'record',
  'module',
  'package',
  'elim',
  'axiom',
  'abbrev',
  'unfold',
  'ruleset',
  'mutual',
])
const see = (t: string) => t.replace(/(^|[\s(])\.(?=[a-z_])/g, '$1now.')
/** The name of a local in AnTT, where some words are taken. */
const local = (t: string) => t.replace(/\.(open|data|record|module|package|elim|abbrev|mutual)\b/g, '.«$1»')

function functions(crate: string) {
  const out: {
    name: string
    module: string
    imports: Map<string, string>
    self: string
    args: string[]
    depth?: string
    loops: { name: string; inv?: string; size?: string }[]
  }[] = []
  const visit = (file: string, module: string) => {
    const text = readFileSync(file, 'utf8')
    const lines = text.split('\n')
    const imports = new Map<string, string>()
    for (const m of text.matchAll(/^(?:pub )?use (\w+)::([\s\S]*?);/gm))
      for (const name of (m[2] as string).matchAll(/\w+/g))
        imports.set(name[0], m[1] === 'crate' ? crate : (m[1] as string))
    let impl = ''
    /** A second `impl` of a type in a module has a number in its name. */
    const blocks = new Map<string, number>()
    let self = ''
    let notes: Record<string, string> = {}
    let last = ''
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i] as string
      const note = /^\s*\/\/ (inv|size|depth): (.*)$/.exec(line)
      if (note) {
        last = note[1] as string
        notes[last] = note[2] as string
        continue
      }
      const more = /^\s*\/\/ {3,}(\S.*)$/.exec(line)
      if (more && last) {
        notes[last] += ` ${more[1]}`
        continue
      }
      last = ''
      const block = /^impl(?:<[^>]*>)? (?:(\w+)(?:<[^>]*>)? for )?(\w+)(?:<([^>]*)>)? \{/.exec(line)
      if (block) {
        const [, trait, type, generic] = block
        const suffix = generic ? `-${generic.replace(/[' ]/g, '').replace(/,/g, '-')}` : ''
        self = type as string
        const header = `${trait ?? ''}:${type}`
        const turn = (blocks.get(header) ?? 0) + 1
        blocks.set(header, turn)
        impl = `${trait ? `impl-${trait}-for-` : 'impl-'}${type}${suffix}${turn > 1 ? `-${turn}` : ''}-`
      }
      if (/^\}/.test(line)) impl = ''
      const fn = /^\s*(?:pub(?:\([a-z]+\))? )?(?:const )?fn (\w+)/.exec(line)
      if (fn) {
        let signature = line
        for (let k = i + 1; !/[{;]\s*$|\)\s*->|\)$/.test(signature) && k < lines.length; k++) signature += lines[k]
        const inside = signature.slice(signature.indexOf('(', signature.indexOf(`fn ${fn[1]}`)) + 1)
        const args: string[] = []
        let level = 0
        let word = ''
        for (const c of inside) {
          if (c === ')' && level === 0) break
          if ('(<['.includes(c)) level++
          if (')>]'.includes(c)) level--
          if (c === ',' && level === 0) {
            args.push(word)
            word = ''
          } else word += c
        }
        if (word.trim()) args.push(word)
        const depth = notes.depth ?? (args.some((a) => a.trim() === 'depth: usize') ? 'depth' : undefined)
        out.push({
          name: `${module}${impl}${fn[1]}`,
          module,
          imports,
          self: impl && self,
          args: args.map((a) => a.trim()),
          loops: [],
          ...(depth ? { depth } : {}),
        })
        notes = {}
        continue
      }
      const loop = /^\s*'(\w+): (?:while|loop|for)\b/.exec(line)
      const each = /^\s*for (.*?) in /.exec(line)
      if (loop || each) {
        const f = out[out.length - 1]
        if (!f) throw new Error(`${file}:${i + 1}: a loop outside a function`)
        const variable = loop ? loop[1] : `loop-${/[a-z_]\w*/.exec((each as RegExpExecArray)[1] as string)?.[0] ?? '_'}`
        let name = variable as string
        for (let k = 2; f.loops.some((l) => l.name === name); k++) {
          if (loop) throw new Error(`${file}:${i + 1}: this function has another '${variable}`)
          name = `${variable}-${k}`
        }
        f.loops.push({ name, ...notes })
        notes = {}
      } else if (/^\s*(while|loop)\b/.test(line)) throw new Error(`${file}:${i + 1}: give this loop a label`)
      else if (line.trim() && !/^\s*(#\[|\/\/)/.test(line)) notes = {}
    }
    for (const m of text.matchAll(/^(?:pub )?mod (\w+);/gm)) {
      const base = file.replace(/\/(lib|main)\.rt$/, '').replace(/\.rt$/, '')
      visit(join(base, `${m[1]}.rt`), `${module}${m[1]}-`)
    }
  }
  const lib = join(root, crate, 'src/lib.rt')
  visit(existsSync(lib) ? lib : join(root, crate, 'src/main.rt'), '')
  return out
}

/** Where each struct and enum is: `parse-Parser` in the crate `regex`. */
const types: { crate: string; module: string; type: string }[] = []
for (const crate of readdirSync(root).filter((c) => existsSync(join(root, c, 'src/lib.rt')))) {
  const from = join(root, crate, 'src')
  for (const f of readdirSync(from, { recursive: true }) as string[]) {
    if (!f.endsWith('.rt')) continue
    const module = f
      .replace(/\.rt$/, '')
      .replace(/(^|\/)(lib|main|mod)$/, '')
      .replaceAll('/', '-')
    for (const m of readFileSync(join(from, f), 'utf8').matchAll(/^\s*(?:pub(?:\(\w+\))? )?(?:struct|enum) (\w+)/gm))
      types.push({ crate, module: module && `${module}-`, type: m[1] as string })
  }
}
/** What proofs call the type of a parameter. Null if it is one that they can work out by themselves. */
function typeOf(
  crate: string,
  module: string,
  imports: Map<string, string>,
  arg: string,
  self: string,
  uses: Map<string, Set<string>>,
): string | null {
  const written = /^(&(?:'\w+ )?(?:mut )?)?self$/.test(arg)
    ? `${/^&/.test(arg) ? arg.replace(/self$/, '') : ''}${self}`
    : arg.replace(/^.*?: */s, '')
  const m = /^(&(?:'\w+ )?(mut )?)?(.*)$/s.exec(written.trim()) as RegExpExecArray
  const add = (from: string, name: string) => {
    uses.set(from, (uses.get(from) ?? new Set()).add(name))
    return name
  }
  const value = (t: string): string | null => {
    const inner = /^Option<(.*)>$/.exec(t)?.[1]
    if (inner) {
      const x = whole(inner)
      return x && `(Option ${x})`
    }
    const list = /^\[(.*)\]$/.exec(t)?.[1] ?? /^Vec<(.*)>$/.exec(t)?.[1]
    if (list) {
      const x = whole(list)
      return x && `(List ${x})`
    }
    if (/^(u\d+|usize)$/.test(t)) return 'ℕ'
    if (/^(i\d+|isize)$/.test(t)) return 'ℤ'
    if (t === 'bool') return 'Bool'
    const name = t.replace(/<'\w+>$/, '').replace(/^.*::/, '')
    if (!/^\w+$/.test(name)) return null
    const from = imports.get(name) ?? crate
    const all = types.filter((x) => x.type === name && x.crate === from)
    const type = all.find((x) => x.module === module) ?? all.find((x) => x.module === '') ?? all[0]
    return type ? add(from, `${type.module}${type.type}-Value`) : null
  }
  const whole = (t: string): string | null => {
    const r = /^&(?:'\w+ )?(mut )?(.*)$/s.exec(t)
    if (!r) return value(t)
    if (/^\[/.test(r[2] as string)) {
      const x = whole((r[2] as string).slice(1, -1))
      return x && `(${add('core', r[1] ? 'slice-MutSlice-Value' : 'slice-RefSlice-Value')} ${x})`
    }
    const x = value(r[2] as string)
    return x && `(${r[1] ? 'MutValue' : 'RefValue'} ${x})`
  }
  return whole((m[1] ?? '') + m[3])
}

for (const crate of crates) {
  const all = functions(crate)
  const looping = all.filter((f) => f.loops.length)
  const lines = [
    '-- Written by invariants.ts, from the comments above the loops in src/. Do not edit.',
    'from RattleGenerated.Prelude use ThisTarget',
    'mod invariants ⦃this_target : ThisTarget⦄ where',
    '',
    'from RattleGenerated.Prelude use',
    '    Bool, List, None, Option, Some, [], bit_and, cond, drop, eqb, false, length, ltb, leb, max, min, not, pos, take, true,',
    '    ℕ, ℤ, ⊤, ◌%◌, ◌&&◌, ◌*◌, ◌++◌, ◌+◌, ◌+ℤ◌, ◌-◌, ◌-ℤ◌, ◌/◌, ◌<◌, ◌<ℤ◌, ◌>◌, ◌^◌, ◌||◌, ◌↔◌, ◌∷◌, ◌≡◌, ◌≢◌, ◌≤◌,',
    '    ◌≤ℤ◌, ◌≥◌, ◌⊎◌',
    'from native.List use get_elem?, replicate',
  ]
  if (existsSync(join(root, crate, 'specs/Lib.antt'))) lines.push(`use Rattle.${crate}.specs as specs`)
  if (looping.length)
    lines.push(`from Rattle.${crate}.crate.given use`, looping.map((f) => `    ${f.name}-given`).join(',\n'))
  const uses = new Map<string, Set<string>>()
  const sizes: string[] = []
  for (const f of all) {
    if (!f.depth) continue
    const names = f.args.map((a) =>
      a
        .replace(/^mut /, '')
        .replace(/:.*/s, '')
        .replace(/^&('\w+ )?(mut )?self$/, 'self')
        .trim(),
    )
    const used = names.map((n) => new RegExp(`\\b${n}\\b`).test(f.depth as string))
    const known = f.args.map((a, i) => (used[i] ? 'ℕ' : typeOf(crate, f.module, f.imports, a, f.self, uses)))
    const free = known.flatMap((k, i) => (k ? [] : [`A${i}`]))
    const levels = free.map((_, i) => `ℓ${i}`)
    sizes.push(
      '',
      `abbrev pub ${f.name}-size${levels.length ? ` {${levels.join(' ')}}` : ''} : ${free.map((k, i) => `{${k} : Type ℓ${i}} → `).join('')}${known.map((k, i) => k ?? `A${i}`).join(' → ')} → ℕ`,
      `${f.name}-size ${names.map((n, i) => (used[i] ? n : '_')).join(' ')} = ${f.depth}`,
    )
  }
  if (sizes.length) lines.push('from RattleOwnership.References use MutValue, RefValue')
  for (const [from, list] of uses) lines.push(`from Rattle.${from}.contracts use ${[...list].join(', ')}`)
  lines.push(...sizes)
  for (const f of looping) {
    lines.push(
      '',
      `abbrev pub ${f.name} {𝓁} : ${f.name}-given {𝓁, _}`,
      `${RESERVED.has(f.name) ? `«${f.name}»` : f.name} = record {`,
    )
    for (const l of f.loops) {
      lines.push(`  ${l.name} = λ now. ${l.inv ? local(see(l.inv)) : '⊤'};`)
      if (l.size) lines.push(`  ${l.name}-measure = λ now. ${local(see(l.size))};`)
    }
    lines.push('}')
  }
  writeFileSync(join(root, crate, 'proofs/Invariants.antt'), `${lines.join('\n')}\n`)
}
