"""Turn chess games into style features. No engine needed: these describe HOW someone plays, not how well."""
import io, os, re
import chess, chess.pgn

HERE = os.path.dirname(os.path.abspath(__file__))
VAL = {1: 1, 2: 3, 3: 3, 4: 5, 5: 9}
# name: (what it means, text when the player does more of it, text when the player does less)
FEATURES = {
    "gambit": ("Pawns given up by move 10", "gambles a pawn in the opening more often", "rarely gives up a pawn in the opening"),
    "e4": ("Opens 1.e4 as White", "opens 1.e4 more often", "opens 1.e4 less often"),
    "early_queen": ("Queen moves by move 10", "brings the queen out early", "keeps the queen home in the opening"),
    "fianchetto": ("Bishop on the long diagonal by move 12", "puts bishops on the long diagonal", "rarely fianchettoes"),
    "castle_early": ("Castled by move 10", "castles early", "castles late or not at all"),
    "castle_long": ("Castles queenside", "castles queenside more often", "almost never castles queenside"),
    "opposite": ("Kings on opposite wings", "gets kings castled on opposite sides", "avoids kings on opposite sides"),
    "pawn_storm": ("Pawns pushed at the enemy king by move 25", "throws pawns at the enemy king", "leaves the pawns near the enemy king alone"),
    "king_attack": ("Pressure on squares around the enemy king, moves 10 to 30", "aims pieces at the enemy king", "puts little direct pressure on the enemy king"),
    "advance": ("Pieces in the enemy half, moves 10 to 25", "pushes pieces into the enemy half", "keeps pieces on their own side"),
    "space": ("How far the pawns are advanced at move 15", "takes space with pawns", "plays with a compact pawn front"),
    "checks": ("Checks per move", "gives a lot of checks", "gives few checks"),
    "captures": ("Captures per move", "captures often", "captures less, plays quiet moves"),
    "tension": ("Captures available but left alone, moves 8 to 25", "keeps the tension instead of trading", "resolves the tension quickly"),
    "queens_off": ("Queens traded by move 20", "trades queens early", "keeps the queens on"),
    "pieces_left": ("Pieces still on the board at move 20", "keeps pieces on", "trades pieces off quickly"),
    "endgame": ("Games that reach an endgame", "heads for endgames", "finishes before the endgame"),
    "length": ("Length of the game", "plays long games", "plays short games"),
    "pressure_allowed": ("Pressure the opponent gets around your king, moves 10 to 30", "lets the opponent near the king", "keeps the opponent away from the king"),
    "defenders": ("Own pieces guarding the squares around your king", "keeps pieces home to guard the king", "leaves the king with few guards"),
    "shield": ("Pawns still in front of your king at move 20", "keeps the pawns in front of the king", "moves or loses the pawns in front of the king"),
    "retreats": ("Piece moves that go backward", "pulls pieces back and regroups", "rarely moves a piece backward"),
    "king_walks": ("King moves before move 30, without castling", "moves the king around", "leaves the king where it is"),
    "bishop_pair": ("Bishop pair against no pair at move 20", "goes for the bishop pair", "gives up the bishop pair easily"),
}
NAMES = list(FEATURES)
AREAS = {
    "opening": ("In the opening", ["gambit", "e4", "early_queen", "fianchetto", "castle_early", "space"]),
    "attack": ("When you attack", ["castle_long", "opposite", "pawn_storm", "king_attack", "advance", "checks"]),
    "defence": ("When you defend", ["pressure_allowed", "defenders", "shield", "retreats", "king_walks"]),
    "trades": ("Trades and endings", ["captures", "tension", "queens_off", "pieces_left", "endgame", "length", "bishop_pair"]),
}


def _material(b, c):
    return sum(v * len(b.pieces(p, c)) for p, v in VAL.items())


def game_features(moves, white):
    """Features of one game for one side. None where the game was too short to tell."""
    me = chess.WHITE if white else chess.BLACK
    b = chess.Board(); f = dict.fromkeys(NAMES); n = len(moves)
    if n < 30: return None
    f["e4"] = float(moves[0].uci() == "e2e4") if white else None
    q10 = checks = caps = mine = 0; castled = opp_castled = None; castle_ply = None; qoff = endp = None
    fian = 0; storm = 0; ka = []; adv = []; ten = []; pa = []; de = []; back = pm = kw = 0
    for i, m in enumerate(moves):
        no = i // 2 + 1; turn = b.turn; pt = b.piece_type_at(m.from_square)
        if turn == me:
            mine += 1
            cap = b.is_capture(m); caps += cap
            if no <= 10 and pt == chess.QUEEN: q10 += 1
            if pt == chess.KING: kw += no <= 30 and not b.is_castling(m)
            elif pt != chess.PAWN:
                pm += 1; d = chess.square_rank(m.to_square) - chess.square_rank(m.from_square); back += (d < 0) if white else (d > 0)
            if 8 <= no <= 25: ten.append(sum(1 for x in b.generate_legal_captures()) - cap)
        if b.is_castling(m):
            side = "k" if chess.square_file(m.to_square) == 6 else "q"
            if turn == me: castled, castle_ply = side, no
            else: opp_castled = side
        b.push(m)
        if turn == me:
            checks += b.is_check()
            if no <= 12 and pt == chess.BISHOP and m.to_square in ((chess.B2, chess.G2) if white else (chess.B7, chess.G7)): fian = 1
            ek = b.king(not me); r = chess.square_rank(m.to_square)
            if no <= 25 and pt == chess.PAWN and abs(chess.square_file(m.to_square) - chess.square_file(ek)) <= 1 and (r if white else 7 - r) >= 3 and chess.square_file(ek) not in (3, 4): storm += 1
            if 10 <= no <= 30:
                zone = chess.BB_KING_ATTACKS[ek]
                own = b.occupied_co[me] & ~b.pawns & ~b.kings
                ka.append(sum(chess.popcount(b.attacks_mask(s) & zone) for s in chess.scan_forward(own)) / max(1, chess.popcount(own)))
                mk = b.king(me); mz = chess.BB_KING_ATTACKS[mk]; opp = b.occupied_co[not me] & ~b.pawns & ~b.kings
                pa.append(sum(chess.popcount(b.attacks_mask(s) & mz) for s in chess.scan_forward(opp)) / max(1, chess.popcount(opp)))
                de.append(sum(1 for s in chess.scan_forward(own) if b.attacks_mask(s) & mz) / max(1, chess.popcount(own)))
                if no <= 25:
                    half = 0xFFFFFFFF00000000 if white else 0x00000000FFFFFFFF
                    adv.append(chess.popcount(own & half) / max(1, chess.popcount(own)))
        if i == 19: f["gambit"] = float(_material(b, me) - _material(b, not me) in (-1, -2))
        if i == 29:
            ps = [chess.square_rank(s) if white else 7 - chess.square_rank(s) for s in b.pieces(chess.PAWN, me)]
            f["space"] = sum(ps) / max(1, len(ps))
        if i == 39:
            f["pieces_left"] = float(chess.popcount(b.occupied & ~b.pawns & ~b.kings))
            mk = b.king(me); fl = chess.square_file(mk); rk = chess.square_rank(mk); fw = 1 if white else -1
            f["shield"] = float(sum(1 for q in b.pieces(chess.PAWN, me) if abs(chess.square_file(q) - fl) <= 1 and 1 <= (chess.square_rank(q) - rk) * fw <= 2))
            bp = lambda c: len(b.pieces(chess.BISHOP, c)) >= 2
            f["bishop_pair"] = float(bp(me)) - float(bp(not me))
        if qoff is None and not b.queens: qoff = no
        if endp is None and chess.popcount(b.occupied & ~b.pawns & ~b.kings) <= 6 and not (b.queens and chess.popcount(b.queens) > 1): endp = no
    f["early_queen"] = float(q10)
    f["fianchetto"] = float(fian)
    f["castle_early"] = float(castle_ply is not None and castle_ply <= 10)
    f["castle_long"] = float(castled == "q")
    f["opposite"] = float(bool(castled and opp_castled and castled != opp_castled))
    f["pawn_storm"] = float(storm)
    f["king_attack"] = sum(ka) / len(ka) if ka else None
    f["advance"] = sum(adv) / len(adv) if adv else None
    f["tension"] = sum(ten) / len(ten) if ten else None
    f["pressure_allowed"] = sum(pa) / len(pa) if pa else None
    f["defenders"] = sum(de) / len(de) if de else None
    f["retreats"] = back / pm if pm else None
    f["king_walks"] = float(kw)
    f["checks"] = checks / mine; f["captures"] = caps / mine
    f["queens_off"] = float(qoff is not None and qoff <= 20)
    f["endgame"] = float(endp is not None)
    f["length"] = min(n / 2, 80.0)
    return [f[k] for k in NAMES]


def speed(seconds): return "bullet" if seconds < 180 else "blitz" if seconds < 480 else "rapid"


def read_games(text, name_re, limit=None, rng=None):
    """List (moves, white, rating, speed) for the player whose name matches name_re. Drops duplicates and set-up positions."""
    blocks = re.split(r"\n(?=\[Event )", text.replace("\r", "")); seen = set(); out = []
    if rng: rng.shuffle(blocks)
    pat = re.compile(name_re, re.I)
    for t in blocks:
        w = re.search(r'\[White "([^"]*)"', t); k = re.search(r'\[Black "([^"]*)"', t)
        if not w or not k or "[FEN " in t: continue
        white = bool(pat.match(w[1])); black = bool(pat.match(k[1]))
        if white == black: continue
        g = chess.pgn.read_game(io.StringIO(t))
        if g is None or g.errors: continue
        mv = list(g.mainline_moves()); key = tuple(m.uci() for m in mv)
        if len(mv) < 30 or key in seen: continue
        seen.add(key); el = re.search(r'\[%s "(\d+)"' % ("WhiteElo" if white else "BlackElo"), t); tc = re.search(r'\[TimeControl "(\d+)(?:\+(\d+))?"', t)
        out.append((mv, white, int(el[1]) if el else None, speed(int(tc[1]) + 40 * int(tc[2] or 0)) if tc else None))
        if limit and len(out) >= limit: break
    return out
