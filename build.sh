#!/bin/sh
# Bundle the browser app and copy the Stockfish engine into public/.
set -e
npx esbuild src/app.js --bundle --format=esm --minify --target=es2022 --outfile=public/app.js
mkdir -p public/engine
cp node_modules/stockfish/bin/stockfish-19-lite-single.js node_modules/stockfish/bin/stockfish-19-lite-single.wasm public/engine/
cp node_modules/stockfish/Copying.txt public/engine/COPYING.txt
npx esbuild src/player-standalone.js --bundle --format=iife --minify --target=es2020 --outfile=public/player.js
