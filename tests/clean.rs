//! Personal data that hides in unusual places must not survive in a clean copy.

use showexif_engine::base::checksum;

/// One black pixel, as WebP has it without losses.
const BLACK: &[u8] = b"\x2f\0\0\0\0\x07\x10\x11\xfd\x0f\x44\x44\xff\x03";
const SECRET: &[u8] = b"PRIVATE";

fn clean(d: Vec<u8>, name: &str) -> Result<Vec<u8>, String> {
    showexif_engine::clean(&d, name)
}
fn file(path: &str) -> Vec<u8> {
    std::fs::read(format!("{}/{path}", env!("CARGO_MANIFEST_DIR"))).unwrap()
}
fn has(d: &[u8], what: &[u8]) -> bool {
    d.windows(what.len()).any(|w| w == what)
}
fn find(d: &[u8], what: &[u8]) -> usize {
    d.windows(what.len()).position(|w| w == what).unwrap()
}
fn segment(marker: u8, body: &[u8]) -> Vec<u8> {
    let len = body.len() as u16 + 2;
    [&[0xff, marker][..], &len.to_be_bytes(), body].concat()
}
fn bmff(kind: &[u8; 4], body: &[u8]) -> Vec<u8> {
    [&(body.len() as u32 + 8).to_be_bytes()[..], kind, body].concat()
}
/// A little-endian TIFF with one page. Values are 32-bit numbers, or bytes in the case of text.
fn tiff(fields: &[(u16, Vec<u32>)], text: Option<(u16, &[u8])>, pixels: &[u8]) -> Vec<u8> {
    let mut d = b"II\x2a\0\0\0\0\0".to_vec();
    d.extend_from_slice(pixels);
    let mut list: Vec<(u16, u16, u32, Vec<u8>)> =
        fields.iter().map(|(t, v)| (*t, 4, v.len() as u32, v.iter().flat_map(|n| n.to_le_bytes()).collect())).collect();
    // A colour profile is not text.
    list.extend(text.map(|(t, v)| (t, if t == 34675 { 7 } else { 2 }, v.len() as u32, v.to_vec())));
    list.sort_by_key(|f| f.0);
    let mut directory = (list.len() as u16).to_le_bytes().to_vec();
    for (tag, kind, count, v) in list {
        directory.extend([&tag.to_le_bytes()[..], &kind.to_le_bytes(), &count.to_le_bytes()].concat());
        if v.len() > 4 {
            directory.extend((d.len() as u32).to_le_bytes());
            d.extend(v);
        } else {
            directory.extend([&v[..], &[0; 4][v.len()..]].concat());
        }
    }
    let at = d.len() as u32;
    d[4..8].copy_from_slice(&at.to_le_bytes());
    d.extend(directory);
    d.extend([0; 4]);
    d
}
fn grey(side: u32, strips: Vec<u32>, sizes: Vec<u32>, compression: u32) -> Vec<(u16, Vec<u32>)> {
    vec![(256, vec![side]), (257, vec![side]), (258, vec![8]), (259, vec![compression]), (262, vec![1]), (273, strips), (278, vec![1]), (279, sizes)]
}

#[test]
fn jpeg_metadata_between_scans() {
    let d = file("tests/photos/dome.jpg");
    // This picture is progressive: put a comment and EXIF in front of its second scan.
    let scans: Vec<usize> = (0..d.len() - 1).filter(|&i| d[i] == 0xff && d[i + 1] == 0xda).collect();
    assert!(scans.len() > 1);
    let hidden = [segment(0xfe, SECRET), segment(0xe1, &[b"Exif\0\0", SECRET].concat())].concat();
    let d = [&d[..scans[1]], &hidden, &d[scans[1]..]].concat();
    let copy = clean(d.clone(), "a.jpg").unwrap();
    assert!(!has(&copy, SECRET));
    assert_eq!(copy, clean(file("tests/photos/dome.jpg"), "a.jpg").unwrap());
}

#[test]
fn jpeg_bytes_after_the_adobe_marker() {
    let mut d = file("tests/photos/plain.jpg");
    d.splice(2..2, segment(0xee, &[b"Adobe\0\x64\0\0\0\0\x01", SECRET].concat()));
    let copy = clean(d, "a.jpg").unwrap();
    assert!(has(&copy, b"Adobe") && !has(&copy, SECRET));
}

#[test]
fn names_go_but_how_the_picture_was_made_stays() {
    let source = b"http://cv.iptc.org/newscodes/digitalsourcetype/digitalCapture";
    let xmp = [
        b"http://ns.adobe.com/xap/1.0/\0<x:xmpmeta xmlns:x='adobe:ns:meta/'><rdf:RDF xmlns:rdf='http://www.w3.org/1999/02/22-rdf-syntax-ns#'>\
          <rdf:Description xmlns:photoshop='http://ns.adobe.com/photoshop/1.0/' xmlns:Iptc4xmpExt='http://iptc.org/std/Iptc4xmpExt/2008-02-29/'>\
          <photoshop:Credit>",
        SECRET,
        b"</photoshop:Credit><Iptc4xmpExt:DigitalSourceType>",
        source,
        b"</Iptc4xmpExt:DigitalSourceType></rdf:Description></rdf:RDF></x:xmpmeta>",
    ]
    .concat();
    let mut d = file("tests/photos/plain.jpg");
    d.splice(2..2, segment(0xe1, &xmp));
    let copy = clean(d, "a.jpg").unwrap();
    assert!(!has(&copy, SECRET) && has(&copy, source));
}

#[test]
fn heic_metadata_of_helper_pictures() {
    let mut d = file("tests/photos/iphone.heic");
    // Let both metadata items describe picture 1, which is only a tile of the main picture 7.
    let mut at = 0;
    while let Some(n) = d[at..].windows(4).position(|w| w == b"cdsc") {
        at += n + 4;
        assert_eq!(d[at + 4..at + 6], [0, 7]);
        d[at + 5] = 1;
    }
    let make = b"Apple\0";
    assert!(has(&d, make));
    let copy = clean(d, "a.heic").unwrap();
    assert!(!has(&copy, make) && !has(&copy, b"photoshop"));
    let (json, _) = showexif_engine::read(&copy, "a.heic", None);
    assert!(!has(&json, b"GPSLatitude"));
}

#[test]
fn heic_boxes_that_belong_to_no_picture() {
    let d = file("tests/photos/iphone.heic");
    let plain = clean(d.clone(), "a.heic").unwrap();
    let xmp = b"\xbe\x7a\xcf\xcb\x97\xa9\x42\xe8\x9c\x71\x99\x94\x91\xe3\xaf\xac";
    for extra in [bmff(b"uuid", &[&xmp[..], SECRET].concat()), bmff(b"free", SECRET), bmff(b"mdat", SECRET), bmff(b"abcd", SECRET)] {
        let copy = clean([&d[..], &extra].concat(), "a.heic").unwrap();
        assert!(!has(&copy, SECRET));
        assert!(copy.starts_with(&plain));
    }
}

/// A HEIC file with these items, the first of which is the picture. Each has a kind with what comes after its name, its
/// contents, and the numbers of its properties. All properties but the first, the settings of a decoder, come from the test.
fn heic(items: &[(&[u8], &[u8], &[u8])], properties: &[u8], tables: &[u8]) -> Vec<u8> {
    heic_of(&settings(&sequence(64, 64, "0"), &detail("", false, "0")), items, properties, tables)
}
/// The same with other settings.
fn heic_of(settings: &[u8], items: &[(&[u8], &[u8], &[u8])], properties: &[u8], tables: &[u8]) -> Vec<u8> {
    let full = |kind: &[u8; 4], body: &[u8]| bmff(kind, &[&[0; 4], body].concat());
    let (mut info, mut uses) = (be16(items.len() as u16).to_vec(), (items.len() as u32).to_be_bytes().to_vec());
    for (n, (kind, _, own)) in items.iter().enumerate() {
        info.extend(bmff(b"infe", &[&[2, 0, 0, 0], &be16(n as u16 + 1)[..], &[0, 0], kind].concat()));
        uses.extend([&be16(n as u16 + 1)[..], &[own.len() as u8], own].concat());
    }
    let build = |start: usize| {
        let mut at = start;
        let mut places = [&[0x44, 0][..], &be16(items.len() as u16)].concat();
        for (n, (_, body, _)) in items.iter().enumerate() {
            places.extend([&be16(n as u16 + 1)[..], &[0, 0, 0, 1], &(at as u32).to_be_bytes(), &(body.len() as u32).to_be_bytes()].concat());
            at += body.len();
        }
        let looks = bmff(b"iprp", &[bmff(b"ipco", &[settings, properties].concat()), full(b"ipma", &uses)].concat());
        let meta = [full(b"pitm", &[0, 1]), full(b"iinf", &info), full(b"iloc", &places), looks, tables.to_vec()].concat();
        [bmff(b"ftyp", b"heic\0\0\0\0heic"), full(b"meta", &meta)].concat()
    };
    let head = build(build(0).len() + 8);
    let bodies: Vec<&[u8]> = items.iter().map(|i| i.1).collect();
    [head, bmff(b"mdat", &bodies.concat())].concat()
}
/// A `seq_parameter_set` for a picture with blocks of 64 pixels, with a flag for weights and those.
fn sequence(width: u64, height: u64, weights: &str) -> Vec<u8> {
    let start = [(8, 1), (32, 0), (32, 0), (32, 0), (0, 0), (0, 1), (0, width), (0, height), (1, 0), (0, 0), (0, 0), (0, 0), (1, 1), (0, 0), (0, 0), (0, 0)];
    let blocks = [(0, 0), (0, 3), (0, 0), (0, 3), (0, 0), (0, 0)];
    header(&[66, 1], &[&bits(&[&start[..], &blocks].concat()), weights, "000", "1", "00000"].concat())
}
/// A `pic_parameter_set` with these tiles, if any, with or without a place for each row of blocks, and with a flag for weights.
fn detail(tiles: &str, waves: bool, weights: &str) -> Vec<u8> {
    let start = bits(&[(0, 0), (0, 0), (7, 0), (0, 0), (0, 0), (0, 0), (3, 0), (0, 0), (0, 0), (4, 0), (1, !tiles.is_empty() as u64), (1, waves as u64)]);
    header(&[68, 1], &[&start, tiles, "00", weights, "0", "1", "00"].concat())
}
fn settings(sequence: &[u8], detail: &[u8]) -> Vec<u8> {
    let one = |kind: u8, v: &[u8]| [&[kind, 0, 1][..], &be16(v.len() as u16), v].concat();
    bmff(b"hvcC", &[&[1][..], &[0; 12], &[0xf0, 0, 0xfc, 0xfd, 0xf8, 0xf8, 0, 0, 15, 2], &one(161, sequence), &one(162, detail)].concat())
}
/// A piece of a picture in HEVC. Its first byte is a whole header: that it is the first one, which other header it needs, that
/// it is made from no other picture, and how coarse it is.
const PIXELS: &[u8] = b"\xafTHE PIXELS";
/// A unit of HEVC.
fn unit(kind: u8, body: &[u8]) -> Vec<u8> {
    [&(body.len() as u32 + 2).to_be_bytes()[..], &[kind * 2, 1], body].concat()
}

#[test]
fn heic_names_descriptions_and_unused_space() {
    let full = |kind: &[u8; 4], body: &[u8]| bmff(kind, &[&[0; 4], body].concat());
    let picture = unit(20, PIXELS);
    let exif = [b"\0\0\0\x06Exif\0\0MM\0\x2a", SECRET].concat();
    let properties = [full(b"ispe", &[0, 0, 0, 1, 0, 0, 0, 1]), full(b"udes", SECRET), bmff(b"what", SECRET)].concat();
    let tables = [
        full(b"hdlr", &[b"\0\0\0\0pict\0\0\0\0\0\0\0\0\0\0\0\0", SECRET, b"\0"].concat()),
        bmff(b"dinf", &full(b"dref", &[&[0, 0, 0, 1][..], &bmff(b"url ", &[&[0; 4], SECRET].concat())].concat())),
        bmff(b"note", SECRET),
    ]
    .concat();
    let name = [b"hvc1", SECRET, b"\0"].concat();
    let d = heic(&[(&name, &picture, &[0x81, 2, 3, 4]), (b"Exif\0", &exif, &[])], &properties, &tables);
    let copy = clean([d, bmff(b"mdat", SECRET)].concat(), "a.heic").unwrap();
    assert!(!has(&copy, SECRET));
    // The table must point to where the pixels are now.
    let table = find(&copy, b"iloc") + 18;
    let at = u32::from_be_bytes(copy[table..table + 4].try_into().unwrap()) as usize;
    assert!(copy[at..].starts_with(&picture));
    // A property that a program has to know.
    assert!(clean(heic(&[(b"hvc1\0", &picture, &[0x81, 2, 0x84])], &properties, b""), "a.heic").is_err());
}

#[test]
fn heic_text_between_the_parts_of_a_picture() {
    let picture = unit(20, PIXELS);
    let plain = clean(heic(&[(b"hvc1\0", &picture, &[0x81])], b"", b""), "a.heic").unwrap();
    // Notes of an encoder, a mark for the end, filling, and a kind that no program knows.
    for kind in [35, 36, 37, 38, 39, 40, 41, 63] {
        let more = unit(kind, SECRET);
        for body in [[&more[..], &picture].concat(), [&picture[..], &more].concat()] {
            assert!(clean(heic(&[(b"hvc1\0", &body, &[0x81])], b"", b""), "a.heic").unwrap() == plain, "{kind}");
        }
    }
    // Zeros behind a part, and something that is no part.
    assert!(clean(heic(&[(b"hvc1\0", &unit(20, b"\xafTHE PIXELS\0\0\x03\0\0\x03"), &[0x81])], b"", b""), "a.heic").unwrap() == plain);
    assert!(clean(heic(&[(b"hvc1\0", &[&picture[..], SECRET].concat(), &[0x81])], b"", b""), "a.heic").is_err());
}

#[test]
fn heic_with_a_picture_in_jpeg() {
    let plain = file("tests/photos/plain.jpg");
    let picture = clean(plain.clone(), "a.jpg").unwrap();
    // Its own EXIF goes, and so does text behind its last block.
    let end = plain.len() - 2;
    let body = [&plain[..2], &segment(0xe1, SECRET), &plain[2..end], SECRET, &plain[end..]].concat();
    // The file around it says how large it is, and that has to be so.
    let frame = find(&plain, b"\xff\xc0") + 5;
    let size = bmff(b"ispe", &[&[0; 6][..], &plain[frame + 2..frame + 4], &[0, 0], &plain[frame..frame + 2]].concat());
    assert!(clean(heic(&[(b"jpeg\0", &body, &[2])], &bmff(b"ispe", b"\0\0\0\0\0\0AB\0\0CD"), b""), "a.heic").is_err());
    let copy = clean(heic(&[(b"jpeg\0", &body, &[2])], &size, b""), "a.heic").unwrap();
    assert!(has(&copy, b"jpeg\0") && has(&copy, &picture) && !has(&copy, SECRET));
    // Many pictures can share the start of their data.
    let at = find(&plain, b"\xff\xc0");
    let copies = clean(heic(&[(b"jpeg\0", &plain[at..], &[2])], &bmff(b"jpgC", &plain[..at]), b""), "a.heic").unwrap();
    assert!(has(&copies, &picture));
}

#[test]
fn heic_previews_and_other_pictures_go() {
    let full = |kind: &[u8; 4], body: &[u8]| bmff(kind, &[&[0; 4], body].concat());
    let (picture, other) = (unit(20, PIXELS), unit(20, &[b"\xaf", SECRET].concat()));
    let items = [(&b"hvc1\0"[..], &picture[..], &[0x81][..]), (b"hvc1\0", &other, &[0x81])];
    let plain = clean(heic(&items[..1], b"", b""), "a.heic").unwrap();
    let link = |kind: &[u8; 4]| full(b"iref", &bmff(kind, &[0, 2, 0, 1, 0, 1]));
    for tables in [link(b"thmb"), link(b"base"), link(b"abcd"), vec![]] {
        assert!(clean(heic(&items, b"", &tables), "a.heic").unwrap() == plain);
    }
    // A helper is known by its name. What can be seen through stays, and what this doesn't know goes.
    let helper = |name: &[u8]| {
        let items = [(&b"hvc1\0"[..], &picture[..], &[0x81][..]), (b"hvc1\0", &other, &[0x81, 0x82])];
        clean(heic(&items, &full(b"auxC", &[name, b"\0", b"PRIVATE"].concat()), &link(b"auxl")), "a.heic").unwrap()
    };
    let copy = helper(b"urn:mpeg:hevc:2015:auxid:1");
    assert!(has(&copy, b"urn:mpeg:hevc:2015:auxid:1\0") && has(&copy, b"auxl") && has(&copy, &other));
    assert_eq!(copy.windows(SECRET.len()).filter(|w| *w == SECRET).count(), 1);
    assert!(helper(b"urn:com:apple:photo:2023:aux:linearthumbnail") == plain);
}

/// Numbers as bits: each with its width, or in the code of Golomb if that is 0.
fn bits(list: &[(usize, u64)]) -> String {
    list.iter()
        .map(|&(width, n)| {
            let (n, width) = if width == 0 { (n + 1, (n + 1).ilog2() as usize * 2 + 1) } else { (n, width) };
            format!("{n:0width$b}")
        })
        .collect()
}
/// A header of these bits, with the 1 that ends it.
fn header(start: &[u8], bits: &str) -> Vec<u8> {
    let all = format!("{bits}1");
    let padded = format!("{all:0<width$}", width = all.len().div_ceil(8) * 8);
    let mut out = start.to_vec();
    let mut zeros = 0;
    for i in (0..padded.len()).step_by(8) {
        let b = u8::from_str_radix(&padded[i..i + 8], 2).unwrap();
        if zeros > 1 && b < 4 && !start.is_empty() {
            out.push(3);
            zeros = 0;
        }
        zeros = if b == 0 { zeros + 1 } else { 0 };
        out.push(b);
    }
    out
}
fn sized(v: &[u8]) -> Vec<u8> {
    [&(v.len() as u32).to_be_bytes()[..], v].concat()
}
fn full(kind: &[u8; 4], body: &[u8]) -> Vec<u8> {
    bmff(kind, &[&[0; 4], body].concat())
}
/// Links between items.
fn links(list: &[(&[u8; 4], u8, &[u8])]) -> Vec<u8> {
    let each = |&(kind, from, to): &(&[u8; 4], u8, &[u8])| {
        let to: Vec<u8> = to.iter().flat_map(|&n| [0, n]).collect();
        bmff(kind, &[&[0, from, 0, to.len() as u8 / 2], &to[..]].concat())
    };
    full(b"iref", &list.iter().flat_map(each).collect::<Vec<u8>>())
}
fn heic_copy(items: &[(&[u8], &[u8], &[u8])], properties: &[u8], tables: &[u8]) -> Result<Vec<u8>, String> {
    clean(heic(items, properties, tables), "a.heic")
}

#[test]
fn heic_parts_come_in_order_and_once() {
    let (one, two) = (unit(20, b"\xafONE"), unit(20, b"\xafTWO"));
    let grid = [0, 0, 0, 1, 0, 128, 0, 64];
    let size = full(b"ispe", &[0, 0, 0, 64, 0, 0, 0, 64]);
    let of = |parts: &[u8]| {
        let items = [(&b"grid\0"[..], &grid[..], &[][..]), (b"hvc1\0", &one, &[0x81, 2]), (b"hvc1\0", &two, &[0x81, 2])];
        heic_copy(&items, &size, &links(&[(b"dimg", 1, parts)]))
    };
    let in_order = b"dimg\0\x01\0\x02\0\x02\0\x03";
    // Whatever numbers they had, they are the next ones now.
    for (parts, bodies) in [([2, 3], [&one[..], &two]), ([3, 2], [&two, &one]), ([3, 3], [&two, &two])] {
        let copy = of(&parts).unwrap();
        assert!(has(&copy, in_order) && has(&copy, &bodies.concat()));
        assert_eq!(copy.windows(4).filter(|w| w == b"infe").count(), 3);
    }
    assert!(of(&[2]).is_err() && of(&[2, 3, 2]).is_err());
    // Pictures on top of each other can lie anywhere.
    let overlay = [&[0; 14][..], &[0, 9, 0, 9]].concat();
    assert!(heic_copy(&[(b"iovl\0", &overlay, &[]), (b"hvc1\0", &one, &[0x81])], b"", &links(&[(b"dimg", 1, &[2])])).is_err());
}

#[test]
fn heic_pieces_that_belong_to_no_picture() {
    let picture = unit(20, PIXELS);
    let with = |more: Vec<u8>| heic_copy(&[(b"hvc1\0", &[&picture[..], &more].concat(), &[0x81])], b"", b"");
    let text = |start: &[u8]| [start, SECRET].concat();
    // A second first one, one at the same place, one that needs a header that isn't there, and one of a film.
    assert!(with(unit(20, &text(b"\xaf"))).is_err());
    assert!(with(unit(20, &text(b"\x20\0\0"))).is_err());
    assert!(with(unit(20, &text(b"\x10"))).is_err());
    assert!(with(unit(21, &text(b"\xaf"))).is_err());
    assert!(with(unit(1, &text(b"\xaf"))).is_err());
}

#[test]
fn heic_headers_that_the_picture_does_not_use() {
    let picture = unit(20, PIXELS);
    let plain = heic_copy(&[(b"hvc1\0", &picture, &[0x81])], b"", b"").unwrap();
    let unused = header(&[68, 1], &bits(&[(0, 5), (0, 0), (7, 0), (0, 0), (0, 0), (0, 40), (3, 0), (0, 12), (0, 14), (10, 0), (0, 0), (2, 0)]));
    let copy = heic_copy(&[(b"hvc1\0", &[&sized(&unused)[..], &picture].concat(), &[0x81])], b"", b"").unwrap();
    assert!(copy == plain);
}

#[test]
fn heic_lists_of_other_pictures_are_empty() {
    // A picture with headers of its own, whose lists of other pictures say something.
    let copy = |kind: u8, near: &[u64]| {
        let mut sets = vec![(0, 1), (0, near.len() as u64), (0, 0)];
        sets.extend(near.iter().flat_map(|&n| [(0, n), (1, 1)]));
        let first = [(8, 1), (32, 0), (32, 0), (32, 0), (0, 7), (0, 1), (0, 64), (0, 64), (1, 0), (0, 0), (0, 0), (0, 0), (1, 1), (0, 0), (0, 0), (0, 0)];
        let blocks = [(0, 0), (0, 3), (0, 0), (0, 3), (0, 0), (0, 0), (4, 0)];
        let sequence = header(&[66, 1], &bits(&[&first[..], &blocks, &sets, &[(5, 0)]].concat()));
        let detail = header(&[68, 1], &bits(&[(0, 7), (0, 7), (7, 0), (0, 0), (0, 0), (0, 0), (3, 0), (0, 0), (0, 0), (10, 0), (0, 0), (2, 0)]));
        // It needs header 7. A film also has the number of a picture, and then the first of the known lists.
        let start = if kind == 21 { [(2, 2), (0, 7), (0, 2), (4, 0), (1, 1), (0, 0)] } else { [(2, 2), (0, 7), (0, 2), (0, 0), (0, 0), (0, 0)] };
        let pixels = [&header(b"", &bits(&start[..if kind == 21 { 6 } else { 4 }]))[..], b"PIXELS"].concat();
        heic_copy(&[(b"hvc1\0", &[sized(&sequence), sized(&detail), unit(kind, &pixels)].concat(), &[0x81])], b"", b"").unwrap()
    };
    assert!(copy(20, &[1]) == copy(20, &[40, 41, 42, 43]));
    assert!(copy(21, &[1]) == copy(21, &[40, 41, 42, 43]));
}

/// A picture with settings of its own, whose only piece starts with these bits.
fn one_piece(sequence: &[u8], detail: &[u8], kind: u8, start: &str, body: &[u8]) -> Result<Vec<u8>, String> {
    let pixels = unit(kind, &[&header(b"", start)[..], body].concat());
    clean(heic_of(&settings(sequence, detail), &[(b"hvc1\0", &pixels, &[0x81])], b"", b""), "a.heic")
}

#[test]
fn heic_tiles_are_even() {
    // Four side by side in eight blocks, with the start of each one but the first.
    let sequence = sequence(512, 64, "0");
    let start = [&bits(&[(2, 2), (0, 0), (0, 2), (0, 0), (0, 3), (0, 7)]), "000000000000000000000000"].concat();
    let of = |tiles: &[(usize, u64)]| one_piece(&sequence, &detail(&bits(tiles), false, "0"), 20, &start, b"PIXELS");
    let even = of(&[(0, 3), (0, 0), (1, 1), (1, 0)]).unwrap();
    // The same said by their sizes, and then other ones.
    assert!(of(&[(0, 3), (0, 0), (1, 0), (0, 1), (0, 1), (0, 1), (1, 0)]).unwrap() == even);
    assert!(of(&[(0, 3), (0, 0), (1, 0), (0, 0), (0, 1), (0, 2), (1, 0)]).is_err());
}

#[test]
fn heic_grid_just_covers_its_picture() {
    let picture = unit(20, PIXELS);
    let of = |rows: u8, columns: u8, width: u8, height: u8, tile: u8| {
        let grid = [0, 0, rows - 1, columns - 1, 0, width, 0, height];
        let parts: Vec<u8> = (2..2 + rows * columns).collect();
        let mut items = vec![(&b"grid\0"[..], &grid[..], &[][..])];
        items.extend(parts.iter().map(|_| (&b"hvc1\0"[..], &picture[..], &[0x81, 2][..])));
        heic_copy(&items, &full(b"ispe", &[0, 0, 0, tile, 0, 0, 0, tile]), &links(&[(b"dimg", 1, &parts)]))
    };
    assert!(of(2, 2, 100, 128, 64).is_ok());
    // More rows or columns than it takes, too few, and parts that aren't as large as they say.
    for (rows, columns, width, height, tile) in [(3, 2, 100, 128, 64), (2, 3, 100, 128, 64), (2, 1, 100, 128, 64), (2, 2, 60, 128, 64), (2, 2, 100, 120, 63)] {
        assert!(of(rows, columns, width, height, tile).is_err(), "{rows} {columns}");
    }
}

#[test]
fn heic_weights_that_no_piece_uses() {
    let text = |n: u64| {
        let list = |count: usize| [(1, 1)].into_iter().chain((0..count).map(move |_| (0, n))).collect::<Vec<_>>();
        let all: Vec<_> = (0..20).flat_map(|i| list(if i < 6 { 16 } else if i < 12 { 64 } else { 65 })).collect();
        ["11", &bits(&all)].concat()
    };
    let own = ["1", &bits(&[(1, 0), (0, 0)].repeat(20))].concat();
    let of = |n: u64, own: &str| one_piece(&sequence(64, 64, &text(n)), &detail("", false, own), 20, &bits(&[(2, 2), (0, 0), (0, 2), (0, 0)]), b"PIXELS").unwrap();
    // The second header has its own, so those of the first one go. Without its own, they count.
    assert!(of(65, &own) == of(108, &own));
    assert!(of(65, "0") != of(108, "0"));
}

#[test]
fn heic_starts_of_pieces_are_read_to_their_end() {
    // Two rows of two blocks, with a place for the second row, which starts three bytes later.
    let (sequence, waves, plain) = (sequence(128, 128, "0"), detail("", true, "0"), detail("", false, "0"));
    let start = [(2, 2), (0, 0), (0, 2), (0, 0)];
    let with = |more: &[(usize, u64)], body: &[u8]| one_piece(&sequence, &waves, 20, &bits(&[&start[..], more].concat()), body);
    assert!(with(&[(0, 1), (0, 7), (8, 2)], b"PIXELS").is_ok());
    // Too few places, too many, one behind the end, and a text in them.
    assert!(with(&[(0, 0)], b"PIXELS").is_err());
    assert!(with(&[(0, 2), (0, 7), (8, 1), (8, 1)], b"PIXELS").is_err());
    assert!(with(&[(0, 1), (0, 7), (8, 9)], b"PIXELS").is_err());
    assert!(with(&[(0, 1), (0, 31), (32, 0x416c_6963)], b"PIXELS").is_err());
    // One that is made from others, and one whose start has no end.
    assert!(one_piece(&sequence, &plain, 20, &bits(&[(2, 2), (0, 0), (0, 1), (0, 0)]), b"PIXELS").is_err());
    let pieces = |detail: &[u8], v: &[&[u8]]| {
        let all: Vec<u8> = v.iter().flat_map(|v| unit(20, v)).collect();
        clean(heic_of(&settings(&sequence, detail), &[(b"hvc1\0", &all, &[0x81])], b"", b""), "a.heic")
    };
    assert!(pieces(&plain, &[b"\xae\0PIXELS"]).is_err());
    // A second piece from the third block on is fine, but not if the first one says that it has all rows.
    let first = |more: &[(usize, u64)]| [&header(b"", &bits(&[&start[..], more].concat()))[..], b"PIXELS"].concat();
    let second = |more: &[(usize, u64)]| [&header(b"", &bits(&[&[(2, 0), (0, 0), (2, 2), (0, 2), (0, 0)][..], more].concat()))[..], b"PIXELS"].concat();
    assert!(pieces(&plain, &[&first(&[]), &second(&[])]).is_ok());
    assert!(pieces(&waves, &[&first(&[(0, 0)]), &second(&[(0, 0)])]).is_ok());
    assert!(pieces(&waves, &[&first(&[(0, 1), (0, 7), (8, 2)]), &second(&[(0, 0)])]).is_err());
    // A list of other pictures in one that could start in the middle of a film: an empty one, and one with something in it.
    let film = |list: &[(usize, u64)]| one_piece(&sequence, &plain, 21, &bits(&[&[(2, 2), (0, 0), (0, 2), (4, 0), (1, 0)][..], list, &[(0, 0)]].concat()), b"PIXELS");
    assert!(film(&[(0, 0), (0, 0)]).is_ok());
    assert!(film(&[(0, 1), (0, 0), (0, 65), (1, 1)]).is_err());
}

#[test]
fn heic_zeros_behind_a_picture() {
    let picture = unit(20, PIXELS);
    let copy = |v: &[u8]| heic_copy(&[(b"hvc1\0", v, &[0x81])], b"", b"");
    let plain = copy(&picture).unwrap();
    assert!(copy(&[&picture[..], &[0; 4]].concat()).unwrap() == plain);
    assert!(copy(&[&picture[..], &[0; 40]].concat()).unwrap() == plain);
    assert!(copy(&[&picture[..], &[0; 4], SECRET].concat()).is_err());
}

#[test]
fn heic_profiles_come_in_the_order_of_their_use() {
    let picture = unit(20, PIXELS);
    let other = |y: u8| (b"rXYZ", [&b"XYZ \0\0\0\0\0\0\x6f\xa2\0\0\x38\xf5\0\0\x03"[..], &[y]].concat());
    let colr = |y: u8| bmff(b"colr", &[b"prof", &profile(&[other(y)])[..]].concat());
    let copy = |order: [u8; 3], main: u8, alpha: u8| {
        let looks = [full(b"auxC", b"urn:mpeg:hevc:2015:auxid:1\0"), colr(order[0]), colr(order[1]), colr(order[2])].concat();
        // A second profile of the main picture, which programs don't look at.
        let items = [(&b"hvc1\0"[..], &picture[..], &[0x81, main, 5][..]), (b"hvc1\0", &picture, &[0x81, 2, alpha])];
        heic_copy(&items, &looks, &links(&[(b"auxl", 2, &[1])])).unwrap()
    };
    let one = copy([1, 2, 3], 3, 4);
    assert!(one == copy([2, 1, 3], 4, 3));
    assert_eq!(one.windows(4).filter(|w| w == b"colr").count(), 2);
}

/// A picture in AV1 of one pixel, with a header that has these choices of layers.
fn av1(points: &[(u64, u64)]) -> Vec<u8> {
    let points: Vec<(usize, u64)> = points.iter().flat_map(|&(layers, level)| [(12, layers), (5, level)]).collect();
    let count = points.len() as u64 / 2 - 1;
    let more = [(4, 0), (4, 0), (2, 0), (1, 0), (3, 0), (5, 0), (2, 3), (3, 0), (4, 1), (2, 0), (2, 0)];
    let v = header(b"", &bits(&[&[(3, 0), (2, 2), (2, 0), (5, count)], &points[..], &more].concat()));
    [&[10, v.len() as u8], &v[..], &[0x32, 6], b"PIXELS"].concat()
}
#[test]
fn avif_has_one_picture_and_nothing_to_choose() {
    let copy = |v: &[u8]| heic_copy(&[(b"av01\0", v, &[])], b"", b"");
    let plain = copy(&av1(&[(0, 5)])).unwrap();
    let text = |kind: u8| [&[kind * 8 + 2, SECRET.len() as u8], SECRET].concat();
    // Metadata, filling and unknown parts go. A second picture, a header and tiles without a picture don't belong here.
    for kind in [2, 5, 7, 8, 9, 15] {
        assert!(copy(&[av1(&[(0, 5)]), text(kind)].concat()).unwrap() == plain, "{kind}");
    }
    for kind in [3, 4, 6] {
        assert!(copy(&[av1(&[(0, 5)]), text(kind)].concat()).is_err(), "{kind}");
    }
    // Choices of layers that aren't there.
    for points in [&[(0, 5), (0x6b6, 1), (0x6d6, 2)][..], &[(0x6b6, 5), (0x6d6, 7)], &[(257, 5)]] {
        assert!(copy(&av1(points)).unwrap() == plain, "{points:?}");
    }
}

/// XMP of a helper, with something personal in every place that readers ignore.
fn helper_xmp(fields: &str) -> Vec<u8> {
    let start = "<x:xmpmeta xmlns:x='adobe:ns:meta/' x:xmptk='PRIVATE'><rdf:RDF xmlns:rdf='http://www.w3.org/1999/02/22-rdf-syntax-ns#'><rdf:Description rdf:about='file:///PRIVATE.jpg' xmlns:h='http://ns.adobe.com/hdr-gain-map/1.0/' xmlns:a='http://ns.apple.com/pixeldatainfo/1.0/' h:PRIVATE='1'>";
    format!("{start}{fields}</rdf:Description></rdf:RDF></x:xmpmeta><!--PRIVATE-->").into_bytes()
}
#[test]
fn heic_helper_metadata_is_written_anew() {
    let picture = unit(20, PIXELS);
    let copy = |fields: &str| {
        let xmp = helper_xmp(fields);
        let items = [(&b"hvc1\0"[..], &picture[..], &[0x81][..]), (b"hvc1\0", &picture, &[0x81, 2]), (b"mime\0application/rdf+xml\0", &xmp, &[])];
        let aux = full(b"auxC", b"urn:com:photo:aux:hdrgainmap\0");
        heic_copy(&items, &aux, &links(&[(b"auxl", 2, &[1]), (b"cdsc", 3, &[2])])).unwrap()
    };
    let good = copy("<h:Version>1.0</h:Version><h:GainMapMax><rdf:Seq><rdf:li>2.5</rdf:li><rdf:li>3</rdf:li><rdf:li>0.12345</rdf:li></rdf:Seq></h:GainMapMax><h:OffsetSDR>1.5625e-2</h:OffsetSDR>");
    assert!(!has(&good, SECRET) && has(&good, b"<hdrgm:Version>1.0<"));
    assert!(has(&good, b"<rdf:li>2.5000</rdf:li><rdf:li>3.0000</rdf:li><rdf:li>0.1235</rdf:li>") && has(&good, b"<hdrgm:OffsetSDR>0.0156<"));
    // Apple's programs only read it with these quotes.
    assert!(has(&good, b"xmlns:hdrgm=\"http://ns.adobe.com/hdr-gain-map/1.0/\"") && !has(&good, b"xmlns:hdrgm='"));
    // Numbers that a field can't have: a place, a phone number, and too many of them.
    let bad = copy("<h:Version>52.37403</h:Version><h:GainMapMin>-1987</h:GainMapMin><h:Gamma>0612345</h:Gamma><h:OffsetHDR>4.89</h:OffsetHDR><a:NativeFormat>20241224</a:NativeFormat><h:GainMapMax><rdf:Seq><rdf:li>1</rdf:li><rdf:li>2</rdf:li></rdf:Seq></h:GainMapMax>");
    assert!(!has(&bad, b"rdf+xml"));
    let twice = copy("<h:Gamma>1</h:Gamma><h:Gamma>2</h:Gamma><h:Version>1.0</h:Version>");
    assert!(has(&twice, b"<hdrgm:Version>1.0</hdrgm:Version><hdrgm:Gamma>1.0000</hdrgm:Gamma></rdf:Description>"));
}

#[test]
fn heic_edges_and_light_in_plain_numbers() {
    let picture = unit(20, PIXELS);
    let copy = |kind: &[u8; 4], v: &[u32]| {
        let body: Vec<u8> = v.iter().flat_map(|n| n.to_be_bytes()).collect();
        heic_copy(&[(b"hvc1\0", &picture, &[0x81, 0x82])], &bmff(kind, &body), b"")
    };
    let clip = |v: &[u32]| copy(b"clap", v);
    let same = clip(&[24, 1, 16, 1, 0, 1, u32::MAX, 2]).unwrap();
    assert!(same == clip(&[48, 2, 1600, 100, 0, 7, u32::MAX - 1, 4]).unwrap());
    // Thirds of a pixel, letters, and more pixels than there are.
    for v in [[24, 3, 16, 3, 0, 1, 0, 1], [107, 105, 109, 98, 101, 114, 108, 121], [1 << 24, 1, 16, 1, 0, 1, 0, 1]] {
        assert!(clip(&v).is_err());
    }
    let screen = |bright: u32, dark: u32| copy(b"mdcv", &[0x3a98_7530, 0x1d4c_0bb8, 0x7d00_4074, 0x3d13_4042, bright, dark]).unwrap();
    assert!(screen(1_000_000, 50) == screen(1_000_049, 50));
    // Letters become a whole number of candelas.
    assert!(screen(u32::from_be_bytes(*b"\x01kim"), 50) == screen(23_820_000, 50));
}

#[test]
fn heic_brighter_picture_in_plain_numbers() {
    let picture = unit(20, PIXELS);
    let copy = |numbers: &[(u32, u32)], announced: bool| {
        let pairs: Vec<u8> = numbers.iter().flat_map(|(n, per)| [n.to_be_bytes(), per.to_be_bytes()].concat()).collect();
        let tone = [&[0; 5][..], &[if numbers.len() > 7 { 128 } else { 0 }], &pairs].concat();
        let items = [(&b"hvc1\0"[..], &picture[..], &[0x81][..]), (b"tmap\0", &tone, &[]), (b"hvc1\0", &picture, &[0x81])];
        let mut d = heic(&items, b"", &links(&[(b"dimg", 2, &[1, 3])]));
        if announced {
            d[16..20].copy_from_slice(b"tmap");
        }
        clean(d, "a.heic")
    };
    let good = [(0, 1), (7, 3), (0, 1), (7, 3), (1, 1), (1, 64), (u32::MAX, 64)];
    let v = copy(&good, true).unwrap();
    assert!(has(&v, &[23333u32.to_be_bytes(), 10_000u32.to_be_bytes()].concat()) && has(&v, &[156u32.to_be_bytes(), 10_000u32.to_be_bytes()].concat()));
    // Programs don't look for it if the file doesn't say that it is there.
    assert!(!has(&copy(&good, false).unwrap(), b"tmap"));
    // Letters, and light that no screen has.
    let mut bad = good;
    bad[5] = (0x016b_696d, 1_000_000);
    assert!(copy(&bad, true).is_err());
    bad = good;
    bad[3] = (17, 1);
    assert!(copy(&bad, true).is_err());
}

#[test]
fn heic_places_that_take_no_room() {
    // Each entry of six bytes asks for 65,535 pieces of no size.
    let entry = [0, 1, 0, 0, 0xff, 0xff];
    let infe = bmff(b"infe", b"\x02\0\0\0\0\x01\0\0hvc1\0");
    let places = [&[0, 0][..], &be16(5000), &entry.repeat(5000)].concat();
    let meta = [full(b"pitm", &[0, 1]), full(b"iinf", &[&[0, 1][..], &infe].concat()), full(b"iloc", &places)].concat();
    let d = [bmff(b"ftyp", b"heic\0\0\0\0heic"), full(b"meta", &meta)].concat();
    let start = std::time::Instant::now();
    assert!(clean(d, "a.heic").is_err());
    assert!(start.elapsed().as_millis() < 500);
}

#[test]
fn heic_profile_inside_of_a_jpeg() {
    let plain = file("tests/photos/plain.jpg");
    let p = profile(&[(b"desc", described(SECRET)), red()]);
    let inside = [&plain[..2], &segment(0xe2, &[b"ICC_PROFILE\0\x01\x01", &p[..]].concat()), &plain[2..]].concat();
    let copy = |looks: &[u8]| heic_copy(&[(b"jpeg\0", &inside, looks)], &bmff(b"colr", b"nclx\0\x01\0\x0d\0\x06\x80"), b"").unwrap();
    assert!(has(&copy(&[]), b"colrprof") && has(&copy(&[]), &red().1) && !has(&copy(&[]), SECRET));
    // What the file around it says counts.
    assert!(!has(&copy(&[2]), b"colrprof"));
}

#[test]
fn moving_pictures_are_refused() {
    let d = [file("tests/photos/iphone.heic"), bmff(b"moov", SECRET)].concat();
    assert!(clean(d, "a.heic").is_err());
}

#[test]
fn webp_metadata_inside_a_frame() {
    let chunk = |kind: &[u8], v: &[u8]| [kind, &(v.len() as u32).to_le_bytes(), v, &[0][..v.len() & 1]].concat();
    let frame = [&[0; 16][..], &chunk(b"VP8L", BLACK), &chunk(b"note", SECRET)].concat();
    let body = [&b"WEBP"[..], &chunk(b"VP8X", &[2, 0, 0, 0, 0, 0, 0, 0, 0, 0]), &chunk(b"ANIM", &[0; 6]), &chunk(b"ANMF", &frame)].concat();
    let copy = clean(chunk(b"RIFF", &body), "a.webp").unwrap();
    assert!(!has(&copy, SECRET) && has(&copy, b"VP8L"));
}

#[test]
fn tiff_strips_that_share_their_pixels() {
    let d = tiff(&grey(512, vec![8; 512], vec![32768; 512], 1), Some((315, SECRET)), &[7; 32768]);
    let copy = clean(d.clone(), "a.tif").unwrap();
    assert!(!has(&copy, SECRET));
    assert!(copy.len() <= d.len());
}

#[test]
fn tiff_that_copies_itself_endlessly_is_refused() {
    let strips = (0..4000).map(|i| 8 + i).collect();
    let d = tiff(&grey(4000, strips, vec![60_000; 4000], 1), None, &[7; 64_000]);
    assert!(clean(d, "a.tif").is_err());
}

#[test]
fn tiff_without_the_size_of_its_picture_is_refused() {
    let mut fields = grey(64, vec![8], vec![4096], 1);
    fields.retain(|f| f.0 != 279);
    assert!(clean(tiff(&fields, None, &[7; 4096]), "a.tif").is_err());
}

#[test]
fn tiff_with_a_jpeg_that_has_metadata() {
    let mut jpeg = file("tests/photos/plain.jpg");
    jpeg.splice(2..2, segment(0xfe, SECRET));
    let d = tiff(&grey(8, vec![8], vec![jpeg.len() as u32], 7), None, &jpeg);
    let copy = clean(d, "a.tif").unwrap();
    assert!(!has(&copy, SECRET));
    let at = find(&copy, b"\xff\xd8");
    assert!(copy[at..].starts_with(&clean(file("tests/photos/plain.jpg"), "a.jpg").unwrap()));
}

// ---- Found by the third review

fn be16(v: u16) -> [u8; 2] {
    v.to_be_bytes()
}
/// EXIF in which only the thumbnail, or the picture too, has an orientation.
fn exif_orientation(picture: Option<u16>, thumbnail: u16) -> Vec<u8> {
    let entry = |tag: u16, v: u16| [&be16(tag)[..], &be16(3), &[0, 0, 0, 1], &be16(v), &[0, 0]].concat();
    let first = picture.map_or(entry(0x213, 1), |o| entry(0x112, o));
    let to = 8 + 2 + 12 + 4u32;
    [b"Exif\0\0MM\0\x2a\0\0\0\x08", &be16(1)[..], &first, &to.to_be_bytes(), &be16(1), &entry(0x112, thumbnail), &[0; 4]].concat()
}
fn orientation(d: Vec<u8>) -> Option<String> {
    let (json, _) = showexif_engine::read(&d, "a.jpg", None);
    let json = String::from_utf8(json).unwrap();
    let at = json.find(":Orientation\"")?;
    Some(json[at..].chars().take(160).collect())
}
#[test]
fn only_the_orientation_of_the_picture_itself() {
    let plain = clean(file("tests/photos/plain.jpg"), "a.jpg").unwrap();
    let with = |exif: Vec<u8>| clean([&plain[..2], &segment(0xe1, &exif), &plain[2..]].concat(), "a.jpg").unwrap();
    assert_eq!(orientation(with(exif_orientation(None, 6))), None);
    assert!(orientation(with(exif_orientation(Some(3), 6))).unwrap().contains("180"));
    // Not a direction at all.
    assert_eq!(orientation(with(exif_orientation(Some(35), 6))), None);
}

/// A colour profile with these fields.
fn profile(fields: &[(&[u8; 4], Vec<u8>)]) -> Vec<u8> {
    let start = 132 + 12 * fields.len();
    let (mut table, mut data) = (vec![], vec![]);
    for (name, v) in fields {
        table.extend([&name[..], &((start + data.len()) as u32).to_be_bytes(), &(v.len() as u32).to_be_bytes()].concat());
        data.extend_from_slice(v);
    }
    let mut p = vec![0; 128];
    p[..4].copy_from_slice(&((start + data.len()) as u32).to_be_bytes());
    p[8] = 2;
    p[12..24].copy_from_slice(b"mntrRGB XYZ ");
    p[36..40].copy_from_slice(b"acsp");
    [p, (fields.len() as u32).to_be_bytes().to_vec(), table, data].concat()
}
fn described(text: &[u8]) -> Vec<u8> {
    [b"desc\0\0\0\0", &(text.len() as u32 + 1).to_be_bytes()[..], text, &[0; 79]].concat()
}
fn red() -> (&'static [u8; 4], Vec<u8>) {
    (b"rXYZ", b"XYZ \0\0\0\0\0\0\x6f\xa2\0\0\x38\xf5\0\0\x03\x90".to_vec())
}

#[test]
fn names_and_serial_numbers_in_colour_profiles() {
    let copyright = b"text\0\0\0\0Copyright (c) 1998 Hewlett-Packard Company\0".to_vec();
    let common = profile(&[(b"desc", described(b"sRGB IEC61966-2.1")), (b"cprt", copyright), red()]);
    let personal = profile(&[(b"desc", described(SECRET)), (b"mmod", [b"mmod\0\0\0\0", SECRET].concat()), red()]);
    // Behind the end of a text, where no program shows it.
    let hidden = profile(&[(b"cprt", [b"text\0\0\0\0sRGB\0", SECRET].concat()), red()]);
    let plain = clean(file("tests/photos/plain.jpg"), "a.jpg").unwrap();
    let jpeg = |p: &[u8]| {
        // In two pieces, the last one first.
        let (a, b) = p.split_at(150);
        let piece = |n: u8, v: &[u8]| segment(0xe2, &[b"ICC_PROFILE\0", &[n, 2][..], v].concat());
        [&plain[..2], &piece(2, b), &piece(1, a), &plain[2..]].concat()
    };
    let png = |p: &[u8]| {
        let d = file("tests/photos/plain.png");
        let v = [b"icc\0\0", &checksum::stored(p)[..]].concat();
        let chunk = [&(v.len() as u32).to_be_bytes()[..], b"iCCP", &v, &checksum::crc(&[b"iCCP", &v[..]].concat()).to_be_bytes()].concat();
        [&d[..33], &chunk, &d[33..]].concat()
    };
    let webp = |p: &[u8]| {
        let chunk = |kind: &[u8], v: &[u8]| [kind, &(v.len() as u32).to_le_bytes(), v, &[0][..v.len() & 1]].concat();
        let body = [&b"WEBP"[..], &chunk(b"VP8X", &[0x20, 0, 0, 0, 0, 0, 0, 0, 0, 0]), &chunk(b"ICCP", p), &chunk(b"VP8L", BLACK)].concat();
        chunk(b"RIFF", &body)
    };
    let tif = |p: &[u8]| tiff(&grey(8, vec![8], vec![64], 1), Some((34675, p)), &[7; 64]);
    for (name, make) in [("a.jpg", &jpeg as &dyn Fn(&[u8]) -> Vec<u8>), ("a.png", &png), ("a.webp", &webp), ("a.tif", &tif)] {
        for p in [&personal, &hidden] {
            assert!(has(&make(p), &SECRET[..4]), "{name}");
            let copy = clean(make(p), name).unwrap();
            assert!(!has(&copy, SECRET) && has(&copy, &red().1), "{name}");
        }
        // A name that many profiles have stays, but whoever made it goes.
        let copy = clean(make(&common), name).unwrap();
        assert!(has(&copy, b"sRGB IEC61966-2.1\0") && has(&copy, &red().1) && !has(&copy, b"Hewlett"), "{name}");
    }
}

#[test]
fn heic_items_of_unknown_types_are_refused() {
    let mut d = file("tests/photos/iphone.heic");
    // A tile of the picture becomes something else.
    let at = find(&d, b"hvc1\0");
    d[at..at + 4].copy_from_slice(b"abcd");
    assert!(clean(d, "a.heic").is_err());
}

#[test]
fn heic_statement_is_written_once() {
    let source = "http://cv.iptc.org/newscodes/digitalsourcetype/digitalCapture";
    let xmp = format!(
        "<x:xmpmeta xmlns:x='adobe:ns:meta/'><rdf:RDF xmlns:rdf='http://www.w3.org/1999/02/22-rdf-syntax-ns#'><rdf:Description xmlns:Iptc4xmpExt='http://iptc.org/std/Iptc4xmpExt/2008-02-29/'><Iptc4xmpExt:DigitalSourceType>{source}</Iptc4xmpExt:DigitalSourceType></rdf:Description></rdf:RDF></x:xmpmeta>"
    );
    let picture = unit(20, PIXELS);
    let mut items: Vec<(&[u8], &[u8], &[u8])> = vec![(b"hvc1\0", &picture, &[0x81])];
    items.extend((0..500).map(|_| (&b"mime\0application/rdf+xml\0"[..], xmp.as_bytes(), &[][..])));
    let copy = clean(heic(&items, b"", b""), "a.heic").unwrap();
    assert_eq!(copy.windows(source.len()).filter(|w| *w == source.as_bytes()).count(), 1);
    assert!(copy.len() < 2000, "{}", copy.len());
}

#[test]
fn text_in_the_statement_of_how_a_picture_was_made() {
    let plain = clean(file("tests/photos/plain.jpg"), "a.jpg").unwrap();
    let xmp = [
        b"http://ns.adobe.com/xap/1.0/\0<x:xmpmeta xmlns:x='adobe:ns:meta/'><rdf:RDF xmlns:rdf='http://www.w3.org/1999/02/22-rdf-syntax-ns#'>\
          <rdf:Description xmlns:Iptc4xmpExt='http://iptc.org/std/Iptc4xmpExt/2008-02-29/'><Iptc4xmpExt:DigitalSourceType>Photo by ",
        SECRET,
        b"</Iptc4xmpExt:DigitalSourceType></rdf:Description></rdf:RDF></x:xmpmeta>",
    ]
    .concat();
    let copy = clean([&plain[..2], &segment(0xe1, &xmp), &plain[2..]].concat(), "a.jpg").unwrap();
    assert!(!has(&copy, SECRET));
}

#[test]
fn gif_text_is_refused_and_unknown_blocks_go() {
    let start = b"GIF89a\x01\0\x01\0\0\0\0";
    let picture = b"\x2c\0\0\0\0\x01\0\x01\0\x80\0\0\0\xff\xff\xff\x02\x02\x44\x01\0";
    let block = |label: u8| [&[0x21, label, SECRET.len() as u8][..], SECRET, &[0]].concat();
    let time = b"\x21\xf9\x04\0\x0a\0\0\0";
    let gif = |extra: &[u8]| clean([&start[..], extra, time, picture, b";"].concat(), "a.gif");
    assert!(gif(&block(1)).is_err());
    let plain = gif(b"").unwrap();
    assert!(has(&plain, time));
    for label in [0x42, 0xf9, 0xfe, 0xff] {
        assert!(gif(&block(label)).unwrap() == plain, "{label:x}");
    }
    // A block that claims to be a colour profile, but whose name has another length.
    let odd = [&[0x21, 0xff, 200][..], b"ICCRGBG1012", &[9; 189], &[0]].concat();
    assert!(gif(&odd).unwrap() == plain);
}

#[test]
fn png_names_of_palettes_and_chunks_of_the_wrong_size() {
    let d = file("tests/photos/plain.png");
    let plain = clean(d.clone(), "a.png").unwrap();
    for kind in [b"sPLT", b"pHYs", b"tEXt"] {
        let v = [SECRET, b"\0\x08"].concat().repeat(2);
        let chunk = [&(v.len() as u32).to_be_bytes()[..], kind, &v, &[0; 4]].concat();
        assert!(clean([&d[..33], &chunk, &d[33..]].concat(), "a.png").unwrap() == plain);
    }
}

#[test]
fn jpeg_tables_with_something_behind_them() {
    let plain = clean(file("tests/photos/plain.jpg"), "a.jpg").unwrap();
    let interval = |rest: &[u8]| clean([&plain[..2], &segment(0xdd, &[&[0, 0], rest].concat()), &plain[2..]].concat(), "a.jpg").unwrap();
    assert!(interval(SECRET) == interval(b""));
    let table = |rest: &[u8]| clean([&plain[..2], &segment(0xdb, &[&[0][..], &[1; 64], rest].concat()), &plain[2..]].concat(), "a.jpg").unwrap();
    assert!(table(SECRET) == table(b""));
}

#[test]
fn tiff_keeps_its_colour_space() {
    // Adobe RGB, as cameras say it: an EXIF directory that points to one more.
    let mut d = tiff(&grey(8, vec![8], vec![64], 1), None, &[7; 64]);
    let entry = |tag: u16, kind: u16, count: u32, v: [u8; 4]| [&tag.to_le_bytes()[..], &kind.to_le_bytes(), &count.to_le_bytes(), &v].concat();
    let exif = d.len() as u32;
    let interop = exif + 2 + 24 + 4;
    d.extend([&[2, 0][..], &entry(0xa001, 3, 1, [0xff, 0xff, 0, 0]), &entry(0xa005, 4, 1, interop.to_le_bytes()), &[0; 4]].concat());
    d.extend([&[1, 0][..], &entry(1, 2, 4, *b"R03\0"), &[0; 4]].concat());
    // Turns a field that the copy does not need into the pointer.
    let ifd = u32::from_le_bytes(d[4..8].try_into().unwrap()) as usize;
    let n = usize::from(d[ifd]);
    let new = d.len() as u32;
    let list = d[ifd + 2..ifd + 2 + 12 * n].to_vec();
    d.extend([&(n as u16 + 1).to_le_bytes()[..], &list, &entry(0x8769, 4, 1, exif.to_le_bytes()), &[0; 4]].concat());
    d[4..8].copy_from_slice(&new.to_le_bytes());
    let (json, _) = showexif_engine::read(&clean(d, "a.tif").unwrap(), "a.tif", None);
    let json = String::from_utf8(json).unwrap();
    assert!(json.contains("Uncalibrated") && json.contains("R03 - DCF option file"), "{json}");
}

#[test]
fn files_without_a_picture_are_refused() {
    let png = file("tests/photos/plain.png");
    let end = png.len() - 12;
    for (name, d) in [
        ("a.png", [&png[..33], &png[end..]].concat()),
        ("a.webp", b"RIFF\x04\0\0\0WEBP".to_vec()),
        ("a.gif", b"GIF89a\x01\0\x01\0\0\0\0;".to_vec()),
        ("a.tif", tiff(&grey(8, vec![8], vec![0], 1), None, &[7; 64])),
        ("a.jxl", [&bmff(b"JXL ", b"\x0d\x0a\x87\x0a")[..], &bmff(b"ftyp", b"jxl \0\0\0\0jxl "), &bmff(b"jxlc", b"")].concat()),
        ("a.jpg", [&b"\xff\xd8"[..], &segment(0xda, &[1, 1, 0, 0, 63, 0]), b"\0\xff\xd9"].concat()),
    ] {
        let said = clean(d, name).unwrap_err();
        assert!(said.contains("no picture") || said.contains("not supported"), "{name}: {said}");
    }
}

#[test]
fn values_that_nobody_checked_do_not_get_in() {
    use showexif_engine::copies::{Format, Keep, clean};
    let d = file("tests/photos/plain.jpg");
    let secret = || Some(SECRET.to_vec());
    let keep = Keep { orientation: Some(9), interop: secret(), source_type: secret(), source_file_type: secret(), ..Keep::none() };
    assert!(clean(&d, Format::Jpeg, &keep).unwrap() == clean(&d, Format::Jpeg, &Keep::none()).unwrap());
}

#[test]
fn tables_that_the_picture_does_not_use() {
    // Tables for JPEG in a TIFF file that isn't compressed.
    let mut d = tiff(&grey(8, vec![8], vec![64], 1), Some((34675, SECRET)), &[7; 64]);
    let at = find(&d, &34675u16.to_le_bytes());
    d[at..at + 2].copy_from_slice(&347u16.to_le_bytes());
    assert!(!has(&clean(d, "a.tif").unwrap(), SECRET));
    // Settings for arithmetic coding that are a text.
    let plain = file("tests/photos/plain.jpg");
    let d = [&plain[..2], &segment(0xcc, SECRET), &plain[2..]].concat();
    assert!(!has(&clean(d, "a.jpg").unwrap(), SECRET));
    // Real ones go too, since this picture has another coding.
    let d = [&plain[..2], &segment(0xcc, &[0x00, 0x10, 0x11, 0x05]), &plain[2..]].concat();
    assert!(clean(d, "a.jpg").unwrap() == clean(plain, "a.jpg").unwrap());
}

#[test]
fn text_where_decoders_do_not_look() {
    let plain = file("tests/photos/plain.jpg");
    let same = |d: Vec<u8>| assert!(clean(d, "a.jpg").unwrap() == clean(plain.clone(), "a.jpg").unwrap());
    let end = plain.len() - 2;
    assert!(plain[end..] == *b"\xff\xd9");
    // Right behind the last block, after a marker without a meaning, after a restart too many, and codes that nothing uses.
    for hidden in [&b""[..], b"\xff\x03", b"\xff\xd0"] {
        same([&plain[..end], hidden, SECRET, &plain[end..]].concat());
    }
    let codes = segment(0xc4, &[&[0x13, 0, 0, 0, 0, 0, 0, 0, 3, 0, 0, 0, 0, 0, 0, 0, 0][..], b"PRI"].concat());
    same([&plain[..2], &codes, &plain[2..]].concat());
    // A file that ends too early still shows what it has.
    same(plain[..end].to_vec());
    // Behind the pixels of a strip, for each kind of data that can be followed to its end.
    let packed = checksum::stored(&[7; 64]);
    for (compression, v) in [(1, &[7; 64][..]), (32773, &[193, 7]), (8, &packed), (5, &[128, 1, 224, 80, 56, 36, 22, 13, 7, 129, 1])] {
        let strip = [v, SECRET].concat();
        let copy = clean(tiff(&grey(8, vec![8], vec![strip.len() as u32], compression), None, &strip), "a.tif").unwrap();
        assert!(!has(&copy, SECRET), "{compression}");
    }
}

// ---- Found by the fifth review: JPEG and TIFF

/// The fields of a TIFF page with some of them replaced, or added.
fn with(mut fields: Vec<(u16, Vec<u32>)>, new: &[(u16, &[u32])]) -> Vec<(u16, Vec<u32>)> {
    for (tag, v) in new {
        fields.retain(|f| f.0 != *tag);
        fields.push((*tag, v.to_vec()));
    }
    fields
}
/// Eight letters as a number for each two of them.
const LETTERS: [u32; 4] = [0x4b69, 0x6d62, 0x6572, 0x6c79];
fn has_letters(d: &[u8]) -> bool {
    LETTERS.iter().any(|&n| has(d, &(n as u16).to_le_bytes()) && has(d, &n.to_le_bytes()))
}

#[test]
fn jpeg_with_arithmetic_coding_is_refused() {
    let mut d = file("tests/photos/plain.jpg");
    let at = find(&d, b"\xff\xc0");
    d[at + 1] = 0xc9;
    assert!(clean(d, "a.jpg").is_err());
}

#[test]
fn jpeg_scans_that_send_the_same_again_are_refused() {
    // Whatever the first of them has can't be seen.
    let twice = |d: Vec<u8>, n: usize| {
        let marks: Vec<usize> = (0..d.len() - 1).filter(|&i| d[i] == 0xff && matches!(d[i + 1], 0xc4 | 0xda | 0xd9)).collect();
        let scan = marks.iter().position(|&i| d[i + 1] == 0xda).unwrap() + n;
        assert_eq!(d[marks[scan] + 1], 0xda);
        let one = &d[marks[scan]..marks[scan + 1]];
        clean([&d[..marks[scan]], one, &d[marks[scan]..]].concat(), "a.jpg")
    };
    assert!(twice(file("tests/photos/plain.jpg"), 0).unwrap_err().contains("the same again"));
    assert!(twice(file("tests/photos/dome.jpg"), 0).unwrap_err().contains("the same again"));
}

#[test]
fn tiff_pages_that_are_a_smaller_version() {
    let page = |more: &[(u16, &[u32])]| with(grey(8, vec![8], vec![64], 1), more);
    // One page is what there is, whatever it says of itself.
    assert!(clean(tiff(&page(&[(254, &[1])]), None, &[7; 64]), "a.tif").is_ok());
    // Two pages: the second one is put together by hand, right behind the first one.
    let pixels = [&[7; 64][..], b"PRIVATE.", &[9; 56]].concat();
    for (fields, stays) in [(&[(254, &[1][..])][..], false), (&[(255, &[2])], false), (&[(254, &[5])], false), (&[(254, &[4])], true), (&[], true)] {
        let one = tiff(&page(&[]), None, &pixels);
        let mut two = tiff(&page(&[fields, &[(273, &[72][..])]].concat()), None, &pixels);
        let shift = one.len() as u32;
        let ifd = u32::from_le_bytes(two[4..8].try_into().unwrap()) as usize;
        two[4..8].copy_from_slice(&[0; 4]);
        let mut d = one;
        let end = d.len() - 4;
        d[end..].copy_from_slice(&(shift + ifd as u32).to_le_bytes());
        d.extend(two);
        assert_eq!(has(&clean(d, "a.tif").unwrap(), SECRET), stays, "{fields:?}");
    }
}

#[test]
fn tiff_fields_that_no_viewer_needs() {
    let plain = clean(tiff(&grey(8, vec![8], vec![64], 1), None, &[7; 64]), "a.tif").unwrap();
    for tag in [255, 263, 264, 265, 280, 281, 290, 291, 293, 301, 321, 334, 336, 340, 341, 342, 531, 532, 50674] {
        let d = tiff(&with(grey(8, vec![8], vec![64], 1), &[(tag, &LETTERS)]), None, &[7; 64]);
        assert!(clean(d, "a.tif").unwrap() == plain, "{tag}");
    }
    // Numbers of the picture itself.
    for tag in [258, 259, 262, 277, 284, 339] {
        let d = tiff(&with(grey(8, vec![8], vec![64], 1), &[(tag, &LETTERS)]), None, &[7; 64]);
        assert!(!clean(d, "a.tif").is_ok_and(|copy| has_letters(&copy)), "{tag}");
    }
    // Bits for each colour have to be the same, and are only there as often as there are colours.
    assert!(clean(tiff(&with(grey(8, vec![8], vec![64], 1), &[(258, &[8, 35, 52, 48])]), None, &[7; 64]), "a.tif").is_err());
    let d = tiff(&with(grey(8, vec![8], vec![64], 1), &[(258, &[8; 40])]), None, &[7; 64]);
    assert!(clean(d, "a.tif").unwrap() == plain);
}

#[test]
fn tiff_fractions_have_no_room_for_text() {
    let mut fields = grey(8, vec![8], vec![64], 1);
    fields.push((282, vec![1]));
    let mut d = tiff(&fields, None, &[7; 64]);
    // A fraction of four letters and four others.
    let at = find(&d, &[282u16.to_le_bytes(), 4u16.to_le_bytes()].concat());
    let place = d.len() as u32;
    d[at + 2] = 5;
    d[at + 8..at + 12].copy_from_slice(&place.to_le_bytes());
    d.extend(b"PRIVATE.");
    let copy = clean(d, "a.tif").unwrap();
    assert!(!has(&copy, b"PRIV") && !has(&copy, b"IVA") && !has(&copy, b"ATE."));
}

#[test]
fn tiff_compression_without_an_end() {
    for compression in [6, 32766, 32771, 32809, 34661, 34676, 34677, 34712, 34887, 34892, 34925, 50001, 50002] {
        assert!(clean(tiff(&grey(8, vec![8], vec![64], compression), None, &[7; 64]), "a.tif").is_err(), "{compression}");
    }
    // LZW in its old form, and with a code that isn't there.
    for start in [&b"\0\x01\x80\x40\x80\x40"[..], b"\x80\x3f\xff\xff"] {
        let strip = [start, SECRET].concat();
        assert!(clean(tiff(&grey(8, vec![8], vec![strip.len() as u32], 5), None, &strip), "a.tif").is_err());
    }
}

#[test]
fn tiff_text_behind_the_end_of_strips() {
    let copy = |fields: Vec<(u16, Vec<u32>)>, strip: &[u8]| clean(tiff(&fields, None, strip), "a.tif");
    let fax = |compression: u32, settings: u32, start: &[u8]| {
        let strip = [start, SECRET].concat();
        let fields = with(grey(8, vec![8], vec![strip.len() as u32], compression), &[(258, &[1]), (257, &[2]), (278, &[2]), (292, &[settings])]);
        copy(fields, &strip).unwrap()
    };
    // Two white rows of eight pixels: with a byte each, with a mark each, the same with the kind of row, and by comparing.
    assert!(!has(&fax(2, 0, b"\x98\x98"), SECRET));
    assert!(!has(&fax(3, 0, b"\0\x19\x80\x0c\xc0"), SECRET));
    assert!(!has(&fax(3, 1, b"\0\x1c\xc0\x05"), SECRET));
    assert!(!has(&fax(4, 0, b"\xc0\x04\0\x40"), SECRET));
    // A run of 128 bytes of which the picture needs 64.
    let strip = [&[127][..], &[7; 64], SECRET, &[0; 57]].concat();
    assert!(!has(&copy(grey(8, vec![8], vec![129], 32773), &strip).unwrap(), SECRET));
    // Zstandard: a frame with the picture as it is, and then another frame, or one that decoders skip.
    let frame = |v: &[u8]| [&b"\x28\xb5\x2f\xfd\x20"[..], &[v.len() as u8, v.len() as u8 * 8 + 1, (v.len() / 32) as u8, 0], v].concat();
    let picture = frame(&[7; 31]);
    let fields = |len: usize| with(grey(31, vec![8], vec![len as u32], 50000), &[(257, &[1])]);
    let skipped = [&b"\x50\x2a\x4d\x18\x07\0\0\0"[..], SECRET].concat();
    for more in [frame(SECRET), skipped.clone()] {
        let strip = [&picture[..], &more].concat();
        let got = copy(fields(strip.len()), &strip).unwrap();
        assert!(!has(&got, SECRET) && has(&got, &picture));
    }
    assert!(copy(fields(skipped.len() + picture.len()), &[skipped, picture].concat()).is_err());
}

#[test]
fn tiff_that_asks_for_much_work_is_refused_or_quick() {
    let start = std::time::Instant::now();
    // Many strips with the same key in the list of those that were read.
    let mut strips = vec![];
    for len in 0..200u32 {
        strips.extend((0..200u32).map(|high| ((high << 12) | ((high ^ len ^ 5) & 4095), len)));
    }
    let n = strips.len() as u32;
    let fields = [
        (256, vec![1]),
        (257, vec![n]),
        (258, vec![8]),
        (259, vec![1]),
        (262, vec![1]),
        (273, strips.iter().map(|s| s.0).collect()),
        (278, vec![1]),
        (279, strips.iter().map(|s| s.1).collect()),
    ];
    let _ = clean(tiff(&fields, None, &vec![7; 1 << 20]), "a.tif");
    // Tables that are long, for many strips. There is nothing in them.
    let jpeg = clean(file("tests/photos/plain.jpg"), "a.jpg").unwrap();
    let pixels = [&jpeg[..], &[0; 2000]].concat();
    let sizes: Vec<u32> = (0..2000).map(|i| jpeg.len() as u32 + i).collect();
    let mut tables = vec![0; 500_000];
    tables[..2].copy_from_slice(b"\xff\xd8");
    let mut d = tiff(&grey(8, vec![8; 2000], sizes, 7), Some((34675, &tables)), &pixels);
    let at = d.windows(4).position(|w| w == [0x73, 0x87, 7, 0]).unwrap();
    d[at..at + 2].copy_from_slice(&347u16.to_le_bytes());
    let _ = clean(d, "a.tif");
    // Few bytes that stand for a billion.
    let strip = [&b"\x78\x9c"[..], &[0xed, 0xc1, 1, 1], &[0; 100_000]].concat();
    assert!(clean(tiff(&with(grey(1_000_000, vec![8], vec![strip.len() as u32], 8), &[(278, &[1_000_000])]), None, &strip), "a.tif").is_err());
    assert!(start.elapsed().as_secs() < 20, "{:?}", start.elapsed());
}

/// A file from `tests/leaks`.
fn leak(name: &str) -> Vec<u8> {
    file(&format!("tests/leaks/{name}"))
}
/// A chunk of a WebP file.
fn chunk(kind: &[u8], v: &[u8]) -> Vec<u8> {
    [kind, &(v.len() as u32).to_le_bytes(), v, &[0][..v.len() & 1]].concat()
}

#[test]
fn webp_parts_and_settings_without_a_use() {
    // A picture with one line of blocks and eight parts for the lines. Seven of them begin with a letter each.
    let plain = leak("parts.webp");
    let copy = clean(plain.clone(), "a.webp").unwrap();
    let first = find(&plain, b"K~~");
    let mut other = plain.clone();
    for (i, letter) in b"Kimberl".iter().enumerate() {
        let at = first + i * 40;
        assert!(plain[at] == *letter);
        other[at] = SECRET[i];
    }
    assert!(clean(other, "a.webp").unwrap() == copy && copy.len() < 200);
    // Settings for segments that no block is in, for other kinds of frames, and for numbers that aren't there.
    assert!(clean(leak("settings.webp"), "a.webp") == clean(leak("no-settings.webp"), "a.webp"));
}

/// A picture without losses, from numbers and how many bits each has.
fn lossless(width: u32, height: u32, clear: u32, list: &[(u32, u32)]) -> Vec<u8> {
    let mut v = vec![0x2f];
    v.extend((width - 1 | (height - 1) << 14 | clear << 28).to_le_bytes());
    let bits: Vec<u8> = list.iter().flat_map(|&(n, count)| (0..count).map(move |i| (n >> i & 1) as u8)).collect();
    v.extend(bits.chunks(8).map(|c| c.iter().rev().fold(0, |n, b| n << 1 | b)));
    chunk(b"RIFF", &[&b"WEBP"[..], &chunk(b"VP8L", &v)].concat())
}
/// Codes that each have one value: green, red, blue, alpha and how far back.
fn codes(values: [u8; 5]) -> Vec<(u32, u32)> {
    values.iter().flat_map(|&v| [(1, 1), (0, 1), (1, 1), (v as u32, 8)]).collect()
}

#[test]
fn webp_numbers_that_no_program_looks_at() {
    let (no, yes, white) = ((0, 1), (1, 1), codes([200, 200, 200, 255, 0]));
    let is_copied = |clear: u32, parts: &[&[(u32, u32)]]| clean(lossless(8, 4, clear, &parts.concat()), "a.webp").is_ok();
    // How clear pixels are, where the picture says that none is.
    assert!(is_copied(0, &[&[no, no, no], &white]));
    assert!(is_copied(1, &[&[no, no, no], &codes([200, 200, 200, b'P', 0])]));
    assert!(!is_copied(0, &[&[no, no, no], &codes([200, 200, 200, b'P', 0])]));
    // Guesses are in green, in tiles of four pixels. The other colours have no use.
    let guess = |own| is_copied(1, &[&[yes, (0, 2), (0, 3), no], &codes(own), &[no, no, no], &white]);
    assert!(guess([11, 0, 0, 255, 0]) && !guess([11, b'P', 0, 255, 0]) && !guess([b'P', 0, 0, 255, 0]));
    // A list of two colours, of which all pixels have the first. Each is the difference from the one before.
    let listed = |count: u32, own| is_copied(1, &[&[yes, (3, 2), (count - 1, 8), no], &codes(own), &[no, no, no], &codes([0, 0, 0, 255, 0])]);
    assert!(listed(1, [b'R', b'P', b'I', b'V', 0]) && !listed(2, [b'R', b'P', b'I', b'V', 0]));
    // Two groups of codes, of which all tiles have the second.
    let groups = |own| is_copied(1, &[&[no, no, yes, (0, 3), no], &codes([1, 0, 0, 255, 0]), &codes(own), &white]);
    assert!(groups([0; 5]) && !groups([b'R', b'P', b'I', b'V', 0]));
}

#[test]
fn webp_times_and_places() {
    let picture = &lossless(8, 4, 0, &[&[(0, 3)][..], &codes([200, 200, 200, 255, 0])].concat())[12..];
    let moving = |x: u8, time: &[u8; 3], plays: &[u8; 2]| {
        let frame = [&[x, 0, 0, 0, 0, 0, 7, 0, 0, 3, 0, 0][..], time, &[0], picture].concat();
        let head = chunk(b"VP8X", &[2, 0, 0, 0, 9, 0, 0, 3, 0, 0]);
        let all = [&b"WEBP"[..], &head, &chunk(b"ANIM", &[&[0; 4], &plays[..]].concat()), &chunk(b"ANMF", &frame)].concat();
        clean(chunk(b"RIFF", &all), "a.webp")
    };
    let copy = moving(1, b"PRI", b"VA").unwrap();
    assert!(!has(&copy, b"PRI") && !has(&copy, b"VA"));
    // It would end behind the last column, where nobody sees it.
    assert!(moving(2, b"\x01\0\0", b"\0\0").is_err());
}

/// Whether a text is somewhere in the bits of a file.
fn has_bits(d: &[u8], what: &[u8]) -> bool {
    let bits = |v: &[u8]| -> Vec<u8> { v.iter().flat_map(|b| (0..8).map(move |i| b >> i & 1)).collect() };
    has(&bits(d), &bits(what))
}

#[test]
fn jpeg_xl_names_times_and_choices_for_layers() {
    // An animation whose layers and frames have names, and times of day.
    let d = leak("names.jxl");
    assert!(has_bits(&d, b"AliceDoe") && !has_bits(&clean(d, "a.jxl").unwrap(), b"Alice"));
    // Frames that each last as long as three letters say.
    let d = leak("times.jxl");
    let copy = clean(d.clone(), "a.jxl").unwrap();
    for word in [&b"Ali"[..], b"Doe", b"Str", b"eet"] {
        assert!(has_bits(&d, word) && !has_bits(&copy, word));
    }
    // 128 layers, with a letter for how small each four of them are.
    let d = leak("layers.jxl");
    assert!(has_bits(&d, b"Alice Doe") && clean(d, "a.jxl").is_err());
}

#[test]
fn jpeg_xl_frames_that_nobody_sees() {
    // Two pictures below the last one, which covers them.
    let d = leak("covered.jxl");
    let copy = clean(d.clone(), "a.jxl").unwrap();
    assert!(copy.len() < d.len() * 2 / 3, "{} {}", copy.len(), d.len());
    // One that is partly outside.
    assert!(clean(leak("outside.jxl"), "a.jxl").is_err());
}

// ---- Found by the second round of reviews

/// A PNG as Xcode makes them for iPhones, whose data has no header, with a profile.
#[test]
fn iphone_png_keeps_its_colours() {
    let chunk = |kind: &[u8], v: &[u8]| {
        let body = [kind, v].concat();
        [&(v.len() as u32).to_be_bytes()[..], &body, &checksum::crc(&body).to_be_bytes()].concat()
    };
    let wide = profile(&[(b"desc", described(b"Display P3")), red()]);
    for first in [0x50, 0x30] {
        let d = [
            &b"\x89PNG\r\n\x1a\n"[..],
            &chunk(b"CgBI", &[first, 0, 0x20, 2]),
            &chunk(b"IHDR", &[0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0]),
            &chunk(b"iCCP", &[b"ICC\0\0", &checksum::all_blocks(&wide)[..]].concat()),
            &chunk(b"IDAT", &checksum::all_blocks(&[0, 1, 2, 3, 255])),
            &chunk(b"IEND", b""),
        ]
        .concat();
        let copy = clean(d, "a.png").unwrap();
        assert!(has(&copy, b"Display P3") && has(&copy, &red().1) && has(&copy, &[first, 0, 0x20, 2]));
        // It has no header in the copy either, or iPhones and Macs wouldn't find it.
        assert!(has(&copy, b"ICC\0\0\x01"));
    }
}
#[test]
fn a_profile_with_a_curve_that_goes_down_a_little() {
    let mut points: Vec<u8> = (0..1024u32).flat_map(|i| ((i * 64) as u16).to_be_bytes()).collect();
    points[1000..1002].copy_from_slice(&[0, 0]);
    let curve = [b"curv\0\0\0\0\0\0\x04\0", &points[..]].concat();
    let d = tiff(&grey(8, vec![8], vec![64], 1), Some((34675, &profile(&[(b"rTRC", curve)]))), &[7; 64]);
    assert!(has(&clean(d, "a.tif").unwrap(), b"curv"));
}
