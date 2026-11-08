Atlas bundles postflop-solver by Wataru Inariba, AGPL-3.0-or-later.
Upstream: https://github.com/b-inary/postflop-solver
Pinned commit: 9d1509fe5077d019825f833eed04b16d342dfda1

Source and build instructions are in the solver folder distributed alongside this extension.
Three explicit raw-pointer references were added for current Rust compiler compatibility, and the compressed-storage encoders store values too close to zero to scale as zeros instead of trapping. The wrapper is in solver/src/lib.rs.
