//! A small file that points to the same bytes again and again must not use up the memory.

fn bmff(kind: &[u8; 4], parts: &[&[u8]]) -> Vec<u8> {
    let body = parts.concat();
    [&(body.len() as u32 + 8).to_be_bytes()[..], kind, &body].concat()
}

#[test]
fn heic_item_made_of_the_same_piece() {
    const PIECES: u16 = 60_000;
    let infe = bmff(b"infe", &[&[2, 0, 0, 0, 0, 1, 0, 0], b"mime\0application/rdf+xml\0"]);
    let iinf = bmff(b"iinf", &[&[0; 4], &[0, 1], &infe]);
    let extent = [&0u32.to_be_bytes()[..], &400_000u32.to_be_bytes()].concat();
    let iloc = bmff(b"iloc", &[&[0; 4], &[0x44, 0, 0, 1], &[0, 1, 0, 0], &PIECES.to_be_bytes(), &extent.repeat(PIECES.into())]);
    let pitm = bmff(b"pitm", &[&[0; 4], &[0, 1]]);
    let meta = bmff(b"meta", &[&[0; 4], &pitm, &iinf, &iloc]);
    let d = [bmff(b"ftyp", &[b"heic\0\0\0\0heic"]), meta].concat();
    assert!(d.len() < 500_000);
    // All pieces together would be 24 GB.
    let (json, _) = showexif_engine::read(&d, "a.heic", None);
    assert!(String::from_utf8_lossy(&json).contains("repeats its data too often"));
    assert!(showexif_engine::clean(&d, "a.heic").is_err());
}

#[test]
fn compressed_text_that_grows_without_end() {
    // Stored and compressed text, 200 times the size of the file and more.
    let chunk = |kind: &[u8], v: &[u8]| [&(v.len() as u32).to_be_bytes()[..], kind, v, &[0; 4]].concat();
    // One literal, then the longest repeats: about a thousand times smaller than what it stands for.
    let mut bits: Vec<u8> = vec![1, 1, 0];
    let code = |bits: &mut Vec<u8>, v: u32, n: u32| (0..n).rev().for_each(|i| bits.push((v >> i & 1) as u8));
    code(&mut bits, 0x30 + 65, 8);
    for _ in 0..40_000 {
        code(&mut bits, 0xc5, 8);
        code(&mut bits, 0, 5);
    }
    code(&mut bits, 0, 7);
    let packed: Vec<u8> = bits.chunks(8).map(|b| b.iter().enumerate().fold(0, |n, (i, &x)| n | x << i)).collect();
    let whole = vec![b'A'; 1 + 40_000 * 258];
    let text = [b"Comment\0\0\x78\x01", &packed[..], &showexif_engine::base::checksum::adler(&whole).to_be_bytes()].concat();
    let mut d = b"\x89PNG\r\n\x1a\n".to_vec();
    d.extend(chunk(b"IHDR", &[0, 0, 0, 1, 0, 0, 0, 1, 8, 0, 0, 0, 0]));
    d.extend(chunk(b"zTXt", &text).repeat(60));
    d.extend(chunk(b"IEND", b""));
    let (json, _) = showexif_engine::read(&d, "a.png", None);
    // All of it would be 600 MB.
    assert!(json.len() > 10_000_000 && json.len() < d.len() + (40 << 20), "{}", json.len());
}

#[test]
fn sample_tables_that_do_not_advance() {
    let body = [&[0; 4][..], &u32::MAX.to_be_bytes(), &[0; 64]].concat();
    let hdlr = bmff(b"hdlr", &[&[0; 8], b"pict", &[0; 13]]);
    let stbl = bmff(b"stbl", &[&bmff(b"stsd", &[&body])]);
    let moov = bmff(b"moov", &[&bmff(b"trak", &[&bmff(b"mdia", &[&hdlr, &bmff(b"minf", &[&stbl])])])]);
    let d = [bmff(b"ftyp", &[b"avis\0\0\0\0avis"]), moov].concat();
    let start = std::time::Instant::now();
    showexif_engine::read(&d, "a.avif", None);
    assert!(start.elapsed().as_secs() < 2);
}
