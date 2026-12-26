// Part of showexif-engine, a port of parts of ExifTool 13.70, Copyright 2003-2026, Phil Harvey.
// Changed in December 2026: rewritten from Perl in Rust. This is not ExifTool itself. See LICENSE and NOTICE.md.
//! Prints the tags of files as JSON, for trying things out. CITIES names the list of cities to look places up in.
use showexif_engine::cities::Cities;

fn main() {
    let cities = std::env::var("CITIES").ok().and_then(|p| Cities::new(std::fs::read(p).unwrap()));
    for path in std::env::args().skip(1) {
        let file = std::fs::read(&path).unwrap_or_else(|e| panic!("{path}: {e}"));
        let (json, _) = showexif_engine::read(&file, path.rsplit('/').next().unwrap(), cities.as_ref());
        println!("{}", String::from_utf8_lossy(&json));
    }
}
