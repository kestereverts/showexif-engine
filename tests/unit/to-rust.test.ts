import { expect, test } from 'vitest'
import { translate } from '../../rattle/to-rust.ts'

test('leaves text alone that looks like code', () => {
  const text = 'b"crate::example MaybeNan<f64> F::new( ghost { x } n.cast() \\" #[total]"'
  const rust = translate(`pub fn example() -> &'static [u8]\n    ensures { result ≡ [] }\n{\n    ${text}\n}\n`, 'base')
  expect(rust).toBe(`pub fn example() -> &'static [u8]\n    \n{\n    ${text}\n}\n`)
})
test('takes contracts and marks for proofs away, and names crates as modules', () => {
  const rust = translate(
    `#![total]\nuse crate::bytes::at;\n#[derive(Clone, Copy, Drop)]\nstruct A {\n    x: u8,\n    ghost small: { x < 8 },\n}\n// inv: .i ≤ 8\n// size: 8 - .i\n'turns: while i < 8 {\n}\nprofile::tidy('a');\n`,
    'base',
  )
  expect(rust).toBe(
    `use crate::base::bytes::at;\n#[derive(Clone, Copy)]\nstruct A {\n    x: u8,\n    \n}\nwhile i < 8 {\n}\ncrate::profile::tidy('a');\n`,
  )
})
