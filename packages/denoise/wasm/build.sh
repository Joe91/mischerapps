#!/bin/sh
# Rebuilds ../df3.wasm: DeepFilterNet3 with its model compiled in, no JS glue needed.
# Only needed after changing this crate; the built file is committed (the Docker build has no Rust).
#   rustup target add wasm32-unknown-unknown
#   packages/denoise/wasm/build.sh
# Cargo.lock comes from DeepFilterNet itself: newer tract versions do not build with its ndarray.
set -eu
cd "$(dirname "$0")"

# tract-linalg 0.21.4 has no kernels for WASM; with ours (tract-linalg/) the model runs 2.3x as fast, with identical output
CRATE=tract-linalg-0.21.4
SHA256=b58f074c94c74ea736a75b7ac6f696add05c62fc4745d1c420cf7d4d42eb7b2b
mkdir -p vendor
[ -f "vendor/$CRATE.crate" ] || curl -fsSL -o "vendor/$CRATE.crate" "https://static.crates.io/crates/tract-linalg/$CRATE.crate"
echo "$SHA256  vendor/$CRATE.crate" | sha256sum -c -
rm -rf "vendor/$CRATE"
tar xzf "vendor/$CRATE.crate" -C vendor
cp tract-linalg/wasm.rs "vendor/$CRATE/src/"
patch -d "vendor/$CRATE" -p1 < tract-linalg/lib.patch

RUSTFLAGS="-C target-feature=+simd128" cargo build --release --locked --target wasm32-unknown-unknown
cp target/wasm32-unknown-unknown/release/df3_wasm.wasm ../df3.wasm
ls -l ../df3.wasm
