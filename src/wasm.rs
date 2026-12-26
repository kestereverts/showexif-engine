// Part of showexif-engine, a port of parts of ExifTool 13.70, Copyright 2003-2026, Phil Harvey.
// Changed in December 2026: rewritten from Perl in Rust. This is not ExifTool itself. See LICENSE and NOTICE.md.
//! The interface for JavaScript, used by `../js/exif.ts`. This is the only unsafe code.

use crate::{base::floats::number_text, cities::Cities};
use std::cell::{Cell, RefCell};

thread_local! {
    static CITIES: RefCell<Option<Cities>> = const { RefCell::new(None) };
    static WANTS: Cell<bool> = const { Cell::new(false) };
    static OUT: RefCell<Vec<u8>> = const { RefCell::new(vec![]) };
}

/// Room for `len` bytes, which the caller fills and hands back to one of the functions below.
#[unsafe(no_mangle)]
extern "C" fn reserve(len: usize) -> *mut u8 {
    let mut v = Vec::<u8>::with_capacity(len);
    let p = v.as_mut_ptr();
    std::mem::forget(v);
    p
}
/// Takes back what `reserve` gave out.
unsafe fn take(p: *mut u8, len: usize) -> Vec<u8> {
    unsafe { Vec::from_raw_parts(p, len, len) }
}
unsafe fn take_text(p: *mut u8, len: usize) -> String {
    String::from_utf8_lossy(&unsafe { take(p, len) }).into_owned()
}
fn give(v: Vec<u8>) -> usize {
    let n = v.len();
    OUT.set(v);
    n
}
/// Where the bytes are that the last call returned.
#[unsafe(no_mangle)]
extern "C" fn output() -> *const u8 {
    OUT.with_borrow(|o| o.as_ptr())
}
#[unsafe(no_mangle)]
extern "C" fn release() {
    OUT.set(vec![]);
}
#[unsafe(no_mangle)]
unsafe extern "C" fn load_cities(p: *mut u8, len: usize) -> bool {
    let cities = Cities::new(unsafe { take(p, len) });
    let ok = cities.is_some();
    CITIES.set(cities);
    ok
}
#[unsafe(no_mangle)]
unsafe extern "C" fn read(file: *mut u8, len: usize, name: *mut u8, name_len: usize) -> usize {
    let (file, name) = unsafe { (take(file, len), take_text(name, name_len)) };
    let (json, wants) = CITIES.with_borrow(|cities| crate::read(&file, &name, cities.as_ref()));
    WANTS.set(wants);
    give(json)
}
/// Whether the last file that was read names a place, while there were no cities to look it up in.
#[unsafe(no_mangle)]
extern "C" fn wants_cities() -> bool {
    WANTS.get()
}
#[unsafe(no_mangle)]
unsafe extern "C" fn extract(file: *mut u8, len: usize, name: *mut u8, name_len: usize, tag: *mut u8, tag_len: usize) -> usize {
    let (file, name, tag) = unsafe { (take(file, len), take_text(name, name_len), take_text(tag, tag_len)) };
    give(crate::extract(&file, &name, &tag))
}
#[unsafe(no_mangle)]
unsafe extern "C" fn picture(file: *mut u8, len: usize) -> usize {
    give(crate::picture(&unsafe { take(file, len) }))
}
/// Makes a clean copy. A negative result is the length of an error message.
#[unsafe(no_mangle)]
unsafe extern "C" fn clean(file: *mut u8, len: usize, name: *mut u8, name_len: usize) -> isize {
    let (file, name) = unsafe { (take(file, len), take_text(name, name_len)) };
    match crate::clean(&file, &name) {
        Ok(v) => give(v) as isize,
        Err(e) => -(give(e.into_bytes()) as isize),
    }
}
/// The nearest large city, as its distance in km, a space and its name.
#[unsafe(no_mangle)]
extern "C" fn major_city(lat: f64, lon: f64) -> usize {
    let found = CITIES.with_borrow(|c| c.as_ref()?.major(lat, lon));
    give(found.map(|(name, km)| [&number_text(km)[..], b" ", &name].concat()).unwrap_or_default())
}
