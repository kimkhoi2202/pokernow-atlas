//! Atlas Helper: Chrome starts this through native messaging when the extension needs a solve.
//! It runs the same solver core as the extension's WASM build, natively and on several cores,
//! inside hard memory, thread and time limits so the Mac stays usable.
//! From 1.3.0 a connection can stay open for a hand: a solved street is kept, a later decision on it whose line is
//! in the tree is answered from it at once, and a street can be solved before your turn ("presolve").
#[path = "../../solver/src/core.rs"]
mod core;

use crate::core::Spot;
use postflop_solver::*;
use serde::Deserialize;
use serde_json::{json, Value};
use std::io::{self, Read, Write};
use std::sync::atomic::{AtomicBool, Ordering};
use std::collections::VecDeque;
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
    // Sized to the Mac: at most 12 GB and 16 cores, and never more than 40% of memory or all but two cores,
    // so Chrome and everything else stay responsive (12 GB and 16 threads on a 64 GB, 18-core M5 Pro, where a
    // 2.9 GB flop took 15% less time than with 12; about 3 GB and 6 threads on an 8 GB, 8-core MacBook Air).
    // It runs at low priority (nice 10), so Chrome comes first.
    fn default() -> Self {
        let ram = std::process::Command::new("/usr/sbin/sysctl").args(["-n", "hw.memsize"]).output().ok()
            .and_then(|o| String::from_utf8(o.stdout).ok()).and_then(|s| s.trim().parse::<f64>().ok())
            .unwrap_or(16.0 * 1073741824.0) / 1073741824.0;
        sized(ram, std::thread::available_parallelism().map(|n| n.get()).unwrap_or(4))
    }
}
fn sized(ram_gb: f64, cores: usize) -> Limits {
    Limits { memory_gb: (ram_gb * 0.4).min(12.0).floor().max(1.0), threads: cores.saturating_sub(2).clamp(1, 16), max_seconds: 120.0 }
}

fn limits() -> Limits {
    // Optional overrides: ~/Library/Application Support/Atlas Helper/config.json
    let path = std::env::var("HOME").map(|h| format!("{h}/Library/Application Support/Atlas Helper/config.json"));
    let mut l: Limits = path.ok().and_then(|p| std::fs::read_to_string(p).ok())
        .and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default();
    // config.json may give the helper every core (it still runs at low priority, so the Mac's own work comes first).
    let cores = std::thread::available_parallelism().map(|n| n.get()).unwrap_or(4);
    l.threads = l.threads.clamp(1, cores.max(1));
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

/// The solver restarts its running average of the strategy at these iterations (postflop-solver's discounted CFR);
/// the gap jumps there and takes about a sixth of the way back to recover.
const RESETS: [i64; 7] = [16, 64, 256, 1024, 4096, 16384, 65536];
fn segment(i: i64) -> (i64, i64) {
    let mut start = 0;
    for &r in RESETS.iter() { if r <= i { start = r; } else { return (start, r); } }
    (start, i64::MAX)
}
/// When to measure the gap next. Measuring it is a full pass over the tree (about one iteration), so it is measured
/// rarely: first after 8 iterations, then where the measures since the last reset say the target will be reached
/// (the gap falls about as a power of the iterations since that reset), never more than 60% further on than the last
/// measure and at least 3 later. When the next reset comes first, it is measured just before the reset if the gap may
/// be under the target by then, and otherwise once the gap has recovered from the reset. The old helper measured
/// every half second, which on a big flop tree was every second or third iteration.
fn next_check(seen: &[(u32, f64)], target: f64) -> u32 {
    let Some(&(i2, g2)) = seen.last() else { return 8 };
    let i2 = i2 as i64;
    let (start, reset) = segment(i2);
    let u2 = (i2 - start + 1) as f64;
    let leap = start - 1 + (u2 * 1.6).ceil() as i64 + 1;
    let since: Vec<(i64, f64)> = seen.iter().map(|&(i, g)| (i as i64, g)).filter(|&(i, _)| segment(i).0 == start).collect();
    let guess = if since.len() < 2 { leap } else {
        let (i1, g1) = since[since.len() - 2];
        let u1 = (i1 - start + 1) as f64;
        let p = ((g1 / g2).ln() / (u2 / u1).ln()).clamp(0.3, 3.0);
        start - 1 + (u2 * (g2 / target).powf(1.0 / p) * 0.97).ceil() as i64
    };
    let guess = guess.min(leap).max(i2 + 3);
    let next = if guess >= reset - 1 {
        if g2 <= 2.5 * target && i2 < reset - 1 { reset - 1 } else { reset + ((reset as f64) * 0.15).ceil().max(4.0) as i64 }
    } else { guess };
    next.clamp(0, u32::MAX as i64) as u32
}

/// One solved street, kept after its answer so a later decision on the same street can be answered from it.
struct Kept { spot: Spot, stats: Value }

fn reply(id: &Option<Value>, outcome: Result<Value, String>) {
    let mut v = match outcome { Ok(result) => json!({"ok": true, "result": result}), Err(error) => json!({"ok": false, "error": error}) };
    if let Some(id) = id { v["id"] = id.clone(); }
    send(&v);
}
/// Your strategy at `path`, or why there is none. With no reach where you stand, the reply also says which steps of the
/// line to hold for a new solve (Spot::locks_needed), and the extension asks again with them.
fn respond(id: &Option<Value>, spot: &mut Spot, path: &[usize], stats: &Value, input: &Value) {
    match answer(spot, path, stats, input) {
        Err(e) if e.contains("zero reach") => {
            let mut v = json!({"ok": false, "error": e, "locks": spot.locks_needed(path)});
            if let Some(id) = id { v["id"] = id.clone(); }
            send(&v);
        }
        outcome => reply(id, outcome),
    }
}
fn kind_of(m: &Value) -> &str { m.get("type").and_then(Value::as_str).unwrap_or("") }
fn street_of(input: &Value) -> &'static str {
    match input.get("board").and_then(Value::as_array).map(Vec::len) { Some(3) => "flop", Some(4) => "turn", Some(5) => "river", _ => "unknown street" }
}
fn sizes(input: &Value, k: &str) -> String { input.get(k).and_then(Value::as_str).unwrap_or("").to_string() }
fn answer(spot: &mut Spot, path: &[usize], stats: &Value, input: &Value) -> Result<Value, String> {
    let choices: Value = serde_json::from_str(&spot.answer(path)?).map_err(|e| e.to_string())?;
    let grid: Value = spot.grid().ok().and_then(|g| serde_json::from_str(&g).ok()).unwrap_or(Value::Null);
    let mut r = stats.clone();
    r["choices"] = choices; r["grid"] = grid; r["input"] = input.clone();
    Ok(r)
}
/// Requests that need no solve: answered at once, also while a solve runs.
fn quick(request: &Value, l: &Limits, caller: &str, kept: &mut Option<Kept>) -> bool {
    let id = request.get("id").cloned();
    match kind_of(request) {
        "ping" => {
            log(&format!("ping from {caller}"));
            reply(&id, Ok(json!({"version": VERSION, "engine": ENGINE, "threads": l.threads,
                "memoryGb": l.memory_gb, "maxSeconds": l.max_seconds, "session": true})));
        }
        "log" => {
            let entries = request.get("entries").and_then(Value::as_array).cloned().unwrap_or_default();
            reply(&id, Ok(json!({"written": atlas_log(&entries)})));
        }
        "drop" => { *kept = None; reply(&id, Ok(json!({"dropped": true}))); }
        "solve" | "presolve" => return false,
        _ => reply(&id, Err("Unknown request".to_string())),
    }
    true
}

/// A solve or presolve. A request for the spot already kept, whose line is in its tree, is answered from it at once.
/// Otherwise the tree is built and solved. Requests that arrive meanwhile for the same spot wait for this solve and
/// are answered from it; a request for another spot replaces it (its waiting requests are told so) and is queued.
fn solve_request(request: Value, l: &Limits, caller: &str, rx: &mpsc::Receiver<Value>, kept: &mut Option<Kept>, queue: &mut VecDeque<Value>) {
    let id = request.get("id").cloned();
    let presolve = kind_of(&request) == "presolve";
    // nearest: answer at once from the street already solved, a size it does not have read as its closest (path_near);
    // never solves anything, so the exact solve that follows starts at once.
    let nearest = request.get("nearest").and_then(Value::as_bool).unwrap_or(false);
    let Some(input) = request.get("input").cloned() else { return reply(&id, Err("Missing solver input".into())) };
    let text = input.to_string();
    let (street, bets, raises) = (street_of(&input), sizes(&input, "betSizes"), sizes(&input, "raiseSizes"));
    if let Some(k) = kept.as_mut() {
        match k.spot.path_for(&text) {
            Ok(Some(path)) => {
                log(&format!("{} from {caller}: {street}, answered from the tree already solved", if presolve { "presolve" } else { "solve" }));
                if presolve { return reply(&id, Ok(json!({"presolved": true, "reused": true}))); }
                return respond(&id, &mut k.spot, &path, &k.stats, &input);
            }
            Ok(None) => {}
            Err(e) => return reply(&id, Err(e)),
        }
        if nearest {
            if let Ok(Some((path, near))) = k.spot.path_near(&text) {
                log(&format!("solve from {caller}: {street}, answered at once from the tree already solved with the closest size"));
                return match answer(&mut k.spot, &path, &k.stats, &input) {
                    Ok(mut r) => { r["near"] = json!(near.iter().map(|&(step, real, tree)| json!({"step": step, "real": real, "tree": tree})).collect::<Vec<_>>()); reply(&id, Ok(r)) }
                    Err(e) => reply(&id, Err(e)),
                };
            }
        }
    }
    if nearest { return reply(&id, Err("No solved street to answer from".into())); }
    *kept = None;   // free the last tree before building the next
    let mut spot = match Spot::create(&text) {
        Ok(spot) => spot,
        Err(e) => { log(&format!("solve from {caller}: {street} -> not solved: {e}")); return reply(&id, Err(e)); }
    };
    let pot = input.get("pot").and_then(Value::as_f64).unwrap_or(1.0);
    let (plain, compressed) = spot.game.memory_usage();
    let cap = (l.memory_gb * 1073741824.0) as u64;
    // Prefer the faster uncompressed layout; fall back to 16-bit storage; refuse anything larger.
    let compress = plain > cap;
    if compress && compressed > cap {
        let e = format!("This tree needs about {}, over the helper's {} GB limit.", gb(compressed), l.memory_gb);
        log(&format!("solve from {caller}: {street} -> not solved: {e}"));
        return reply(&id, Err(e));
    }
    spot.allocate(compress);
    let memory = if compress { compressed } else { plain };
    let mut waiting: Vec<(Option<Value>, Option<Vec<usize>>, Value)> = Vec::new();
    match spot.path_for(&text) {
        Ok(path) => waiting.push((id.clone(), if presolve { None } else { path }, input.clone())),
        Err(e) => return reply(&id, Err(e)),
    }
    let budget = request.get("timeMs").and_then(Value::as_f64).unwrap_or(20000.0).min(l.max_seconds * 1000.0);
    let target = pot * request.get("target").and_then(Value::as_f64).unwrap_or(0.005);
    let started = Instant::now();
    let elapsed = || started.elapsed().as_secs_f64() * 1000.0;
    let (mut iterations, mut gap, mut seen) = (0u32, f64::MAX, Vec::<(u32, f64)>::new());
    let mut check_at = next_check(&seen, target);
    while gap > target && iterations < 5000 && elapsed() < budget {
        solve_step(&spot.game, iterations);
        iterations += 1;
        while let Ok(m) = rx.try_recv() {
            if quick(&m, l, caller, kept) { continue; }
            let later = m.get("input").map(Value::to_string).unwrap_or_default();
            match spot.path_for(&later) {
                Ok(Some(path)) => waiting.push((m.get("id").cloned(), if kind_of(&m) == "presolve" { None } else { Some(path) }, m.get("input").cloned().unwrap_or(Value::Null))),
                // A request for an answer at once never stops the street being solved.
                _ if m.get("nearest").and_then(Value::as_bool) == Some(true) => reply(&m.get("id").cloned(), Err("No solved street to answer from yet".into())),
                _ => {
                    // Another spot: this solve is no longer wanted.
                    for (wid, _, _) in &waiting { reply(wid, Err("Waiting for the solver: another spot took the Mac helper".into())); }
                    log(&format!("solve replaced after {iterations} iterations: Chrome moved on to another spot"));
                    queue.push_back(m);
                    return;
                }
            }
        }
        if iterations >= check_at {
            gap = compute_exploitability(&spot.game) as f64;
            seen.push((iterations, gap));
            check_at = next_check(&seen, target);
            send(&json!({"id": waiting[0].0, "progress": {"iterations": iterations, "gapPercent": gap / pot * 100.0, "elapsedMs": elapsed()}}));
        }
    }
    if seen.last().map(|&(i, _)| i) != Some(iterations) { gap = compute_exploitability(&spot.game) as f64; }
    let stats = json!({"gap": gap / 100.0, "gapPercent": gap / pot * 100.0, "converged": gap <= target, "iterations": iterations,
        "memory": memory, "compressed": compress, "elapsedMs": elapsed(), "checks": seen.len() + usize::from(seen.last().map(|&(i, _)| i) != Some(iterations)),
        "engine": format!("{ENGINE} · Mac helper, {} threads", l.threads)});
    log(&format!("{} from {caller}: {street}, bets \"{bets}\", raises \"{raises}\" -> {iterations} iterations, {:.1} s, gap {:.2}% of the pot{}, {:.0} MB",
        if presolve { "presolve" } else { "solve" }, elapsed() / 1000.0, gap / pot * 100.0, if gap <= target { " (converged)" } else { "" }, memory as f64 / 1048576.0));
    for (wid, path, winput) in waiting {
        match path {
            None => reply(&wid, Ok(json!({"presolved": true, "iterations": iterations, "converged": gap <= target, "elapsedMs": elapsed()}))),
            Some(path) => respond(&wid, &mut spot, &path, &stats, &winput),
        }
    }
    *kept = Some(Kept { spot, stats });
}

fn main() {
    let l = limits();
    // `atlas-helper --check` lets the installer confirm this Mac can run the helper and shows its limits.
    if std::env::args().nth(1).as_deref() == Some("--check") {
        println!("{}", json!({"version": VERSION, "engine": ENGINE, "arch": std::env::consts::ARCH, "threads": l.threads, "memoryGb": l.memory_gb, "maxSeconds": l.max_seconds}));
        return;
    }
    rayon::ThreadPoolBuilder::new().num_threads(l.threads).build_global().ok();
    // Read on a separate thread: when Chrome disconnects (the hand is over, the tab closed), stdin closes and the
    // helper exits at once, freeing its memory, instead of finishing a solve nobody is waiting for.
    // Chrome passes the calling extension's origin as the first argument.
    let caller = std::env::args().nth(1).unwrap_or_else(|| "a direct run".into());
    let (tx, rx) = mpsc::channel();
    std::thread::spawn(move || {
        let mut stdin = io::stdin().lock();
        while let Some(message) = read_message(&mut stdin) { if tx.send(message).is_err() { break; } }
        if SOLVING.load(Ordering::SeqCst) { log("solve cancelled: Chrome closed the connection"); }
        std::process::exit(0);
    });
    let (mut kept, mut queue) = (None::<Kept>, VecDeque::<Value>::new());
    loop {
        let request = match queue.pop_front() { Some(r) => r, None => match rx.recv() { Ok(r) => r, Err(_) => break } };
        if quick(&request, &l, &caller, &mut kept) { continue; }
        SOLVING.store(true, Ordering::SeqCst);
        solve_request(request, &l, &caller, &rx, &mut kept, &mut queue);
        SOLVING.store(false, Ordering::SeqCst);
    }
}

#[cfg(test)]
mod tests {
    use super::{next_check, sized};
    #[test]
    fn the_gap_is_measured_rarely_and_near_the_target() {
        let target = 0.5;
        assert_eq!(next_check(&[], target), 8);
        // One measure since the last reset (16): at most 60% further on from it.
        assert_eq!(next_check(&[(8, 20.0), (20, 10.0)], target), 24);
        // Falling as 1/i since the reset at 64: the target is far, so the next measure is 60% further on.
        assert_eq!(next_check(&[(70, 8.0), (80, 4.0)], target), 92);
        // Close to it: just before where it should be reached, and at least 3 iterations on.
        assert_eq!(next_check(&[(150, 0.6), (160, 0.55)], target), 169);
        assert_eq!(next_check(&[(150, 0.52), (160, 0.505)], target), 163);
        // The reset at 256 comes first: measure at 255 when the gap may be there, otherwise after the recovery.
        assert_eq!(next_check(&[(200, 0.9), (230, 0.7)], target), 255);
        assert_eq!(next_check(&[(200, 3.0), (230, 2.0)], target), 295);
        assert_eq!(next_check(&[(255, 0.63)], target), 295);
    }
    #[test]
    fn limits_fit_the_mac() {
        let air = sized(8.0, 8);
        assert_eq!((air.memory_gb, air.threads), (3.0, 6));
        let pro = sized(16.0, 10);
        assert_eq!((pro.memory_gb, pro.threads), (6.0, 8));
        let m5 = sized(64.0, 18);
        assert_eq!((m5.memory_gb, m5.threads), (12.0, 16));
        let max = sized(128.0, 24);
        assert_eq!((max.memory_gb, max.threads), (12.0, 16));
        let tiny = sized(4.0, 2);
        assert_eq!((tiny.memory_gb, tiny.threads), (1.0, 1));
    }
}
