import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'

const rattle = join(import.meta.dirname, '../../rattle')
const sources = (crate: string) =>
  readdirSync(join(rattle, crate, 'src')).map(
    (f) => [`${crate}/${f}`, readFileSync(join(rattle, crate, 'src', f), 'utf8')] as const,
  )

/** Formats that say themselves that a number starts anew or stays at its limit. None of these is a place or a size. */
const DEFINED = [
  // JPEG XL: how often a symbol occurs, and a profile as differences between bytes.
  'let most = shift.saturating_sub(12u32.checked_sub(n)? / 2);',
  'out.push(n.wrapping_add(guess));',
  '1 => a.wrapping_mul(2).wrapping_sub(b),',
  '_ => a.wrapping_sub(b).wrapping_mul(3).wrapping_add(c),',
  'out.push(n.wrapping_add((guess >> shift & 0xff) as u8));',
  // WebP: where a colour is in the list of earlier ones, and the arithmetic of coded choices and of colours.
  'if bits == 0 { 0 } else { (colour.wrapping_mul(0x1e35_a7bd) >> (32 - bits)) as usize }',
  'let below = self.n.saturating_sub(8) % 64;',
  'let split = 1 + (self.range % 256).wrapping_sub(1).wrapping_mul(no as u32) % 0x1_0000 / 256;',
  'self.value = self.value.wrapping_sub(limit);',
  'self.range.wrapping_sub(split) % 256',
  'self.low = self.low.wrapping_add(split);',
  '(a & 0xff00_ff00).wrapping_add(b & 0xff00_ff00) & 0xff00_ff00 | (a & 0xff_00ff).wrapping_add(b & 0xff_00ff) & 0xff_00ff',
  '(((a ^ b) & 0xfefe_fefe) / 2).wrapping_add(a & b)',
]

test('clean copies never go on with a place or size that did not fit', () => {
  // A sum that silently stays below its limit once let a name through: what should have been wiped was not.
  for (const [name, text] of [...sources('copies'), ...sources('profile')]) {
    const lines = text.split('\n').map((line) => line.trim())
    expect(
      lines.filter((line) => /\b(?:saturating|wrapping)_\w+/.test(line) && !DEFINED.includes(line)),
      name,
    ).toEqual([])
  }
})
test('nothing in the proofs is only assumed', () => {
  const crates = readdirSync(rattle, { withFileTypes: true }).filter((d) => d.isDirectory() && d.name !== 'toolchain')
  for (const { name } of crates)
    for (const f of readdirSync(join(rattle, name), { recursive: true, withFileTypes: true }).filter((f) =>
      /\.(rt|antt)$/.test(f.name),
    )) {
      const text = readFileSync(join(f.parentPath, f.name), 'utf8')
      expect(
        text.match(/\bunproved\b|\baxioms?\b|#\[partial\]|#!\[targets/g) ?? [],
        join(f.parentPath, f.name),
      ).toEqual([])
    }
})
