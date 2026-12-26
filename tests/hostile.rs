//! Files that ask for as much work, memory or depth as they can. What the proofs don't cover is tested here: they say
//! that the engine ends and never crashes, but not how long it takes, or that the stack is large enough.

use std::time::Instant;

fn boxed(id: &[u8; 4], d: &[u8]) -> Vec<u8> {
    [&(d.len() as u32 + 8).to_be_bytes()[..], id, d].concat()
}
fn jp2(d: &[u8]) -> Vec<u8> {
    [b"\0\0\0\x0cjP  \x0d\x0a\x87\x0a", &boxed(b"ftyp", b"jp2 \0\0\0\0jp2 ")[..], d].concat()
}
fn heic(d: &[u8]) -> Vec<u8> {
    [&boxed(b"ftyp", b"heic\0\0\0\0mif1heic")[..], &boxed(b"meta", &[&[0; 4], d].concat())].concat()
}
/// A box with a description, and one other box in it.
fn jumb(id: &[u8; 4], d: &[u8]) -> Vec<u8> {
    let what = [&id[..], b"\x00\x11\x00\x10\x80\x00\x00\xaa\x00\x38\x9b\x71\x03a\0"].concat();
    jp2(&boxed(b"jumb", &[boxed(b"jumd", &what), boxed(id, d)].concat()))
}
fn xmp(d: &str) -> Vec<u8> {
    format!("<x:xmpmeta xmlns:x='adobe:ns:meta/'>{d}</x:xmpmeta>").into_bytes()
}
/// Boxes in boxes.
fn nested(id: &[u8; 4], times: usize) -> Vec<u8> {
    (0..times).flat_map(|i| [&((times - i) as u32 * 8).to_be_bytes()[..], id].concat()).collect()
}
/// Directories in directories: each has an entry that leads to the next.
fn directories(times: u32, tag: u16) -> Vec<u8> {
    let mut d = b"MM\0\x2a\0\0\0\x08".to_vec();
    for i in 0..times {
        let next = d.len() as u32 + 30;
        d.extend([0, 2, 1, 0, 0, 4, 0, 0, 0, 1]);
        d.extend(i.to_be_bytes());
        d.extend([&tag.to_be_bytes()[..], &[0, 4, 0, 0, 0, 1], &next.to_be_bytes(), &[0; 4]].concat());
    }
    d
}
/// A JPEG with a stream of FlashPix properties, in as many segments as it takes. Each property has its number and place,
/// and all share `values`, which starts at place 0 behind them.
fn flashpix(properties: &[(u32, u32)], values: &[u8]) -> Vec<u8> {
    let head = 8 + 8 * properties.len() as u32;
    let mut d = [&b"\xfe\xff"[..], &[0; 42], &48u32.to_le_bytes(), &1u32.to_le_bytes(), &(head - 8).div_ceil(8).to_le_bytes()].concat();
    for (tag, at) in properties {
        d.extend([tag.to_le_bytes(), (head + at).to_le_bytes()].concat());
    }
    d.extend(values);
    let segment = |b: &[u8]| [b"\xff\xe2", &(b.len() as u16 + 2).to_be_bytes()[..], b].concat();
    let name: Vec<u8> = "/\x05SummaryInformation\0".encode_utf16().flat_map(u16::to_le_bytes).collect();
    let mut out = b"\xff\xd8".to_vec();
    out.extend(segment(&[b"FPXR\0\0\x01\0\x01", &(d.len() as u32).to_be_bytes()[..], b"\0", &name].concat()));
    for (i, piece) in d.chunks(65_000).enumerate() {
        out.extend(segment(&[b"FPXR\0\0\x02\0\0", &(i as u32 * 65_000).to_be_bytes()[..], piece].concat()));
    }
    out.extend(b"\xff\xda\0\x02\xff\xd9");
    out
}

fn cases() -> Vec<(&'static str, &'static str, Vec<u8>)> {
    let numbered = |n: usize, f: &dyn Fn(usize) -> String| (0..n).map(f).collect::<String>();
    let mb = 1 << 20;
    let mut locations = b"\x02\0\0\0\x44\0\0\x20\0\0".to_vec();
    for i in (0..400_000u32).rev() {
        locations.extend(i.wrapping_mul(0x9e37_79b1).to_be_bytes());
        // How it is stored, in which file, how many extents, and one of them.
        locations.extend([0, 0, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1]);
    }
    let boxes: Vec<u8> = (0..200_000u32).flat_map(|i| boxed(&[b'a' + (i % 26) as u8, (i >> 16) as u8, (i >> 8) as u8, i as u8], b"")).collect();
    let list = |t: &str| format!("<plist version='1.0'>{t}</plist>").into_bytes();
    vec![
        ("elements in elements", "a.xmp", xmp(&("<a:b>".repeat(100_000) + "x" + &"</a:b>".repeat(100_000)))),
        ("attributes", "a.xmp", xmp(&format!("<a:b {}/>", numbered(120_000, &|i| format!("c:d{i}='1' "))))),
        ("a long word", "a.xmp", xmp(&format!("<a:b {}/>", "x".repeat(2_000_000)))),
        ("elements without an end", "a.xmp", xmp(&"<a ".repeat(500_000))),
        ("a long name", "a.xmp", xmp(&format!("<{0}>{1}</{0}>", "n".repeat(300_000), "<a:b>1</a:b>".repeat(60_000)))),
        ("many names", "a.xmp", xmp(&numbered(30_000, &|i| format!("<a:b xmlns:dc='urn:{i}'/>")))),
        ("many properties", "a.xmp", xmp(&numbered(60_000, &|i| format!("<a:t{i}>v</a:t{i}>")))),
        ("lists in lists of XML", "a.plist", list(&("<array>".repeat(100_000) + &"</array>".repeat(100_000)))),
        ("a colon in a list", "a.jp2", jumb(b"json", b"[:]")),
        ("empty structures in JSON", "a.jp2", jumb(b"json", &[b"{\"a\":[", &b"{},".repeat(mb)[..], b"]}"].concat())),
        ("lists in lists of JSON", "a.jp2", jumb(b"json", &b"[".repeat(3 * mb))),
        ("empty structures in CBOR", "a.jp2", jumb(b"cbor", &[b"\x9f", &b"\xa0".repeat(3 * mb)[..]].concat())),
        ("lists in lists of CBOR", "a.jp2", jumb(b"cbor", &b"\x81".repeat(3 * mb))),
        ("boxes in boxes", "a.jp2", jp2(&nested(b"jumb", 100_000))),
        ("many boxes", "a.heic", heic(&boxes)),
        ("many items", "a.heic", heic(&boxed(b"iloc", &locations))),
        ("directories in directories", "a.tif", directories(60_000, 0x8769)),
        ("the same directory", "a.tif", b"MM\0\x2a\0\0\0\x08\0\x01\x87\x69\0\x04\0\0\0\x01\0\0\0\x08\0\0\0\x08".to_vec()),
        ("properties that share a list", "a.jpg", {
            let list = [&0x1011u32.to_le_bytes()[..], &(mb as u32).to_le_bytes(), &vec![7; mb]].concat();
            flashpix(&(0..100_000).map(|i| (i + 2, 0)).collect::<Vec<_>>(), &list)
        }),
        ("properties that share a text", "a.jpg", {
            let text = [&30u32.to_le_bytes()[..], &(mb as u32).to_le_bytes(), &vec![b'x'; mb]].concat();
            flashpix(&(0..100_000).map(|i| (i + 2, 0)).collect::<Vec<_>>(), &text)
        }),
        ("values in values", "a.jpg", flashpix(&[(2, 0)], &12u32.to_le_bytes().repeat(mb))),
        ("lists in lists of values", "a.jpg", {
            flashpix(&[(2, 0)], &[0x100c_u32.to_le_bytes(), 0x7fff_ffffu32.to_le_bytes()].concat().repeat(mb / 2))
        }),
        ("empty values", "a.jpg", {
            flashpix(&[(2, 0)], &[&0x100c_u32.to_le_bytes()[..], &0x7fff_ffffu32.to_le_bytes(), &vec![0; 8 * mb]].concat())
        }),
        ("names for properties", "a.jpg", {
            let mut names = 400_000u32.to_le_bytes().to_vec();
            for i in 0..400_000u32 {
                let name = format!("n{}", i.wrapping_mul(0x9e37_79b1));
                names.extend([&i.to_le_bytes()[..], &(name.len() as u32).to_le_bytes(), name.as_bytes()].concat());
            }
            flashpix(&vec![(0, 0); 1000], &names)
        }),
        // Lists itself, so that the old reader never came to an end.
        ("a CRW in itself", "a.crw", {
            let mut d = b"II\x1a\0\0\0HEAPCCDR\x02\0\x01\0".to_vec();
            d.resize(26, 0);
            d.extend([
                1, 0, 0, 0x28, 46, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
            ]);
            d
        }),
    ]
}

#[test]
fn all_end_soon_with_little_stack() {
    // Workers of browsers have 512 kB or more.
    let work = || {
        for (what, name, d) in cases() {
            let start = Instant::now();
            let (json, _) = showexif_engine::read(&d, name, None);
            let _ = showexif_engine::clean(&d, name);
            let took = start.elapsed();
            println!("{what}: {} kB, {took:?}, {} kB", d.len() / 1000, json.len() / 1000);
            assert!(json.starts_with(b"[{") && json.len() < 40_000_000 && took.as_secs() < 20, "{what}: {took:?}");
        }
    };
    std::thread::Builder::new().stack_size(512 << 10).spawn(work).unwrap().join().unwrap();
}
