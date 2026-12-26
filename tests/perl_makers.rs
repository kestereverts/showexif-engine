//! Makers' notes that no sample has: files made for these tests, and what ExifTool 13.70 says of each in `perl/makers.txt`.
use showexif_engine::{TABLES, engine};
use std::path::Path;

/// The members of the one object in `[{..}]`, each as it is written.
fn members(json: &str) -> Vec<(String, String)> {
    let b = json.as_bytes();
    let (mut depth, mut text, mut from, mut i) = (0, false, 2, 2);
    let mut out = vec![];
    let mut add = |m: &str| {
        if let Some((key, v)) = m.split_once("\":") {
            out.push((key.trim_start_matches('"').to_string(), v.to_string()));
        }
    };
    while i < b.len() {
        match b[i] {
            b'\\' if text => i += 1,
            b'"' => text = !text,
            b'{' | b'[' if !text => depth += 1,
            b'}' | b']' if !text => {
                if depth == 0 {
                    break;
                }
                depth -= 1;
            }
            b',' if !text && depth == 0 => {
                add(&json[from..i]);
                from = i + 1;
            }
            _ => {}
        }
        i += 1;
    }
    add(&json[from..i]);
    out
}
/// What depends on the file system, or is the same for all of these files.
fn is_left_out(key: &str) -> bool {
    key == "SourceFile" || key.starts_with("File:") || ["ExifTool:ExifToolVersion", "Composite:ImageSize", "Composite:Megapixels"].contains(&key)
}

#[test]
fn reads_makers_notes_as_exiftool_does() {
    let folder = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/perl");
    let expected = std::fs::read_to_string(folder.join("makers.txt")).unwrap();
    let mut e = engine::Engine::new(TABLES);
    let mut wrong = vec![];
    let mut files = 0;
    for part in expected.split("== ").skip(1) {
        let mut lines = part.lines();
        let name = lines.next().unwrap();
        let want: Vec<(String, String)> = lines.map(|l| l.split_once('\t').map(|(k, v)| (k.into(), v.into())).unwrap()).collect();
        let file = format!("makers_{name}.jpg");
        let data = std::fs::read(folder.join(&file)).unwrap();
        let (back, json, _) = engine::read(e, &data, file.as_bytes(), None);
        e = back;
        let got: Vec<_> = members(&String::from_utf8(json).unwrap()).into_iter().filter(|(k, _)| !is_left_out(k)).collect();
        wrong.extend(want.iter().filter(|x| !got.contains(x)).map(|x| format!("{name}: ExifTool says {x:?}")));
        wrong.extend(got.iter().filter(|x| !want.contains(x)).map(|x| format!("{name}: the engine says {x:?}")));
        files += 1;
    }
    assert!(files > 25, "only {files} files");
    assert!(wrong.is_empty(), "{}", wrong.join("\n"));
}
