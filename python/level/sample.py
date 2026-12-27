#!/usr/bin/env python3
"""Sample rapid and blitz games with computer analysis from Lichess's open database (CC0).

    python sample.py 2026-11 60     # month, seconds to stream for; writes 2026-11.jsonl

Streams the monthly dump and stops after the given time, so nothing large is stored.
Each line is [speed, white rating, black rating, result, evals in centipawns]. No player names are kept.
"""
import io, json, re, sys, time, urllib.request
from pathlib import Path

import zstandard

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from lichess_coach import MATE_CP

URL = "https://database.lichess.org/standard/lichess_db_standard_rated_{}.pgn.zst"
EVAL = re.compile(r"\[%eval (#?)(-?[\d.]+)")


def cp(mate, value):
    v = float(value)
    return round((MATE_CP - abs(v)) * (1 if v > 0 else -1) if mate else v * 100)


def main(month, seconds):
    req = urllib.request.Request(URL.format(month), headers={"User-Agent": "chess-level/0.1"})
    raw = zstandard.ZstdDecompressor().stream_reader(urllib.request.urlopen(req), read_size=1 << 20)
    head, seen, kept, start = {}, 0, 0, time.time()
    with open(f"{month}.jsonl", "w") as out:
        for line in io.TextIOWrapper(raw, encoding="utf-8"):
            if line[0] == "[":
                key, _, value = line[1:].partition(" ")
                head[key] = value.strip()[1:-2]
                continue
            if line[0] != "1":
                continue
            seen += 1
            game, head = head, {}
            if seen % 5000 == 0 and time.time() - start > seconds:
                break
            event = game.get("Event", "")
            speed = "rapid" if "Rated Rapid " in event else "blitz" if "Rated Blitz " in event else None
            if not speed or "%eval" not in line:
                continue
            evals = [cp(*m) for m in EVAL.findall(line)]
            if len(evals) < 20:
                continue
            try:
                row = [speed, int(game["WhiteElo"]), int(game["BlackElo"]), game["Result"], evals]
            except (KeyError, ValueError):
                continue
            out.write(json.dumps(row) + "\n")
            kept += 1
    print(f"{month}: {seen} games read, {kept} kept")


if __name__ == "__main__":
    main(sys.argv[1], int(sys.argv[2]) if len(sys.argv) > 2 else 60)
