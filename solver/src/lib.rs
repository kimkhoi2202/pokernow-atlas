mod core;
use crate::core::Spot;
use postflop_solver::*;
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
pub struct Solver { spot: Spot }

#[wasm_bindgen]
impl Solver {
    #[wasm_bindgen(constructor)]
    pub fn new(json: &str) -> Result<Solver, JsValue> {
        Spot::create(json).map(|spot| Solver { spot }).map_err(|e| JsValue::from_str(&e))
    }
    pub fn memory(&self) -> f64 {self.spot.game.memory_usage().1 as f64}
    pub fn allocate(&mut self) {self.spot.allocate(true);}
    pub fn step(&self, iteration:u32) {solve_step(&self.spot.game,iteration);}
    pub fn gap(&self) -> f32 {compute_exploitability(&self.spot.game)}
    pub fn finish(&mut self) -> Result<String, JsValue> {self.spot.finish().map_err(|e| JsValue::from_str(&e))}
    pub fn grid(&self) -> Result<String, JsValue> {self.spot.grid().map_err(|e| JsValue::from_str(&e))}
    /// After a zero-reach finish: the steps to hold for a new solve, as JSON ("[]" when none).
    pub fn locks(&mut self) -> String {let path=self.spot.path();serde_json::to_string(&self.spot.locks_needed(&path)).unwrap_or_else(|_| "[]".into())}
}
