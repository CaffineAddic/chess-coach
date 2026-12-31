// The JavaScript network must give the same answers as PyTorch. Vectors come from blunder.export_js in the training repo.
import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { Chess } from "chess.js";
import { encode, runNet, scalars, parseModel, blunderChance } from "../src/blunder.js";

const file = readFileSync(new URL("../public/model/blunder.bin", import.meta.url));
const model = parseModel(file.buffer.slice(file.byteOffset, file.byteOffset + file.length));
const games = JSON.parse(readFileSync(new URL("./blunder-vectors.json", import.meta.url)));

test("same board, same network output and same final chance as PyTorch", () => {
  let n = 0, worst = 0, ms = 0;
  for (const g of games) {
    const c = new Chess(), fens = [], check = [];
    for (const s of g.sans) { fens.push(c.fen()); check.push(c.inCheck()); c.move(s); }
    const game = { ...g, fens };
    for (const { ply, x, net, p } of g.at) {
      const [me, opp] = ply % 2 ? [g.black_elo, g.white_elo] : [g.white_elo, g.black_elo];
      const mine = encode(fens[ply], g.ucis[ply - 1], check[ply]);
      assert.deepEqual([...mine], x, `board at ply ${ply}`);
      const t = performance.now(), got = runNet(model, mine, scalars(game, ply, me, opp)); ms += performance.now() - t;
      worst = Math.max(worst, Math.abs(got - net), Math.abs(blunderChance(model, game, ply, check[ply], me, opp) - p)); n++;
    }
  }
  console.log(`${n} positions, largest difference ${worst.toFixed(5)}, ${(ms / n).toFixed(0)} ms each`);
  assert.ok(n > 100 && worst < 0.005);
});
