#!/usr/bin/env bash
# Run in a disposable checkout of Luma v3.26.0.
set -euo pipefail
sdk=$(realpath "${1:?Pass the path to a disposable Luma checkout}")
cd "$(dirname "$0")"
node --test demo.test.mjs
tests="$sdk/widget-runtime/tests"
cp house_control.rs house-control-status.lua preview.json "$tests/"
node --input-type=module -e '
  import { bindings } from "./demo.mjs"
  console.log(JSON.stringify(bindings("http://192.168.1.10:8787")))
' > "$tests/house-bindings.json"
cargo test --locked --manifest-path "$sdk/Cargo.toml" -p luma-widget-runtime --test house_control
