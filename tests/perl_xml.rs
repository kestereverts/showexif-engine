//! What ExifTool 13.70 says of small files that take the rare branches of its XMP.pm, PLIST.pm, QuickTime.pm, Mini.pm,
//! Jpeg2000.pm, CBOR.pm and JSON.pm. The files are in `perl/xml`. `perl/xml.tsv` has the result of each: it was only
//! written down after all of its tags were the same as those of ExifTool.
use std::path::Path;

use showexif_engine::{TABLES, engine};

fn read(d: &[u8], name: &str) -> String {
    let (_, json, _) = engine::read(engine::Engine::new(TABLES), d, name.as_bytes(), None);
    String::from_utf8_lossy(&json).into_owned()
}
/// The JSON without the version of ExifTool.
fn tags(json: &str) -> String {
    let Some(from) = json.find("\"ExifTool:ExifToolVersion\":{") else { return json.into() };
    let end = from + json[from..].find("},").unwrap() + 2;
    format!("{}{}", &json[..from], &json[end..])
}

#[test]
fn files_give_what_exiftool_says() {
    let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/perl");
    let wanted = String::from_utf8_lossy(&std::fs::read(dir.join("xml.tsv")).unwrap()).into_owned();
    let mut count = 0;
    let mut wrong = vec![];
    for line in wanted.lines() {
        let (name, want) = line.split_once('\t').unwrap();
        let got = tags(&read(&std::fs::read(dir.join("xml").join(name)).unwrap(), name));
        if got.trim_end() != want.trim_end() {
            wrong.push(format!("{name}\n  wanted {want}\n  got    {got}"));
        }
        count += 1;
    }
    assert!(wrong.is_empty(), "{}", wrong.join("\n"));
    assert!(count > 60, "{count} files");
}

fn packet(body: &str) -> Vec<u8> {
    format!("<x:xmpmeta xmlns:x=\"adobe:ns:meta/\"><rdf:RDF xmlns:rdf=\"http://www.w3.org/1999/02/22-rdf-syntax-ns#\"><rdf:Description xmlns:q=\"urn:q\">{body}</rdf:Description></rdf:RDF></x:xmpmeta>").into_bytes()
}
/// A long value of an unknown tag makes all values of that tag binary, also those before it. What counts is its length
/// after `&amp;` has become `&`.
#[test]
fn long_values_are_binary() {
    let long = "a".repeat(70_000);
    let json = read(&packet(&format!("<q:One>x</q:One><q:One>{long}</q:One><q:Two>{}</q:Two>", "&amp;".repeat(20_000))), "a.xmp");
    assert!(json.contains("\"val\":\"(Binary data 1 bytes, use -b option to extract)\""), "{json:.900}");
    assert!(json.contains("\"val\":\"(Binary data 70000 bytes, use -b option to extract)\""));
    assert!(json.contains("&&&&&&&&"));
}
/// ExifTool doesn't read a known box of more than 32 MiB.
#[test]
fn large_boxes_are_skipped() {
    let mut d = b"\0\0\0\x18ftypheic\0\0\0\0mif1heic".to_vec();
    d.extend_from_slice(&((40u32 << 20) + 8).to_be_bytes());
    d.extend_from_slice(b"mpvd");
    d.resize(d.len() + (40 << 20), 0);
    let json = read(&d, "a.heic");
    assert!(json.contains("\"val\":\"[Minor] Skipping 'mpvd' atom > 32 MiB\""), "{json}");
    assert!(!json.contains("MotionPhotoVideo"));
}
