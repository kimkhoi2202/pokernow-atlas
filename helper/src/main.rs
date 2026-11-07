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
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc;
use std::time::{Instant, SystemTime, UNIX_EPOCH};

const VERSION: &str = env!("CARGO_PKG_VERSION");
const ENGINE: &str = "postflop-solver@9d1509f";
static SOLVING: AtomicBool = AtomicBool::new(false);

/// A UTC timestamp for log lines, from seconds since 1970, so the logs need no date library.
fn stamp(secs: i64) -> String {
    let (days, rem) = (secs.div_euclid(86400), secs.rem_euclid(86400));
    let z = days + 719468; let era = z.div_euclid(146097); let doe = z - era * 146097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100); let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1; let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + if month <= 2 { 1 } else { 0 };
    format!("{year:04}-{month:02}-{day:02} {:02}:{:02}:{:02}Z", rem / 3600, rem / 60 % 60, rem % 60)
}
/// Appends lines to ~/Library/Logs/Atlas Helper/<name>, which rolls over to <name without .log>.old.log at 1 MB.
fn append(name: &str, lines: &[String]) {
    let Ok(home) = std::env::var("HOME") else { return };
    let dir = format!("{home}/Library/Logs/Atlas Helper");
    let path = format!("{dir}/{name}");
    let _ = std::fs::create_dir_all(&dir);
    if std::fs::metadata(&path).map(|m| m.len() > 1_000_000).unwrap_or(false) {
        let _ = std::fs::rename(&path, format!("{dir}/{}.old.log", name.trim_end_matches(".log")));
    }
    if let Ok(mut file) = std::fs::OpenOptions::new().create(true).append(true).open(&path) {
        for line in lines { let _ = writeln!(file, "{line}"); }
    }
}
fn now() -> i64 { SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0) }
/// One line per request in ~/Library/Logs/Atlas Helper/helper.log: who asked, and how the solve went.
/// No cards or ranges are written.
fn log(line: &str) { append("helper.log", &[format!("{}  {line}", stamp(now()))]); }
/// Atlas's error log, sent by the extension (cards already removed there): atlas.log, one line per entry,
/// with how many times it repeated. Control characters are dropped and each line is capped at 800 characters.
fn atlas_log(entries: &[Value]) -> usize {
    let text = |e: &Value, k: &str| e.get(k).and_then(Value::as_str).unwrap_or("").chars()
        .map(|c| if c.is_control() { ' ' } else { c }).collect::<String>();
    let lines: Vec<String> = entries.iter().take(400).map(|e| {
        let at = e.get("lastAt").or_else(|| e.get("at")).and_then(Value::as_f64).unwrap_or(0.0) / 1000.0;
        let count = e.get("count").and_then(Value::as_u64).unwrap_or(1);
        let detail = text(e, "detail");
        let mut line = format!("{}  {:<5}  {}: {}{}{}  (Atlas {})", stamp(at as i64), text(e, "level"), text(e, "source"), text(e, "message"),
            if count > 1 { format!(" (×{count})") } else { String::new() },
            if detail.is_empty() { String::new() } else { format!(" [{detail}]") }, text(e, "version"));
        if line.chars().count() > 800 { line = line.chars().take(800).collect(); }
        line
    }).collect();
    append("atlas.log", &lines);
    lines.len()
}

#[derive(Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct Limits { memory_gb: f64, threads: usize, max_seconds: f64 }
impl Default for Limits {
    // Sized to the Mac: at most 12 GB and 12 cores, and never more than 40% of memory or all but two cores,
    // so Chrome and everything else stay responsive (12 GB and 12 threads on a 64 GB, 18-core M5 Pro;
    // about 3 GB and 6 threads on an 8 GB, 8-core MacBook Air).
    fn default() -> Self {
        let ram = std::process::Command::new("/usr/sbin/sysctl").args(["-n", "hw.memsize"]).output().ok()
            .and_then(|o| String::from_utf8(o.stdout).ok()).and_then(|s| s.trim().parse::<f64>().ok())
            .unwrap_or(16.0 * 1073741824.0) / 1073741824.0;
        sized(ram, std::thread::available_parallelism().map(|n| n.get()).unwrap_or(4))
    }
}
fn sized(ram_gb: f64, cores: usize) -> Limits {
    Limits { memory_gb: (ram_gb * 0.4).min(12.0).floor().max(1.0), threads: cores.saturating_sub(2).clamp(1, 12), max_seconds: 120.0 }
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
    let grid: Value = spot.grid().ok().and_then(|g| serde_json::from_str(&g).ok()).unwrap_or(Value::Null);
    Ok(json!({
        "choices": choices, "grid": grid, "gap": gap as f64 / 100.0, "gapPercent": gap as f64 / pot * 100.0,
        "converged": gap as f64 <= target, "iterations": iterations, "memory": memory, "compressed": compress,
        "elapsedMs": elapsed(), "engine": format!("{ENGINE} · Mac helper, {} threads", l.threads),
        "input": input,
    }))
}

fn main() {
    let l = limits();
    // `atlas-helper --check` lets the installer confirm this Mac can run the helper and shows its limits.
    if std::env::args().nth(1).as_deref() == Some("--check") {
        println!("{}", json!({"version": VERSION, "engine": ENGINE, "arch": std::env::consts::ARCH, "threads": l.threads, "memoryGb": l.memory_gb, "maxSeconds": l.max_seconds}));
        return;
    }
    rayon::ThreadPoolBuilder::new().num_threads(l.threads).build_global().ok();
    // Read on a separate thread: when Chrome disconnects (a newer spot, or the tab closed), stdin
    // closes and the helper exits at once instead of finishing a solve nobody is waiting for.
    // Chrome passes the calling extension's origin as the first argument.
    let caller = std::env::args().nth(1).unwrap_or_else(|| "a direct run".into());
    let (tx, rx) = mpsc::channel();
    std::thread::spawn(move || {
        let mut stdin = io::stdin().lock();
        while let Some(message) = read_message(&mut stdin) { if tx.send(message).is_err() { break; } }
        if SOLVING.load(Ordering::SeqCst) { log("solve cancelled: Chrome moved on to a newer spot"); }
        std::process::exit(0);
    });
    for request in rx {
        let reply = match request.get("type").and_then(Value::as_str) {
            Some("ping") => {
                log(&format!("ping from {caller}"));
                Ok(json!({"version": VERSION, "engine": ENGINE, "threads": l.threads,
                    "memoryGb": l.memory_gb, "maxSeconds": l.max_seconds}))
            }
            Some("solve") => {
                let input = request.get("input");
                let street = match input.and_then(|i| i.get("board")).and_then(Value::as_array).map(Vec::len) {
                    Some(3) => "flop", Some(4) => "turn", Some(5) => "river", _ => "unknown street" };
                let sizes = |k: &str| input.and_then(|i| i.get(k)).and_then(Value::as_str).unwrap_or("").to_string();
                SOLVING.store(true, Ordering::SeqCst);
                let outcome = solve(&request, &l);
                SOLVING.store(false, Ordering::SeqCst);
                log(&match &outcome {
                    Ok(r) => format!("solve from {caller}: {street}, bets \"{}\", raises \"{}\" -> {} iterations, {:.1} s, gap {:.2}% of the pot{}, {:.0} MB",
                        sizes("betSizes"), sizes("raiseSizes"), r["iterations"], r["elapsedMs"].as_f64().unwrap_or(0.0) / 1000.0,
                        r["gapPercent"].as_f64().unwrap_or(0.0), if r["converged"].as_bool() == Some(true) { " (converged)" } else { "" },
                        r["memory"].as_f64().unwrap_or(0.0) / 1048576.0),
                    Err(e) => format!("solve from {caller}: {street} -> not solved: {e}"),
                });
                outcome
            }
            Some("log") => {
                let entries = request.get("entries").and_then(Value::as_array).cloned().unwrap_or_default();
                Ok(json!({"written": atlas_log(&entries)}))
            }
            _ => Err("Unknown request".to_string()),
        };
        send(&match reply { Ok(result) => json!({"ok": true, "result": result}), Err(error) => json!({"ok": false, "error": error}) });
    }
}

#[cfg(test)]
mod tests {
    use super::sized;
    #[test]
    fn limits_fit_the_mac() {
        let air = sized(8.0, 8);
        assert_eq!((air.memory_gb, air.threads), (3.0, 6));
        let pro = sized(16.0, 10);
        assert_eq!((pro.memory_gb, pro.threads), (6.0, 8));
        let m5 = sized(64.0, 18);
        assert_eq!((m5.memory_gb, m5.threads), (12.0, 12));
        let tiny = sized(4.0, 2);
        assert_eq!((tiny.memory_gb, tiny.threads), (1.0, 1));
    }
}
