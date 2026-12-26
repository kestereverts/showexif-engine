//! Compares what the engine reads from small files made for this with what ExifTool 13.70 says of them. The files take the
//! branches that photos rarely do: odd segments of JPEG files, trailers of phones, and damaged PNG, GIF, WebP, BMP, icon
//! and Photoshop files. `perl/jpeg.tsv` has the name of each file, a tag, and what ExifTool said of it.
use showexif_engine::{TABLES, engine};
use std::collections::BTreeMap;

/// The members of a JSON object, with their values as text.
fn members(json: &str) -> BTreeMap<String, String> {
    let mut out = BTreeMap::new();
    let b = json.as_bytes();
    let (mut start, mut depth, mut quoted, mut colon, mut i) = (1, 0, false, None, 0);
    while i < b.len() {
        match b[i] {
            b'\\' => i += 1,
            b'"' => quoted = !quoted,
            _ if quoted => {}
            b'{' | b'[' => depth += 1,
            b':' if depth == 1 && colon.is_none() => colon = Some(i),
            c @ (b'}' | b']' | b',') => {
                if depth == 1 {
                    if let Some(at) = colon.take() {
                        out.insert(json[start + 1..at - 1].to_string(), json[at + 1..i].to_string());
                    }
                    start = i + 1;
                }
                if c != b',' {
                    depth -= 1;
                }
            }
            _ => {}
        }
        i += 1;
    }
    out
}

#[test]
fn the_same_as_exiftool() {
    let folder = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/perl");
    let mut want: BTreeMap<&str, BTreeMap<String, String>> = BTreeMap::new();
    let said = std::fs::read_to_string(format!("{folder}/jpeg.tsv")).unwrap();
    for line in said.lines() {
        let [file, tag, value] = line.splitn(3, '\t').collect::<Vec<_>>()[..] else { panic!("{line}") };
        want.entry(file).or_default().insert(tag.into(), value.into());
    }
    let mut e = engine::Engine::new(TABLES);
    let mut wrong = 0;
    for (file, want) in &want {
        let d = std::fs::read(format!("{folder}/jpeg/{file}")).unwrap();
        let (back, json, _) = engine::read(e, &d, file.as_bytes(), None);
        e = back;
        let json = String::from_utf8(json).unwrap();
        let mut got = members(&json[1..json.len() - 1]);
        got.retain(|k, _| k != "SourceFile" && !k.starts_with("File:System:") && k != "ExifTool:ExifToolVersion");
        for tag in want.keys().chain(got.keys().filter(|k| !want.contains_key(*k))) {
            let (a, b) = (want.get(tag), got.get(tag));
            if a != b {
                wrong += 1;
                eprintln!("{file} {tag}\n  ExifTool: {a:?}\n  ours:     {b:?}");
            }
        }
    }
    assert!(want.len() > 150);
    assert_eq!(wrong, 0);
}

/// Cameras store a preview in FlashPix data behind 28 or 47 bytes of something else, in pieces or not.
#[test]
fn pictures_in_flashpix_data() {
    let picture = [b"\xff\xd8\xff\xdb".to_vec(), (0..60).collect()].concat();
    for file in ["nail", "preview", "too_long", "app4", "fuji_list"] {
        let name = format!("fpxr_{file}.jpg");
        let d = std::fs::read(format!("{}/tests/perl/jpeg/{name}", env!("CARGO_MANIFEST_DIR"))).unwrap();
        let (_, got) = engine::extract(engine::Engine::new(TABLES), &d, name.as_bytes(), b"PreviewImage");
        let want = if file == "too_long" { &picture[..3] } else { &picture[..] };
        assert_eq!(got, want, "{file}");
    }
}
