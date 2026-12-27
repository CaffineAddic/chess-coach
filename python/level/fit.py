#!/usr/bin/env python3
"""Fit the "you played like a 1600" curve from the samples made by sample.py.

    python fit.py *.jsonl           # writes curve.json and prints how well it holds up

1. Regress rating on accuracy and log(average centipawn loss + 5) to get one quality score per game.
2. Take the median score per 100-point rating band, game length and result (win or loss).
3. Fit that median as a straight line in rating, log(own moves) and result, then invert it for the rating.
"""
import concurrent.futures as cf, json, sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from lichess_coach import START_EVAL, game_accuracy, win_pct

LENGTHS = ((10, 18), (18, 24), (24, 32), (32, 42), (42, 200))


def clamp(x):
    return max(-1000, min(1000, x))


def features(line):
    """One row per player: is rapid, rating, accuracy, average centipawn loss, own moves, result."""
    speed, white, black, result, evals = json.loads(line)
    cps = [START_EVAL] + evals
    wps = [win_pct(c) for c in cps]
    rows = []
    for is_white, rating in ((True, white), (False, black)):
        s = 1 if is_white else -1
        loss = [max(0, clamp(s * cps[i]) - clamp(s * cps[i + 1])) for i in range(0 if is_white else 1, len(evals), 2)]
        if len(loss) < 10:
            continue
        score = 0.5 if result == "1/2-1/2" else float((result == "1-0") == is_white)
        rows.append((speed == "rapid", rating, game_accuracy(wps, is_white), np.mean(loss), len(loss), score))
    return rows


def fit(name, data):
    data = data[(data[:, 1] >= 600) & (data[:, 1] <= 2600)]
    rating, acc, acpl, moves, score = data[:, 1:].T
    X = np.c_[acc, np.log(acpl + 5), np.ones(len(data))]
    weights = np.linalg.lstsq(X, rating, rcond=None)[0]
    quality = X[:, :2] @ weights[:2]
    cells = []
    for band in range(700, 2600, 100):
        for lo, hi in LENGTHS:
            for r in (0, 1):
                pick = (abs(rating - band) < 50) & (moves >= lo) & (moves < hi) & (score == r)
                if pick.sum() >= 40:
                    cells.append((band, np.log(moves[pick].mean()), r, np.median(quality[pick]), pick.sum() ** 0.5))
    band, length, result, median, w = np.array(cells).T
    M = np.c_[np.ones(len(band)), band, length, result]
    k = np.linalg.lstsq(M * w[:, None], median * w, rcond=None)[0]
    level = (quality - k[0] - k[2] * np.log(moves) - k[3] * score) / k[1]
    print(f"{name}: {len(data)} player-games, correlation of one game with rating {np.corrcoef(quality, rating)[0, 1]:.2f}")
    for b in range(800, 2600, 400):
        q = np.percentile(level[abs(rating - b) < 100], [25, 50, 75]).round().astype(int)
        print(f"  rated {b}: median level {q[1]}, half of games between {q[0]} and {q[2]}")
    return dict(acc=weights[0], acpl=weights[1], k0=k[0], rating=k[1], len=k[2], win=k[3], n=len(data))


def main(files):
    lines = [line for f in files for line in open(f)]
    with cf.ProcessPoolExecutor() as pool:
        data = np.array([row for rows in pool.map(features, lines, chunksize=500) for row in rows], float)
    curve = {name: {k: round(float(v), 6) for k, v in fit(name, data[data[:, 0] == flag]).items()}
             for name, flag in (("rapid", 1), ("blitz", 0))}
    Path(__file__).with_name("curve.json").write_text(json.dumps(curve, indent=1) + "\n")


if __name__ == "__main__":
    main(sys.argv[1:])
