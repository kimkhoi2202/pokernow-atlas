"""Reproduce the bundled solver from the included, pinned Rust sources."""
from pathlib import Path
import subprocess

root=Path(__file__).resolve().parents[1]
subprocess.run(['rustup','target','add','wasm32-unknown-unknown'],check=True)
subprocess.run(['cargo','build','--locked','--release','--target','wasm32-unknown-unknown','--manifest-path',str(root/'solver/Cargo.toml')],check=True)
subprocess.run(['wasm-bindgen','--target','web','--out-dir',str(root/'extension/solver'),str(root/'solver/target/wasm32-unknown-unknown/release/atlas_solver.wasm')],check=True)
