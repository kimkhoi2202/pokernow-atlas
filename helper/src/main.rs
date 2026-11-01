//! Atlas Helper: Chrome starts this through native messaging when the extension needs a solve.
//! It runs the same solver core as the extension's WASM build, natively and on several cores,
//! inside hard memory, thread and time limits so the Mac stays usable.
#[path = "../../solver/src/core.rs"]
mod core;

use crate::core::Spot;
use postflop_solver::*;
use serde::Deserialize;
use serde_json::{json, Value};
use std::io::{self, Read, Write};
use std::sync::mpsc;
use std::time::Instant;

const VERSION: &str = env!("CARGO_PKG_VERSION");
const ENGINE: &str = "postflop-solver@9d1509f";

#[derive(Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct Limits { memory_gb: f64, threads: usize, max_seconds: f64 }
impl Default for Limits {
    // 12 GB of a 64 GB Mac and 12 of 18 cores leave room for Chrome and everything else.
    fn default() -> Self { Limits { memory_gb: 12.0, threads: 12, max_seconds: 120.0 } }
}

fn limits() -> Limits {
    // Optional overrides: ~/Library/Application Support/Atlas Helper/config.json
    let path = std::env::var("HOME").map(|h| format!("{h}/Library/Application Support/Atlas Helper/config.json"));
    let mut l: Limits = path.ok().and_then(|p| std::fs::read_to_string(p).ok())
        .and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default();
    let cores = std::thread::available_parallelism().map(|n| n.get()).unwrap_or(4);
    l.threads = l.threads.clamp(1, cores.saturating_sub(2).max(1));
    l.memory_gb = l.memory_gb.clamp(0.25, 48.0);
    l.max_seconds = l.max_seconds.clamp(1.0, 600.0);
    l
}

/// Chrome native messaging: a 4-byte native-endian length, then UTF-8 JSON.
fn read_message(input: &mut impl Read) -> Option<Value> {
    let mut len = [0u8; 4];
    input.read_exact(&mut len).ok()?;
    let mut buf = vec![0u8; u32::from_ne_bytes(len) as usize];
    input.read_exact(&mut buf).ok()?;
    serde_json::from_slice(&buf).ok()
}
fn send(value: &Value) {
    let bytes = serde_json::to_vec(value).unwrap();
    let mut out = io::stdout().lock();
    let _ = out.write_all(&(bytes.len() as u32).to_ne_bytes());
    let _ = out.write_all(&bytes);
    let _ = out.flush();
}

fn gb(bytes: u64) -> String {
    let mb = bytes as f64 / 1048576.0;
    if mb >= 1024.0 { format!("{:.1} GB", mb / 1024.0) } else { format!("{} MB", mb.ceil()) }
}

fn solve(request: &Value, l: &Limits) -> Result<Value, String> {
    let input = request.get("input").ok_or("Missing solver input")?;
    let mut spot = Spot::create(&input.to_string())?;
    let pot = input.get("pot").and_then(Value::as_f64).ok_or("Missing pot")?;
    let (plain, compressed) = spot.game.memory_usage();
    let cap = (l.memory_gb * 1073741824.0) as u64;
    // Prefer the faster uncompressed layout; fall back to 16-bit storage; refuse anything larger.
    let compress = plain > cap;
    if compress && compressed > cap {
        return Err(format!("This tree needs about {}, over the helper's {} GB limit.", gb(compressed), l.memory_gb));
    }
    spot.game.allocate_memory(compress);
    let memory = if compress { compressed } else { plain };
    let budget = request.get("timeMs").and_then(Value::as_f64).unwrap_or(20000.0).min(l.max_seconds * 1000.0);
    let target = pot * request.get("target").and_then(Value::as_f64).unwrap_or(0.005);
    let started = Instant::now();
    let elapsed = || started.elapsed().as_secs_f64() * 1000.0;
    let (mut iterations, mut gap, mut last_check) = (0u32, compute_exploitability(&spot.game), 0.0);
    while gap as f64 > target && iterations < 5000 && elapsed() < budget {
        solve_step(&spot.game, iterations);
        iterations += 1;
        // The gap is a full tree pass, so measure it about every half second rather than every step.
        if elapsed() - last_check > 500.0 || iterations % 50 == 0 {
            gap = compute_exploitability(&spot.game);
            last_check = elapsed();
            send(&json!({"progress": {"iterations": iterations, "gapPercent": gap as f64 / pot * 100.0, "elapsedMs": elapsed()}}));
        }
    }
    gap = compute_exploitability(&spot.game);
    let choices: Value = serde_json::from_str(&spot.finish()?).map_err(|e| e.to_string())?;
    Ok(json!({
        "choices": choices, "gap": gap as f64 / 100.0, "gapPercent": gap as f64 / pot * 100.0,
        "converged": gap as f64 <= target, "iterations": iterations, "memory": memory, "compressed": compress,
        "elapsedMs": elapsed(), "engine": format!("{ENGINE} · Mac helper, {} threads", l.threads),
        "input": input,
    }))
}

fn main() {
    let l = limits();
    rayon::ThreadPoolBuilder::new().num_threads(l.threads).build_global().ok();
    // Read on a separate thread: when Chrome disconnects (a newer spot, or the tab closed), stdin
    // closes and the helper exits at once instead of finishing a solve nobody is waiting for.
    let (tx, rx) = mpsc::channel();
    std::thread::spawn(move || {
        let mut stdin = io::stdin().lock();
        while let Some(message) = read_message(&mut stdin) { if tx.send(message).is_err() { break; } }
        std::process::exit(0);
    });
    for request in rx {
        let reply = match request.get("type").and_then(Value::as_str) {
            Some("ping") => Ok(json!({"version": VERSION, "engine": ENGINE, "threads": l.threads,
                "memoryGb": l.memory_gb, "maxSeconds": l.max_seconds})),
            Some("solve") => solve(&request, &l),
            _ => Err("Unknown request".to_string()),
        };
        send(&match reply { Ok(result) => json!({"ok": true, "result": result}), Err(error) => json!({"ok": false, "error": error}) });
    }
}
