#!/bin/sh
# Rebuilds Public/lib/three.min.js: only the parts of three.js listed in three-entry.js, as a global THREE.
set -e
cd "$(dirname "$0")"
T=$(mktemp -d)
npm i -s --no-save --prefix "$T" three@0.187.0 esbuild@0.25
cp three-entry.js "$T/"
"$T/node_modules/.bin/esbuild" "$T/three-entry.js" --bundle --minify --format=iife --global-name=THREE --legal-comments=none \
  --banner:js='/* three.js r187 (subset), MIT License, Copyright 2010-2026 three.js authors */' --outfile=../Public/lib/three.min.js
rm -rf "$T"
