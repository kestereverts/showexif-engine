// Part of showexif-engine, a port of parts of ExifTool 13.70, Copyright 2003-2026, Phil Harvey.
// Changed in December 2026: rewritten from Perl in Rust. This is not ExifTool itself. See LICENSE and NOTICE.md.
//! Reads photo metadata the way ExifTool does, and writes copies without it.
//!
//! All modules but `wasm` are made from the proven Rattle in `../rattle` by `rattle/to-rust.ts`. Change them there.

macro_rules! derived {
    ($($name:ident)*) => { $(#[forbid(unsafe_code)] #[rustfmt::skip] #[allow(unused, clippy::all)] pub mod $name;)* };
}
derived!(base cities copies engine pictures profile regex store);
#[cfg(target_arch = "wasm32")]
mod wasm;

use cities::Cities;
use engine::Engine;
use std::cell::RefCell;

/// The definitions of all tags, and the code in them.
pub static TABLES: &[u8] = include_bytes!("../data/tables.bin");
thread_local! {
    /// What stays from one file to the next. Gone if reading a file ever stops halfway.
    static ENGINE: RefCell<Option<Engine>> = const { RefCell::new(None) };
}
fn with<T>(f: impl FnOnce(Engine) -> (Engine, T)) -> T {
    let (engine, result) = f(ENGINE.take().unwrap_or_else(|| Engine::new(TABLES)));
    ENGINE.set(Some(engine));
    result
}

/// All tags of a file, in ExifTool's JSON format, and whether the list of cities would add to them.
pub fn read(file: &[u8], name: &str, cities: Option<&Cities>) -> (Vec<u8>, bool) {
    with(|e| {
        let (e, json, wants_cities) = engine::read(e, file, name.as_bytes(), cities);
        (e, (json, wants_cities))
    })
}
/// One embedded picture. Empty if the file has none by that name.
pub fn extract(file: &[u8], name: &str, tag: &str) -> Vec<u8> {
    with(|e| engine::extract(e, file, name.as_bytes(), tag.as_bytes()))
}
/// A copy of the image without the metadata, or why there is none.
pub fn clean(file: &[u8], name: &str) -> Result<Vec<u8>, String> {
    with(|e| engine::clean(e, file, name.as_bytes())).map_err(|e| String::from_utf8_lossy(&e).into_owned())
}
/// The picture in a format that no browser shows, as PNG. Only for Photoshop files. Empty if there is none.
pub fn picture(file: &[u8]) -> Vec<u8> {
    pictures::picture(file).unwrap_or_default()
}
