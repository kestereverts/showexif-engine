//! Damaged files must give an answer or an error, never a crash or an endless loop.
//!
//! By default this uses the photos in the repository. To try more:
//! DAMAGE_LIST=<file with paths> DAMAGE_ROUNDS=20 cargo test --release --test damaged

use std::time::{Duration, Instant};

fn random(seed: &mut u64) -> usize {
    *seed ^= *seed << 13;
    *seed ^= *seed >> 7;
    *seed ^= *seed << 17;
    (*seed >> 8) as usize
}
/// Changes a few bytes, mostly near the start, where the structure of a file is. Sometimes cuts it off.
fn damage(d: &mut Vec<u8>, seed: &mut u64) {
    for _ in 0..1 + random(seed) % 12 {
        let reach = if random(seed).is_multiple_of(4) { d.len() } else { d.len().min(8192) };
        let at = random(seed) % reach.max(1);
        let value = [0, 1, 0x7f, 0x80, 0xff, random(seed) as u8][random(seed) % 6];
        for b in d.iter_mut().skip(at).take(1 + random(seed) % 4) {
            *b = value;
        }
    }
    if random(seed).is_multiple_of(5) {
        d.truncate(random(seed) % d.len().max(1));
    }
}

#[test]
fn damaged_files() {
    let root = env!("CARGO_MANIFEST_DIR");
    let paths: Vec<String> = match std::env::var("DAMAGE_LIST") {
        Ok(list) => std::fs::read_to_string(list).unwrap().lines().map(|l| format!("{root}/{l}")).collect(),
        Err(_) => ["tests/photos"]
            .iter()
            .flat_map(|d| std::fs::read_dir(format!("{root}/{d}")).unwrap())
            .map(|f| f.unwrap().path().to_string_lossy().into_owned())
            .collect(),
    };
    let rounds: u64 = std::env::var("DAMAGE_ROUNDS").ok().and_then(|n| n.parse().ok()).unwrap_or(6);
    let next = std::sync::atomic::AtomicUsize::new(0);
    let failures = std::sync::Mutex::new(vec![]);
    std::thread::scope(|scope| {
        for _ in 0..std::thread::available_parallelism().map_or(4, |n| n.get().min(10)) {
            std::thread::Builder::new()
                .stack_size(32 << 20)
                .spawn_scoped(scope, || {
                    while let Some(path) = paths.get(next.fetch_add(1, std::sync::atomic::Ordering::Relaxed)) {
                        let Ok(original) = std::fs::read(path) else { continue };
                        let name = path.rsplit('/').next().unwrap();
                        for round in 0..rounds {
                            let mut seed = (round + 1).wrapping_mul(0x9e37_79b9_7f4a_7c15) ^ original.len() as u64;
                            let mut d = original.clone();
                            damage(&mut d, &mut seed);
                            let start = Instant::now();
                            let result = std::panic::catch_unwind(move || {
                                showexif_engine::read(&d, name, None);
                                showexif_engine::extract(&d, name, "PreviewImage");
                                let _ = showexif_engine::clean(&d, name);
                            });
                            let slow = start.elapsed() > Duration::from_secs(10);
                            if result.is_err() || slow {
                                failures.lock().unwrap().push(format!("{path} round {round}{}", if slow { " (slow)" } else { "" }));
                            }
                        }
                    }
                })
                .unwrap();
        }
    });
    let failures = failures.into_inner().unwrap();
    assert!(failures.is_empty(), "{} failures:\n{}", failures.len(), failures.join("\n"));
}
