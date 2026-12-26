#!/usr/bin/env python3
"""What is normal at each rating? Averages of every habit from random Lichess games, by rating band and speed.
Reads the start of a monthly file from database.lichess.org (CC0) as a stream and stops when every band is full, or after 260,000 games.
Usage: python3 population.py 2026-11 [games per band]      needs: pip install zstandard"""
import collections, concurrent.futures as cf, io, json, os, re, sys, urllib.request
import chess.pgn, numpy as np, zstandard
import features as F

BANDS = list(range(700, 2500, 200)); SPEEDS = {"Bullet": "bullet", "Blitz": "blitz", "Rapid": "rapid"}


def job(a):
    key, text, white = a
    g = chess.pgn.read_game(io.StringIO(text)); x = F.game_features(list(g.mainline_moves()), white) if g else None
    return key, x


def sample(month, want):
    r = urllib.request.urlopen(urllib.request.Request(f"https://database.lichess.org/standard/lichess_db_standard_rated_{month}.pgn.zst", headers={"User-Agent": "chess-legend-match/0.2"}))
    t = io.TextIOWrapper(zstandard.ZstdDecompressor().stream_reader(r), encoding="utf-8"); n = collections.Counter(); h = {}; seen = 0
    for line in t:
        if line[0] == "[": k, _, v = line[1:].partition(" "); h[k] = v.strip()[1:-2]; continue
        if line[0] != "1": continue
        seen += 1; sp = next((s for k, s in SPEEDS.items() if f"Rated {k} " in h.get("Event", "")), None)
        try: w, b = int(h["WhiteElo"]), int(h["BlackElo"])
        except (KeyError, ValueError): h = {}; continue
        band = 200 * round((w + 100) / 200) - 100    # bands are centred on 700, 900, 1100 ...
        if sp and abs(w - b) <= 150 and BANDS[0] <= band <= BANDS[-1] and n[sp, band] < want:
            n[sp, band] += 1; yield (sp, band), re.sub(r"\{[^}]*\}", "", line), n[sp, band] % 2 == 1
        h = {}
        if seen % 20000 == 0:
            print(seen, "games read,", sum(n.values()), "kept", file=sys.stderr)
            if len(n) == len(BANDS) * len(SPEEDS) and min(n.values()) >= want or seen >= 260000: return


def main():
    month, want = sys.argv[1], int(sys.argv[2]) if len(sys.argv) > 2 else 2000
    X = collections.defaultdict(list)
    with cf.ProcessPoolExecutor() as ex:
        for key, x in ex.map(job, list(sample(month, want)), chunksize=50):
            if x: X[key].append(x)
    out = {"source": f"database.lichess.org {month}", "features": F.NAMES, "bands": BANDS, "games": {}, "center": {}}
    for sp in SPEEDS.values():
        out["center"][sp] = [np.round(np.nanmean(np.array(X[sp, b], float), 0), 4).tolist() if len(X[sp, b]) >= 300 else None for b in BANDS]
        out["games"][sp] = [len(X[sp, b]) for b in BANDS]
    json.dump(out, open(os.path.join(F.HERE, "population.json"), "w")); print(out["games"])


if __name__ == "__main__": main()
