//! The flattened picture of Photoshop files, in all the ways in which they store colours.

use showexif_engine::picture;

/// A file of one row. `data` has the rows of all channels, one after the other.
#[allow(clippy::too_many_arguments)]
fn psd(mode: u16, depth: u16, channels: u16, width: u32, palette: &[u8], resources: &[u8], compression: u16, data: &[u8]) -> Vec<u8> {
    let mut d = b"8BPS\0\x01\0\0\0\0\0\0".to_vec();
    d.extend(channels.to_be_bytes());
    d.extend(1u32.to_be_bytes());
    d.extend(width.to_be_bytes());
    d.extend(depth.to_be_bytes());
    d.extend(mode.to_be_bytes());
    for part in [palette, resources, b""] {
        d.extend((part.len() as u32).to_be_bytes());
        d.extend_from_slice(part);
    }
    d.extend(compression.to_be_bytes());
    d.extend_from_slice(data);
    d
}
/// The pixels of an uncompressed PNG with one row.
fn pixels(png: &[u8]) -> Vec<u8> {
    let at = png.windows(4).position(|w| w == b"IDAT").expect("no picture");
    let len = u32::from_be_bytes(png[at - 4..at].try_into().unwrap()) as usize;
    let (out, ok) = showexif_engine::base::inflate::inflate(&png[at + 6..at + 4 + len], 1 << 20);
    assert!(ok && out[0] == 0);
    out[1..].to_vec()
}
fn near(a: &[u8], b: &[u8]) {
    assert!(a.len() == b.len() && a.iter().zip(b).all(|(a, b)| a.abs_diff(*b) <= 3), "{a:?} is not {b:?}");
}

#[test]
fn colours() {
    let show = |mode, depth, channels, width, palette: &[u8], data: &[u8]| pixels(&picture(&psd(mode, depth, channels, width, palette, b"", 0, data)));
    // Two pixels, red and blue.
    assert_eq!(show(3, 8, 3, 2, b"", &[255, 0, 0, 0, 0, 255]), [255, 0, 0, 0, 0, 255]);
    // An extra channel, such as a mask, does not matter.
    assert_eq!(show(3, 8, 4, 1, b"", &[1, 2, 3, 99]), [1, 2, 3]);
    assert_eq!(show(3, 16, 3, 1, b"", &[255, 9, 128, 9, 0, 9]), [255, 128, 0]);
    let float = |v: f32| v.to_be_bytes();
    near(&show(3, 32, 3, 1, b"", &[float(1.0), float(0.2158), float(-1.0)].concat()), &[255, 128, 0]);
    // Ink is stored the other way around: no cyan, all magenta, all yellow, no black.
    assert_eq!(show(4, 8, 4, 1, b"", &[255, 0, 0, 255]), [255, 0, 0]);
    assert_eq!(show(4, 8, 4, 1, b"", &[255, 255, 255, 0]), [0, 0, 0]);
    // Red, white and mid grey in Lab.
    near(&show(9, 8, 3, 3, b"", &[138, 255, 137, 209, 128, 128, 198, 128, 128]), &[254, 0, 0, 255, 255, 255, 128, 128, 128]);
    let mut palette = vec![0; 768];
    (palette[7], palette[256 + 7], palette[512 + 7]) = (10, 20, 30);
    assert_eq!(show(2, 8, 1, 1, &palette, &[7]), [10, 20, 30]);
    assert_eq!(show(0, 1, 1, 9, b"", &[0b1010_0000, 0]), [0, 255, 0, 255, 255, 255, 255, 255, 255]);
    assert_eq!(show(8, 8, 1, 2, b"any curve", &[3, 4]), [3, 4]);
}

#[test]
fn packed_rows() {
    // Each channel: three times the same byte, and then two different ones.
    let row = |a: u8| vec![254, a, 1, a + 1, a + 2];
    let data = [&[0, 5, 0, 5, 0, 5][..], &row(10), &row(20), &row(30)].concat();
    let d = psd(3, 8, 3, 5, b"", b"", 1, &data);
    assert_eq!(pixels(&picture(&d)), [10, 20, 30, 10, 20, 30, 10, 20, 30, 11, 21, 31, 12, 22, 32]);
    assert!(picture(&d[..d.len() - 1]).is_empty());
}

#[test]
fn files_without_a_picture() {
    // Photoshop says in block 1057 whether it stored a flattened picture.
    let block = |real: u8| [&b"8BIM\x04\x21\0\0\0\0\0\x05\0\0\0\x01"[..], &[real, 0]].concat();
    assert!(picture(&psd(1, 8, 1, 1, b"", &block(0), 0, &[1])).is_empty());
    assert!(!picture(&psd(1, 8, 1, 1, b"", &block(1), 0, &[1])).is_empty());
    // A few bytes that claim to be an enormous picture.
    assert!(picture(&psd(3, 8, 3, 300_000, b"", b"", 0, &[0; 100])).is_empty());
    assert!(picture(b"8BPS").is_empty() && picture(b"").is_empty());
}
