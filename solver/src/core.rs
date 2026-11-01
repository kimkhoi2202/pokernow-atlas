use postflop_solver::*;
use serde::{Deserialize, Serialize};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Input {
    board: Vec<String>, ranges: [String; 2], pot: i32, stack: i32,
    hero: usize, hole: [String; 2], line: Vec<Move>,
    bet_sizes: String, raise_sizes: String, rake: f64, rake_cap: f64,
}
#[derive(Deserialize)]
struct Move { kind: String, amount: i32 }
#[derive(Serialize)]
struct Choice { kind: &'static str, amount: i32, frequency: f32, ev: f32 }

/// One heads-up decision: the browser (WASM) and the Mac helper (native, threaded) both run this.
pub struct Spot { pub game: PostFlopGame, hero: usize, hand: usize, path: Vec<usize> }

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
        let config = TreeConfig { initial_state: state, starting_pot:i.pot, effective_stack:i.stack,
            rake_rate:i.rake, rake_cap:i.rake_cap, flop_bet_sizes:[sizes.clone(),sizes.clone()],
            turn_bet_sizes:[sizes.clone(),sizes.clone()], river_bet_sizes:[sizes.clone(),sizes],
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
        if path.len()%2!=i.hero {
            return Err("Waiting for the public action log to match your turn".into());
        }
        Ok(Spot {game,hero:i.hero,hand,path})
    }
    pub fn finish(&mut self) -> Result<String, String> {
        finalize(&mut self.game);
        self.game.apply_history(&self.path);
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
}
