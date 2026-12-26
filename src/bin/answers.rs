// Part of showexif-engine, a port of parts of ExifTool 13.70, Copyright 2003-2026, Phil Harvey.
// Changed in December 2026: rewritten from Perl in Rust. This is not ExifTool itself. See LICENSE and NOTICE.md.
//! Answers the same questions as `../../rattle/driver`, with the Rust that was made from the same source. For
//! `rattle/answers.ts`.
use showexif_engine::{cities::Cities, engine, engine::Engine, pictures};
use std::io::{Read, Write, stdin, stdout};

fn message(input: &mut impl Read) -> Option<Vec<u8>> {
    let mut size = [0; 4];
    input.read_exact(&mut size).ok()?;
    let mut all = vec![0; u32::from_le_bytes(size) as usize];
    input.read_exact(&mut all).ok()?;
    Some(all)
}
fn main() {
    let (mut input, mut output) = (stdin().lock(), std::io::BufWriter::new(stdout().lock()));
    let tables: &'static [u8] = message(&mut input).unwrap().leak();
    let cities = Cities::new(message(&mut input).unwrap());
    let mut e = Engine::new(tables);
    while let Some(asked) = message(&mut input) {
        let end = asked.iter().position(|&b| b == 0).unwrap();
        let (name, file) = (&asked[1..end], &asked[end + 1..]);
        let answer = match asked[0] {
            b'r' => {
                let (back, json, _) = engine::read(e, file, name, cities.as_ref());
                e = back;
                json
            }
            b'c' => {
                let (back, copy) = engine::clean(e, file, name);
                e = back;
                copy.unwrap_or_else(|e| e)
            }
            b'x' => {
                let (back, picture) = engine::extract(e, file, name, b"PreviewImage");
                e = back;
                picture
            }
            _ => pictures::picture(file).unwrap_or_default(),
        };
        output.write_all(&(answer.len() as u32).to_le_bytes()).unwrap();
        output.write_all(&answer).unwrap();
    }
}
