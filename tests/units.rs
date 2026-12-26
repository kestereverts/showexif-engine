//! Small parts that imitate Perl, against what Perl gives.

use showexif_engine::base::{inflate, numbers};
use showexif_engine::cities::Cities;
use showexif_engine::regex::{Regex, State};

/// The groups of a match. `flags`: 2 for `i`, 8 for `s`.
fn groups(pattern: &str, flags: u32, text: &[u8]) -> Option<Vec<Option<String>>> {
    let mut state = State::new();
    if !Regex::new(pattern.as_bytes(), flags).find(text, 0, &mut state) {
        return None;
    }
    let count = pattern.matches('(').count() - pattern.matches("(?").count();
    Some((0..=count).map(|n| state.group(n).map(|(from, to)| String::from_utf8_lossy(&text[from..to]).into_owned())).collect())
}

#[test]
fn matches_like_perl() {
    let is = |p, flags, t: &[u8], expected: &[Option<&str>]| {
        assert_eq!(groups(p, flags, t), Some(expected.iter().map(|g| g.map(str::to_string)).collect()), "{p}");
    };
    is(r"^(\d+)-(\d+)?$", 0, b"12-", &[Some("12-"), Some("12"), None]);
    is(r"(a|ab)(c|bcd)(d*)", 0, b"abcd", &[Some("abcd"), Some("a"), Some("bcd"), Some("")]);
    is(r"(..)*?\x00\x00", 8, b"ab\0\0c", &[Some("ab\0\0"), Some("ab")]);
    is(r"\b(20D|350D)\b", 2, b"Canon EOS 350d", &[Some("350d"), Some("350d")]);
    is(r"(?=.*b)a+(?!c)", 0, b"aab", &[Some("aa")]);
    is(r"^(?:ab){2,3}$", 0, b"ababab", &[Some("ababab")]);
    is(r"(['\x22])(.*?)\1", 0, b"x='a\"b'", &[Some("'a\"b'"), Some("'"), Some("a\"b")]);
    is(r"^((?:a*)+)$", 0, b"aaaa", &[Some("aaaa"), Some("aaaa")]);
    is(r"[^-_A-Z]", 0, b"A-_b", &[Some("b")]);
    is(r"(?i:x)y", 0, b"Xy", &[Some("Xy")]);
    assert_eq!(groups(r"\d{3}", 0, b"12"), None);
}

#[test]
fn hostile_patterns_end() {
    let t = [b'a'; 60];
    assert!(!Regex::new(b"^(a|a|aa)*(a|aa)*(a|aa)*b", 0).is_match(&t));
    for p in [&b"\\x{41"[..], b"(", b"[", b"\\", b"a{", b"(?", b"(?<", b"[\\", b"[a-", b"((((((((", b"*", b"a**"] {
        Regex::new(p, 0).is_match(&t);
    }
}

#[test]
fn numbers_print_like_perl() {
    use showexif_engine::base::floats::number_text;
    for (n, text) in [(0.1 + 0.2, "0.3"), (1e15, "1e+15"), (1.0 / 3.0, "0.333333333333333"), (-0.5, "-0.5"), (123_456.0, "123456")] {
        assert_eq!(number_text(n), text.as_bytes());
    }
    assert_eq!(numbers::int_text(i64::MIN), b"-9223372036854775808");
}

#[test]
fn inflates() {
    let d = [0x4b, 0x4c, 0x4a, 0x4e, 0x49, 0x4c, 0x4a, 0x4e, 0x49, 0x4c, 0x4a, 0x06, 0x00];
    assert_eq!(inflate::inflate(&d, 1000), (b"abcdabcdabc".to_vec(), true));
    assert!(!inflate::inflate(&d[..9], 1000).1);
}

/// Four cities in subregions 0, 1, 1, 0. Only the column of the subregion changes.
fn list(names: &[u8]) -> Vec<u8> {
    let mut d = vec![0; 4 + 16 * 4];
    d[0] = 4;
    d[4 + 9 * 4..4 + 10 * 4].copy_from_slice(&[0, 2, 0, 1]);
    d.extend(b"2 1 1 2 1 1\nSESweden\nRegion\nEurope/Stockholm\nPPL\n");
    d.extend(names);
    d
}

#[test]
fn city_names_that_are_part_of_a_subregion() {
    // Skip three bytes of UTF-8 at the front and five at the back.
    let cities = Cities::new(list("Malmö\n\nÅ Umeå län\n\x01#%\nOther\n\n".as_bytes())).unwrap();
    let names: Vec<String> = (0..4).map(|i| String::from_utf8(cities.details(i)[0].1.clone()).unwrap()).collect();
    assert_eq!(names, ["Malmö", "Umeå", "Other", "Malmö"]);
    for name in ["\x01", "\x01??", "\x01! "] {
        // Missing counts, more than there is, or half a character.
        assert!(Cities::new(list(format!("Åland\n{name}\nArea\nB\nC\nD\n").as_bytes())).is_none());
    }
    assert!(Cities::new(list(b"Area\nA\nOther\nB\nC\n")).is_none());
}

#[test]
fn nearest_city() {
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/data/cities.bin");
    let cities = Cities::new(std::fs::read(path).unwrap()).unwrap();
    let name = |lat, lon| {
        let found = cities.nearest(lat, lon).unwrap();
        (String::from_utf8(cities.details(found.city)[0].1.clone()).unwrap(), found.km.round())
    };
    assert_eq!(name(52.3731, 4.8922).0, "Amsterdam");
    // On the far side of the Earth of some city, where its distance is hard to calculate.
    assert_eq!(name(-0.38331985, -70.04985809), ("Mitú".into(), 184.0));
    // Across the date line, and at a pole.
    assert!(name(-17.0, 179.99).1 < 300.0);
    assert!(name(90.0, 0.0).1 > 500.0);
}
