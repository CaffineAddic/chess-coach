#!/usr/bin/env python3
"""Which chess legend do you play like? Open method, open data, and it says so when nothing fits.

  python3 legend_match.py match USERNAME            download from Lichess and write USERNAME-legend.html
  python3 legend_match.py match NAME --pgn FILE     use a PGN file (Lichess or Chess.com export)
  python3 legend_match.py legends DIR               rebuild the legend profiles from DIR/<Name>.pgn
  python3 legend_match.py peers DIR                 re-measure how much players differ from DIR/*.pgn (first line: %username)
  python3 population.py 2026-11                     re-measure what is normal at each rating
  python3 legend_match.py export FILE               write the profiles for the browser version
  python3 legend_match.py validate DIR              how often is a legend recognised from games it hasn't seen?
"""
import argparse, concurrent.futures as cf, glob, html, json, os, random, re, sys, urllib.request
import numpy as np
import features as F
import report
from match import center_scale, zscores, whitener, similarity, overall, normal_for, IX

HERE = os.path.dirname(os.path.abspath(__file__)); PROFILES = os.path.join(HERE, "profiles.json"); POPULATION = os.path.join(HERE, "population.json")
LEGENDS = {  # file: (name, how the PGN spells it, one line)
    "Morphy": ("Paul Morphy", "Morphy", "Fast development, open lines, straight at the king"),
    "Lasker": ("Emanuel Lasker", "Lasker, ?Em", "The fighter who made positions awkward for the other side"),
    "Capablanca": ("José Raúl Capablanca", "Capablanca", "Simple moves, clean endings"),
    "Alekhine": ("Alexander Alekhine", "Alekhine", "Attacks built up over the whole board"),
    "Botvinnik": ("Mikhail Botvinnik", "Botvinnik", "Prepared, structured, strategic"),
    "Tal": ("Mikhail Tal", "Tal, ?M", "Sacrifice first, let them solve it"),
    "Petrosian": ("Tigran Petrosian", "Petrosian, ?T", "Stops your plan before you have it"),
    "Spassky": ("Boris Spassky", "Spassky", "Universal, at home in open attacking play"),
    "Fischer": ("Bobby Fischer", "Fischer, ?R", "Principled openings and relentless accuracy"),
    "Karpov": ("Anatoly Karpov", "Karpov, ?A", "Small advantages, slowly squeezed"),
    "Kasparov": ("Garry Kasparov", "Kasparov, ?G", "Initiative and deep preparation"),
    "PolgarJ": ("Judit Polgar", "Polgar, ?J", "1.e4 and an attack"),
    "Anand": ("Viswanathan Anand", "Anand, ?V", "Fast, intuitive, good at everything"),
    "Kramnik": ("Vladimir Kramnik", "Kramnik, ?V", "Solid openings and early queen trades"),
    "Carlsen": ("Magnus Carlsen", "Carlsen, ?M", "Plays on in equal positions until you crack"),
    "Nakamura": ("Hikaru Nakamura", "Nakamura, ?H", "Resourceful, practical, at his best in fast games")}


def _load(job):
    path, pat, limit = job
    G = F.read_games(open(path, encoding="latin-1").read(), pat, limit, random.Random(7))
    return np.array([x for x in (F.game_features(*g[:2]) for g in G) if x], float)


def load_many(jobs):
    with cf.ProcessPoolExecutor() as ex: return list(ex.map(_load, jobs))


def legend_games(d): return load_many([(os.path.join(d, k + ".pgn"), v[1], 500) for k, v in LEGENDS.items()])


def save(part):
    p = json.load(open(PROFILES)) if os.path.exists(PROFILES) else {}
    p.update(part); json.dump(p, open(PROFILES, "w"), indent=1)


def cmd_legends(a):
    X = legend_games(a.dir); c, s = center_scale(X)
    save({"features": F.NAMES, "legends": {"center": c.tolist(), "scale": s.tolist(), "z": {k: zscores(x, c, s).tolist() for k, x in zip(LEGENDS, X)},
          "avg": {k: np.nanmean(x, 0).tolist() for k, x in zip(LEGENDS, X)}, "games": {k: len(x) for k, x in zip(LEGENDS, X)}}})


def cmd_peers(a):
    """How much players differ from each other on every habit. Where they are centred comes from population.json."""
    jobs = [(f, re.escape(open(f, encoding="utf-8").readline()[1:].strip()) + "$", 60) for f in sorted(glob.glob(os.path.join(a.dir, "*.pgn")))]
    G = [[(F.game_features(*g[:2]), g[2:]) for g in F.read_games(open(f, encoding="utf-8").read(), pat, n)] for f, pat, n in jobs]
    G = [[g for g in x if g[0]] for x in G]; G = [x for x in G if len(x) >= 25]; X = [np.array([g[0] for g in x], float) for x in G]
    s = center_scale(X)[1]; pop = json.load(open(POPULATION)); Z = np.array(list(json.load(open(PROFILES))["legends"]["z"].values()))
    top = [overall(zscores(x, normal_for(pop, [g[1] for g in y]), s), Z).max() for x, y in zip(X, G)]   # how close the nearest legend usually is
    save({"peers": {"players": len(X), "games": int(sum(map(len, X))), "scale": s.tolist(), "typical_top": round(float(np.median(top)), 2)}})


def cmd_validate(a):
    X, rng = legend_games(a.dir), np.random.default_rng(3); res = {}
    for n in (40, 100, 200):
        ok = ok3 = t = 0
        for _ in range(25):
            tr, te = [], []
            for x in X:
                p = rng.permutation(len(x)); c = min(n, len(p) // 2); te.append(x[p[:c]]); tr.append(x[p[c:]])
            c, s = center_scale(tr); Z = np.array([zscores(x, c, s) for x in tr])
            for i, x in enumerate(te):
                o = np.argsort(-overall(zscores(x, c, s), Z)); ok += o[0] == i; ok3 += i in o[:3]; t += 1
        res[str(n)] = [round(float(ok / t), 2), round(float(ok3 / t), 2)]
    for key, (_, fs) in F.AREAS.items():
        ix = [F.NAMES.index(f) for f in fs]; ok = ok3 = t = 0
        for _ in range(25):
            tr, te = [], []
            for x in X:
                p = rng.permutation(len(x)); c = min(200, len(p) // 2); te.append(x[p[:c]][:, ix]); tr.append(x[p[c:]][:, ix])
            c, s = center_scale(tr); Z = np.array([zscores(x, c, s) for x in tr]); W = whitener(Z)
            for i, x in enumerate(te):
                o = np.argsort(-similarity(zscores(x, c, s), Z, W)); ok += o[0] == i; ok3 += i in o[:3]; t += 1
        res[key] = [round(float(ok / t), 2), round(float(ok3 / t), 2)]
    save({"validation": res}); print(res)


def analyse(X, p, center, part=None):
    """Rank the legends for one part of the game, or overall."""
    c, s = center, np.array(p["peers"]["scale"]); names = list(p["legends"]["z"])
    Z = np.array(list(p["legends"]["z"].values()))
    if part: ix = IX[part]; W = whitener(Z[:, ix]); score = lambda v: similarity(v[ix], Z[:, ix], W)
    else: score = lambda v: overall(v, Z)
    z = zscores(X, c, s); sim = score(z); rng = np.random.default_rng(1); wins = np.zeros(len(names))
    for _ in range(500): wins[int(np.argmax(score(zscores(X[rng.integers(0, len(X), len(X))], c, s))))] += 1
    o = np.argsort(-sim)
    r = {"n": len(X), "z": z, "mean": np.nanmean(X, 0), "center": c, "order": [names[i] for i in o], "sim": {names[i]: float(sim[i]) for i in o}, "wins": {names[i]: float(wins[i] / 500) for i in o}}
    if not part:
        r["one_pool"] = names[int(np.argmax(similarity(z, Z, whitener(Z))))]     # the other way to do it: all habits in one pool
    return r


def reasons(z, zl, sign=1, k=5):
    """Habits where both are unusual in the same direction (sign 1) or opposite directions (sign -1)."""
    v = [(min(abs(a), abs(b)), i) for i, (a, b) in enumerate(zip(z, zl)) if a * b * sign > 0 and min(abs(a), abs(b)) >= 0.35]
    return [i for _, i in sorted(v, reverse=True)[:k]]


def fmt(name, v): return f"{v:.0f}" if name == "length" else f"{v:.2f}" if name in ("early_queen", "pawn_storm", "king_attack", "space", "tension", "bishop_pair", "shield", "king_walks", "pressure_allowed") else f"{v:.1f}" if name == "pieces_left" else f"{100 * v:.0f}%"


def cmd_match(a):
    p = json.load(open(PROFILES))
    if a.pgn: text = open(a.pgn, encoding="utf-8").read()
    else:
        u = f"https://lichess.org/api/games/user/{a.name}?max={a.max}&perfType=rapid&clocks=false&evals=false&opening=false"
        text = urllib.request.urlopen(urllib.request.Request(u, headers={"User-Agent": "chess-legend-match/0.1", "Accept": "application/x-chess-pgn"}), timeout=300).read().decode()
    blocks = [b for b in re.split(r"\n(?=\[Event )", text.replace("\r", "").strip()) if "[White " in b]
    day = lambda b: (re.search(r'\[(?:UTCDate|Date) "([^"]*)"', b) or [0, ""])[1] + (re.search(r'\[UTCTime "([^"]*)"', b) or [0, ""])[1]
    G = [(F.game_features(*g[:2]), g[2:]) for g in F.read_games("\n".join(sorted(blocks, key=day)), re.escape(a.name) + "$")]     # oldest first
    G = [g for g in G if g[0]]; X = np.array([g[0] for g in G], float); meta = [(a.rating or g[1][0], g[1][1]) for g in G]
    if len(X) < 40: sys.exit(f"Only {len(X)} usable games. At least 40 are needed.")
    pop = json.load(open(POPULATION)); c = normal_for(pop, meta); r = analyse(X, p, c); r["areas"] = {k: analyse(X, p, c, k) for k in F.AREAS}
    r["rating"] = round(float(np.median([m[0] or 1500 for m in meta]))); r["pop_games"] = sum(map(sum, pop["games"].values()))
    if len(X) >= 160: h = len(X) // 2; r["halves"] = [analyse(X[:h], p, normal_for(pop, meta[:h]))["order"][:3], analyse(X[h:], p, normal_for(pop, meta[h:]))["order"][:3]]
    for k in r["order"][:6]: print(f"{LEGENDS[k][0]:24} similarity {r['sim'][k]:+.2f}   first in {100 * r['wins'][k]:.0f}% of resamples")
    for k, q in r["areas"].items(): print(f"  {F.AREAS[k][0]:22}", ", ".join(f"{LEGENDS[n][0]} {q['sim'][n]:+.2f} ({100 * q['wins'][n]:.0f}%)" for n in q["order"][:3]))
    print("older and newer halves:", r.get("halves"))
    print("unusual:", ", ".join(f"{F.NAMES[i]} {r['z'][i]:+.1f}" for i in np.argsort(-abs(r["z"]))[:9]))
    out = a.out or f"{a.name}-legend.html"; open(out, "w", encoding="utf-8").write(report.page(a.name, r, p, LEGENDS, reasons, fmt)); print("wrote", out)


def cmd_export(a):
    """One JSON file with everything the browser version needs."""
    p, pop = json.load(open(PROFILES)), json.load(open(POPULATION)); r4 = lambda v: [round(x, 4) for x in v]
    out = {"features": [[k, v[0], report._second(v[1]), report._second(v[2]), v[1], v[2].replace('your king', 'the king')] for k, v in F.FEATURES.items()], "areas": [[k, v[0], v[1]] for k, v in F.AREAS.items()],
           "legends": [{"name": v[0], "blurb": v[2], "games": p["legends"]["games"][k], "z": r4(p["legends"]["z"][k]), "avg": r4(p["legends"]["avg"][k])} for k, v in LEGENDS.items()],
           "scale": [round(x, 6) for x in p["peers"]["scale"]], "population": {k: pop[k] for k in ("source", "bands", "games", "center")}, "typical_top": p["peers"]["typical_top"], "validation": p["validation"]}
    json.dump(out, open(a.file, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":")); print(a.file, os.path.getsize(a.file))


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter); sp = ap.add_subparsers(required=True)
    q = sp.add_parser("match"); q.add_argument("name"); q.add_argument("--pgn"); q.add_argument("--out"); q.add_argument("--max", type=int, default=500); q.add_argument("--rating", type=int, help="your Lichess rating, if the PGN has none"); q.set_defaults(f=cmd_match)
    q = sp.add_parser("legends"); q.add_argument("dir"); q.set_defaults(f=cmd_legends)
    q = sp.add_parser("peers"); q.add_argument("dir"); q.set_defaults(f=cmd_peers)
    q = sp.add_parser("validate"); q.add_argument("dir"); q.set_defaults(f=cmd_validate)
    q = sp.add_parser("export"); q.add_argument("file"); q.set_defaults(f=cmd_export)
    a = ap.parse_args(); a.f(a)


if __name__ == "__main__": main()
