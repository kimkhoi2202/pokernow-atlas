use postflop_solver::*;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Input {
    board: Vec<String>, ranges: [String; 2], pot: i32, stack: i32,
    hero: usize, hole: [String; 2], line: Vec<Move>,
    bet_sizes: String, raise_sizes: String, rake: f64, rake_cap: f64,
    /// Smaller menus for the streets after the decision ([bets, raises]); a flop solve builds the turn and river too.
    #[serde(default)] turn_sizes: Option<[String; 2]>,
    #[serde(default)] river_sizes: Option<[String; 2]>,
    /// Solve the street before your turn (the line may end with the other player to act); answered later.
    #[serde(default)] presolve: bool,
    /// Steps of the line held as played, from an earlier solve where the line left the solved strategy (see
    /// Spot::allocate and Spot::locks_needed).
    #[serde(default)] locks: Vec<Lock>,
}
#[derive(Deserialize)]
struct Move { kind: String, amount: i32 }
/// Step `step` of the line (0 = the street's first action) is held as played: by every hand of the player who took
/// it (`all`), or by your hand alone.
#[derive(Deserialize, Serialize, Clone, PartialEq, Debug)]
pub struct Lock { pub step: usize, pub all: bool }
#[derive(Serialize)]
struct Choice { kind: &'static str, amount: i32, frequency: f32, ev: f32 }

/// One heads-up street: the browser (WASM) and the Mac helper (native, threaded) both run this. The helper keeps a
/// solved street and answers later decisions on it from the same tree when their line is in it (path_for, answer).
pub struct Spot { pub game: PostFlopGame, hero: usize, hand: usize, path: Vec<usize>, key: String, locks: Vec<Lock>, finalized: bool }

fn decode(m: &Move) -> Result<Action, String> {
    Ok(match m.kind.as_str() {
        "check" => Action::Check, "call" => Action::Call, "fold" => Action::Fold,
        "bet" => Action::Bet(m.amount), "raise" => Action::Raise(m.amount),
        "allin" => Action::AllIn(m.amount), _ => return Err("Invalid action".into()),
    })
}
fn kind(a: Action) -> (&'static str, i32) {
    match a { Action::Check => ("check",0), Action::Call => ("call",0),
        Action::Fold => ("fold",0), Action::Bet(x) => ("bet",x),
        Action::Raise(x) => ("raise",x), Action::AllIn(x) => ("allin",x),
        _ => ("unknown",0) }
}
/// Everything that shapes the solved tree and the hand it answers for; the line does not.
fn key_of(i: &Input) -> String {
    json!([i.board, i.ranges, i.pot, i.stack, i.hero, i.hole, i.bet_sizes, i.raise_sizes, i.rake, i.rake_cap, i.turn_sizes, i.river_sizes, i.locks]).to_string()
}

impl Spot {
    pub fn create(json: &str) -> Result<Spot, String> {
        let i: Input = serde_json::from_str(json).map_err(|e| e.to_string())?;
        if i.hero > 1 || !(3..=5).contains(&i.board.len()) || i.line.len()>20 {
            return Err("Invalid solver input".into());
        }
        let board: Vec<Card> = i.board.iter().map(|c| card_from_str(c)).collect::<Result<_,_>>()?;
        let hole = [card_from_str(&i.hole[0])?, card_from_str(&i.hole[1])?];
        if hole[0]==hole[1] || hole.iter().any(|c|board.contains(c)) { return Err("Duplicate cards".into()); }
        let state = match board.len() {3=>BoardState::Flop,4=>BoardState::Turn,_=>BoardState::River};
        let cards = CardConfig { range: [i.ranges[0].parse()?, i.ranges[1].parse()?],
            flop: board[..3].try_into().unwrap(), turn: *board.get(3).unwrap_or(&NOT_DEALT),
            river: *board.get(4).unwrap_or(&NOT_DEALT) };
        let sizes = BetSizeOptions::try_from((i.bet_sizes.as_str(), i.raise_sizes.as_str()))?;
        // The decision's street uses bet_sizes; a later street uses its own menu when one is given.
        let later = |o: &Option<[String; 2]>| -> Result<BetSizeOptions, String> { match o {
            Some([b, r]) => BetSizeOptions::try_from((b.as_str(), r.as_str())), None => Ok(sizes.clone()) } };
        let turn = if board.len() == 3 { later(&i.turn_sizes)? } else { sizes.clone() };
        let river = if board.len() < 5 { later(&i.river_sizes)? } else { sizes.clone() };
        let config = TreeConfig { initial_state: state, starting_pot:i.pot, effective_stack:i.stack,
            rake_rate:i.rake, rake_cap:i.rake_cap, flop_bet_sizes:[sizes.clone(),sizes.clone()],
            turn_bet_sizes:[turn.clone(),turn], river_bet_sizes:[river.clone(),river],
            turn_donk_sizes:None, river_donk_sizes:None, add_allin_threshold:0.0,
            force_allin_threshold:0.0, merging_threshold:0.0 };
        let mut tree = ActionTree::new(config)?;
        let line: Vec<Action> = i.line.iter().map(decode).collect::<Result<_,_>>()?;
        // Include every observed size exactly and validate against the unallocated tree.
        let mut path=Vec::new();let mut prefix=Vec::new();
        for a in line {
            prefix.push(a);
            if !tree.available_actions().contains(&a) {tree.add_line(&prefix)?;}
            let index=tree.available_actions().iter().position(|&x|x==a).ok_or("Action outside tree")?;
            path.push(index);tree.play(a)?;
        }
        tree.back_to_root();
        let game = PostFlopGame::with_config(cards,tree)?;
        let hand = game.private_cards(i.hero).iter().position(|&(a,b)|
            (a==hole[0]&&b==hole[1])||(a==hole[1]&&b==hole[0]))
            .ok_or("Your hand is outside the selected range. Edit ranges in Settings.")?;
        if !i.presolve && path.len()%2!=i.hero {
            return Err("Waiting for the public action log to match your turn".into());
        }
        if i.locks.iter().any(|l| l.step >= path.len() || !l.all && l.step % 2 != i.hero) { return Err("Invalid solver input".into()); }
        Ok(Spot {game,hero:i.hero,hand,path,key:key_of(&i),locks:i.locks,finalized:false})
    }
    /// Allocates the tree's memory, then holds the locked steps of the line as played (see locks_needed).
    pub fn allocate(&mut self, compress: bool) {
        self.game.allocate_memory(compress);
        for l in &self.locks {
            self.game.apply_history(&self.path[..l.step]);
            let player = self.game.current_player();
            let (actions, hands) = (self.game.available_actions().len(), self.game.private_cards(player).len());
            let mut strategy = vec![0f32; actions * hands];
            for h in 0..hands { if l.all || h == self.hand { strategy[self.path[l.step] * hands + h] = 1.0; } }
            self.game.lock_current_strategy(&strategy);
        }
        self.game.back_to_root();
    }
    /// After a solve where you have no reach at your decision (answer's zero-reach error): which step of the line left
    /// the solved strategy, and how to hold it so a new solve can answer. Walking the line to the first such step:
    /// - one that no hand of its player takes (for the other player, no hand your cards leave possible) is held for all
    ///   of that player's hands: a size or raise outside the strategy, assumed possible with any hand they held;
    /// - one of yours that your hand alone would not take is held for your hand; the rest of your range plays on.
    /// Each new hold comes later in the line than the earlier ones, so holds never undo each other; when none can be
    /// added this way the list is empty and the spot is left to the Simple guide.
    pub fn locks_needed(&mut self, path: &[usize]) -> Vec<Lock> {
        if !self.finalized { finalize(&mut self.game); self.finalized = true; }
        let (h1, h2) = self.game.private_cards(self.hero)[self.hand];
        let after_last = |step: usize, locks: &[Lock]| locks.iter().all(|l| step > l.step);
        let mut found = None;
        self.game.back_to_root();
        for (k, &action) in path.iter().enumerate() {
            let player = self.game.current_player();
            let possible: Vec<bool> = self.game.private_cards(player).iter()
                .map(|&(a, b)| player == self.hero || a != h1 && a != h2 && b != h1 && b != h2).collect();
            let reach = |w: &[f32]| -> f32 { w.iter().zip(&possible).filter(|(_, &ok)| ok).map(|(x, _)| *x).sum() };
            let before: Vec<f32> = self.game.weights(player).to_vec();
            self.game.play(action);
            let after = self.game.weights(player);
            let (b, a) = (reach(&before), reach(after));
            if b > 0.0 && a <= b * 1e-9 { found = Some(Lock { step: k, all: true }); break; }
            if player == self.hero && before[self.hand] > 0.0 && after[self.hand] <= before[self.hand] * 1e-9 { found = Some(Lock { step: k, all: false }); break; }
        }
        self.game.back_to_root();
        match found {
            Some(l) if after_last(l.step, &self.locks) => { let mut locks = self.locks.clone(); locks.push(l); locks }
            _ => Vec::new(),
        }
    }
    /// For a later decision on the same street: the path to it in this tree, if the tree has every action of its
    /// line and it is for the same spot (board, ranges, pot, stacks, menus, your seat and cards). None otherwise.
    pub fn path_for(&mut self, json: &str) -> Result<Option<Vec<usize>>, String> {
        let i: Input = serde_json::from_str(json).map_err(|e| e.to_string())?;
        if key_of(&i) != self.key { return Ok(None); }
        let mut path = Vec::new();
        self.game.back_to_root();
        for m in &i.line {
            let a = decode(m)?;
            if self.game.is_terminal_node() || self.game.is_chance_node() { self.game.back_to_root(); return Ok(None); }
            match self.game.available_actions().iter().position(|&x| x == a) {
                Some(index) => { path.push(index); self.game.play(index); }
                None => { self.game.back_to_root(); return Ok(None); }
            }
        }
        self.game.back_to_root();
        Ok(Some(path))
    }
    /// As path_for, but a bet, raise or all-in the tree does not have is read as the closest one it has at that point,
    /// when that is within a factor of 1.6 of the real amount (a bet of 29 as 33, never a bet of 10 as 33). Also
    /// returns each step read that way: (step, real amount, amount in the tree). For an answer at once from a street
    /// already solved, while the real amounts are solved exactly.
    pub fn path_near(&mut self, json: &str) -> Result<Option<(Vec<usize>, Vec<(usize, i32, i32)>)>, String> {
        let i: Input = serde_json::from_str(json).map_err(|e| e.to_string())?;
        if key_of(&i) != self.key { return Ok(None); }
        let sized = |a: &Action| match a { Action::Bet(v) | Action::Raise(v) | Action::AllIn(v) => Some(*v), _ => None };
        let (mut path, mut near) = (Vec::new(), Vec::new());
        self.game.back_to_root();
        for (k, m) in i.line.iter().enumerate() {
            let a = decode(m)?;
            if self.game.is_terminal_node() || self.game.is_chance_node() { self.game.back_to_root(); return Ok(None); }
            let actions = self.game.available_actions();
            let index = match actions.iter().position(|&x| x == a) {
                Some(index) => index,
                None => {
                    let Some(want) = sized(&a).filter(|&w| w > 0) else { self.game.back_to_root(); return Ok(None) };
                    let off = |v: i32| (v as f64 / want as f64).ln().abs();
                    let best = actions.iter().enumerate().filter_map(|(j, x)| sized(x).map(|v| (j, v)))
                        .min_by(|a, b| off(a.1).partial_cmp(&off(b.1)).unwrap_or(std::cmp::Ordering::Equal));
                    match best {
                        Some((j, v)) if off(v) <= 1.6f64.ln() => { near.push((k, want, v)); j }
                        _ => { self.game.back_to_root(); return Ok(None); }
                    }
                }
            };
            path.push(index); self.game.play(index);
        }
        self.game.back_to_root();
        Ok(Some((path, near)))
    }
    pub fn finish(&mut self) -> Result<String, String> { let path = self.path.clone(); self.answer(&path) }
    /// The path to the decision this spot was built for.
    pub fn path(&self) -> Vec<usize> { self.path.clone() }
    /// Your strategy at the decision reached by `path`, from the solved tree. Can be called again for another path.
    pub fn answer(&mut self, path: &[usize]) -> Result<String, String> {
        if !self.finalized { finalize(&mut self.game); self.finalized = true; }
        self.game.apply_history(path);
        if self.game.is_terminal_node() || self.game.is_chance_node() || self.game.current_player()!=self.hero {
            return Err("Not a decision node".into());
        }
        self.game.cache_normalized_weights();
        if self.game.normalized_weights(self.hero)[self.hand] <= 1e-12 {
            return Err("Your hand has zero reach on this line. Edit the ranges/tree.".into());
        }
        let n=self.game.private_cards(self.hero).len();
        let strategy=self.game.strategy();
        let ev=self.game.expected_values_detail(self.hero);
        let choices:Vec<Choice>=self.game.available_actions().iter().enumerate().map(|(j,&a)|{
            let (kind,amount)=kind(a);
            Choice{kind,amount,frequency:strategy[j*n+self.hand],ev:ev[j*n+self.hand]}
        }).collect();
        serde_json::to_string(&choices).map_err(|e|e.to_string())
    }
    /// After answer(): the strategy of every hand in your range and both ranges at this decision, by starting-hand
    /// class on the 13×13 grid (row-major, A first; pairs on the diagonal, suited above it, offsuit below).
    /// Weights are the share of a class's live combos still in the range on this line (0 to 1); a class's strategy
    /// is the average over its combos, weighted by how often each reaches here.
    pub fn grid(&self) -> Result<String, String> {
        let class = |(a, b): (Card, Card)| -> usize {
            let (x, y) = (12 - (a >> 2) as usize, 12 - (b >> 2) as usize);
            let (hi, lo) = if x <= y { (x, y) } else { (y, x) };
            if hi == lo { hi * 14 } else if a & 3 == b & 3 { hi * 13 + lo } else { lo * 13 + hi }
        };
        let board = self.game.current_board();
        let live = |(a, b): (Card, Card)| !board.contains(&a) && !board.contains(&b);
        let shares = |player: usize| -> Vec<f32> {
            let (mut sum, mut n) = (vec![0f32; 169], vec![0f32; 169]);
            for (h, &cards) in self.game.private_cards(player).iter().enumerate() {
                if !live(cards) { continue; }
                let k = class(cards); sum[k] += self.game.weights(player)[h]; n[k] += 1.0;
            }
            sum.iter().zip(&n).map(|(s, n)| if *n > 0.0 { (s / n * 1000.0).round() / 1000.0 } else { 0.0 }).collect()
        };
        let cards = self.game.private_cards(self.hero);
        let (n, actions) = (cards.len(), self.game.available_actions());
        let strategy = self.game.strategy();
        let mut mix = vec![vec![0f32; actions.len()]; 169];
        let mut reach = vec![0f32; 169];
        for (h, &c) in cards.iter().enumerate() {
            let w = self.game.weights(self.hero)[h];
            if !live(c) || w <= 0.0 { continue; }
            let k = class(c); reach[k] += w;
            for j in 0..actions.len() { mix[k][j] += w * strategy[j * n + h]; }
        }
        let mix: Vec<Value> = mix.iter().zip(&reach).map(|(m, r)| if *r > 0.0 {
            Value::Array(m.iter().map(|x| json!((x / r * 1000.0).round() / 1000.0)).collect()) } else { Value::Null }).collect();
        let acts: Vec<Value> = actions.iter().map(|&a| { let (k, x) = kind(a); json!({"kind": k, "amount": x}) }).collect();
        serde_json::to_string(&json!({"actions": acts, "hero": self.hero, "strategy": mix,
            "weights": [shares(0), shares(1)]})).map_err(|e| e.to_string())
    }
}
