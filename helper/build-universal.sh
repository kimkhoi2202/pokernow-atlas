#!/bin/sh
# Build one helper binary that runs on Apple-silicon and Intel Macs (macOS 11 or later), then sign it ad hoc
# so macOS accepts the combined file. Output: helper/atlas-helper (shipped in the release ZIP).
set -e
here="$(cd "$(dirname "$0")" && pwd)"
rustup target add aarch64-apple-darwin x86_64-apple-darwin >/dev/null
for target in aarch64-apple-darwin x86_64-apple-darwin; do
  MACOSX_DEPLOYMENT_TARGET=11.0 cargo build --release --locked --target "$target" --manifest-path "$here/Cargo.toml"
done
lipo -create -output "$here/atlas-helper" \
  "$here/target/aarch64-apple-darwin/release/atlas-helper" "$here/target/x86_64-apple-darwin/release/atlas-helper"
codesign --force --sign - "$here/atlas-helper"
lipo -info "$here/atlas-helper"
