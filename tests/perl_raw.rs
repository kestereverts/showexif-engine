//! What ExifTool 13.70 says of small RAW files that take branches which no photo at hand takes. The files are made up, and
//! `perl/raw.txt` has ExifTool's own output for each of them, with one tag on each line.
use showexif_engine::{TABLES, engine};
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
    let text = std::fs::read_to_string(folder().join("raw.txt")).unwrap();
    let mut e = engine::Engine::new(TABLES);
    let mut wrong = vec![];
    for part in text.trim_end().strip_prefix("# ").unwrap().split("\n# ") {
        let (name, rest) = part.split_once('\n').unwrap_or((part, ""));
        let want: BTreeSet<String> = rest.lines().map(str::to_string).collect();
        let file = std::fs::read(folder().join("raw").join(name)).unwrap();
        let (back, json, _) = engine::read(e, &file, name.as_bytes(), None);
        e = back;
        let got = tags(&json);
        wrong.extend(want.difference(&got).map(|t| format!("{name}: ExifTool has {t}")));
        wrong.extend(got.difference(&want).map(|t| format!("{name}: only here {t}")));
    }
    assert!(wrong.is_empty(), "{}", wrong.join("\n"));
}

/// The sizes are those of what ExifTool writes with `-b`.
#[test]
fn pictures() {
    let mut e = engine::Engine::new(TABLES);
    let all = [
        ("pana_jpeg.rw2", "JpgFromRaw", 115),
        ("raf_plain.raf", "PreviewImage", 115),
        ("x3f_2_2.x3f", "JpgFromRaw", 91),
        ("x3f_2_2.x3f", "PreviewImage", 29),
        ("dng_pano.dng", "JpgFromRaw", 115),
    ];
    for (name, tag, len) in all {
        let file = std::fs::read(folder().join("raw").join(name)).unwrap();
        let (back, picture) = engine::extract(e, &file, name.as_bytes(), tag.as_bytes());
        e = back;
        assert_eq!(picture.len(), len, "{name} {tag}");
        assert!(file.windows(len).any(|w| w == picture) && picture.starts_with(b"\xff\xd8"), "{name} {tag}");
    }
}

/// Directories that point to themselves or to each other don't take for ever, although some may be read more than once.
#[test]
fn loops_end() {
    let entry = |id: u16, count: u32, v: u32| [&id.to_le_bytes()[..], &4u16.to_le_bytes(), &count.to_le_bytes(), &v.to_le_bytes()].concat();
    // One directory whose ten subdirectories are all itself, and which is also the next in its chain.
    let mut d = [&b"II*\0\x08\0\0\0\x02\0"[..], &entry(0x100, 1, 9), &entry(0x14a, 10, 38), &8u32.to_le_bytes()].concat();
    for _ in 0..10 {
        d.extend(8u32.to_le_bytes());
    }
    let start = std::time::Instant::now();
    let (_, json, _) = engine::read(engine::Engine::new(TABLES), &d, b"a.tif", None);
    assert!(json.len() < 100_000 && start.elapsed().as_secs() < 5, "{} bytes, {:?}", json.len(), start.elapsed());
}
