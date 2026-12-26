//! What ExifTool 13.70 says of small files that take branches which no photo at hand takes. The files are made up, and
//! `perl/core.txt` has ExifTool's own output for each of them, with one tag on each line.
use showexif_engine::{TABLES, cities::Cities, engine};
use std::collections::BTreeSet;

fn folder() -> std::path::PathBuf {
    concat!(env!("CARGO_MANIFEST_DIR"), "/tests/perl").into()
}
/// The tags in the engine's JSON, as `"name":{..}`. Those about the file itself differ from place to place.
fn tags(json: &[u8]) -> BTreeSet<String> {
    let mut out = BTreeSet::new();
    let (mut level, mut quoted, mut skip, mut from) = (0, false, false, 0);
    for (i, &b) in json.iter().enumerate() {
        if skip {
            skip = false;
        } else if quoted {
            skip = b == b'\\';
            quoted = b != b'"';
        } else {
            match b {
                b'"' => quoted = true,
                b'{' | b'[' => level += 1,
                b'}' | b']' => level -= 1,
                _ => {}
            }
            // The tags are in an object in a list.
            if (b == b',' && level == 2) || (b == b'}' && level == 1) {
                let tag = String::from_utf8(json[from..i].to_vec()).unwrap();
                if !tag.starts_with("\"File:System:") && !tag.contains("ExifToolVersion") && from > 0 {
                    out.insert(tag);
                }
                from = i + 1;
            }
        }
    }
    out
}

#[test]
fn same_as_exiftool() {
    let text = std::fs::read_to_string(folder().join("core.txt")).unwrap();
    let cities = Cities::new(std::fs::read(concat!(env!("CARGO_MANIFEST_DIR"), "/data/cities.bin")).unwrap()).unwrap();
    let mut e = engine::Engine::new(TABLES);
    let mut wrong = vec![];
    for part in text.strip_prefix("# ").unwrap().split("\n# ") {
        let (name, rest) = part.split_once('\n').unwrap_or((part, ""));
        let want: BTreeSet<String> = rest.lines().map(str::to_string).collect();
        let file = std::fs::read(folder().join("core").join(name)).unwrap();
        let (back, json, _) = engine::read(e, &file, name.as_bytes(), Some(&cities));
        e = back;
        let got = tags(&json);
        for t in want.difference(&got) {
            wrong.push(format!("{name}: ExifTool has {t}"));
        }
        for t in got.difference(&want) {
            wrong.push(format!("{name}: only here {t}"));
        }
    }
    assert!(wrong.is_empty(), "{}", wrong.join("\n"));
}

/// Some files of the Sony A100 say that their thumbnail is 64 kB before the place where it is.
#[test]
fn thumbnail_of_a100() {
    let thumbnail = b"\xff\xd8\xff\xdbthumbnail\xff\xd9";
    let entry =
        |id: u16, kind: u16, count: usize, v: u32| [&id.to_le_bytes()[..], &kind.to_le_bytes(), &(count as u32).to_le_bytes(), &v.to_le_bytes()].concat();
    let texts = b"SONY\0\0DSLR-A100\0";
    let first = 8 + 2 + 2 * 12 + 4;
    let second = first + texts.len() as u32;
    let mut d = [&b"II*\0\x08\0\0\0\x02\0"[..], &entry(0x10f, 2, 5, first), &entry(0x110, 2, 10, first + 6), &second.to_le_bytes(), texts].concat();
    d.extend([&b"\x02\0"[..], &entry(0x201, 4, 1, 0x400), &entry(0x202, 4, thumbnail.len(), 0), &[0; 4]].concat());
    // The size stands in the entry itself.
    let size = d.len() - 4 - 8;
    d[size..size + 4].copy_from_slice(&1u32.to_le_bytes());
    d[size + 4..size + 8].copy_from_slice(&(thumbnail.len() as u32).to_le_bytes());
    d.resize(0x10400, 0);
    d.extend(thumbnail);
    let (_, found) = engine::extract(engine::Engine::new(TABLES), &d, b"a.arw", b"ThumbnailImage");
    assert_eq!(found, thumbnail);
}
