#!/usr/bin/env python3
"""
lichess_agents.py - multi-agent chess coach on top of lichess_coach.py.

  python3 lichess_agents.py USERNAME [--input games.pgn] [--out report.html]

Layers
  1. Data layer (lichess_coach.py, no LLM): loads games, runs Stockfish, grades
     every move, tags tactical patterns, aggregates by phase / opening / month.
  2. Three specialist agents (Claude, run in parallel). Each has the same
     read-only tools over the data layer plus a live Stockfish tool, and its own
     brief:
       * Openings specialist   - repertoire, where games leave theory, what to study
       * Tactics specialist    - recurring blunders and missed tactics, puzzle themes
       * Endgame & clock specialist - endgame technique, conversion, time use
     Each returns a structured report (findings with evidence and trends).
  3. Head coach agent: reads the three reports and the headline numbers,
     resolves overlaps, ranks priorities and writes the plan.
  The coach's report and the specialists' reports are added to the HTML report.

Credentials: the Anthropic SDK reads them from the environment
(`ant auth login`, or ANTHROPIC_API_KEY). Nothing is stored in this repo.
Requires: pip install anthropic chess pydantic, plus Stockfish.
"""
from __future__ import annotations

import concurrent.futures as cf
import html
import json
import sys
from typing import Literal

import anthropic
import chess
import chess.engine
from anthropic import beta_tool
from pydantic import BaseModel, Field

import lichess_coach as lc

MODEL = "claude-opus-5-5"
FALLBACK_BETA = "server-side-fallback-2026-07-01"


# ----------------------------------------------------------------------------
# Structured outputs
# ----------------------------------------------------------------------------

class Finding(BaseModel):
    title: str = Field(description="Short name of the pattern, in plain words")
    evidence: str = Field(description="Numbers and concrete examples from the data that support it")
    severity: Literal["high", "medium", "low"]
    trend: Literal["improving", "worsening", "stable", "unknown"]
    recommendation: str = Field(description="What the player should do about it, concretely")
    puzzle_themes: list[str] = Field(description="Lichess puzzle theme keys, e.g. fork, hangingPiece, rookEndgame")
    example_links: list[str] = Field(description="Lichess game URLs (with #ply) that show it")


class SpecialistReport(BaseModel):
    area: str
    summary: str = Field(description="Two or three sentences for the head coach")
    weaknesses: list[Finding]
    improvements: list[Finding] = Field(description="Things that got better in recent games, or clear strengths")


class Priority(BaseModel):
    title: str
    why: str = Field(description="The evidence, in one or two sentences with numbers")
    what_to_do: str = Field(description="A concrete drill or habit")
    puzzle_themes: list[str]
    example_links: list[str]


class NewOpening(BaseModel):
    name: str
    color: Literal["White", "Black"]
    replaces: str = Field(description="Which current opening or opponent defence it is for")
    why: str = Field(description="Why it fits this player, with their numbers")
    main_line: str
    how_to_learn: list[str] = Field(description="Concrete study steps")


class CoachReport(BaseModel):
    headline: str = Field(description="One sentence: the single most important message for this player")
    overview: str = Field(description="A short paragraph on where the player stands")
    priorities: list[Priority] = Field(description="Three to five, most important first")
    getting_better: list[str]
    strengths: list[str]
    opening_plan: list[str]
    new_openings: list[NewOpening] = Field(description="Up to three new openings or lines worth learning")
    weekly_plan: list[str] = Field(description="Seven short items, one per day, mixing puzzles, game review and play")


# ----------------------------------------------------------------------------
# Tools over the data layer
# ----------------------------------------------------------------------------

def game_url(g, ply=None):
    side = "white" if g["white"] else "black"
    return f"https://lichess.org/{g['id']}/{side}" + (f"#{ply}" if ply else "")


def make_tools(d, sf_path):
    games = d["games"]
    by_id = {g["id"]: g for g in games}

    def r1(x):
        return None if x is None else round(x, 1)

    def summary_dict():
        o = d["overall"]
        keep = {k: (r1(v) if isinstance(v, float) else v) for k, v in o.items()}
        return {
            "player": d["username"], "games": len(games),
            "period": [games[0]["date"][:10], games[-1]["date"][:10]],
            "speeds": dict(lc.collections.Counter(g["speed"] for g in games)),
            "overall": keep,
            "recent_vs_earlier": {
                "recent_games": d["k_recent"],
                "recent": {k: r1(v) if isinstance(v, float) else v for k, v in (d["recent"] or {}).items()},
                "earlier": {k: r1(v) if isinstance(v, float) else v for k, v in (d["earlier"] or {}).items()},
            },
            "tactical_patterns_all": dict(d["tags_all"]),
            "tactical_patterns_recent": dict(d["tags_recent"]),
            "tactical_patterns_earlier": dict(d["tags_earlier"]),
            "endgame_error_types": dict(d["endgame_kinds"]),
        }

    @beta_tool
    def get_summary() -> str:
        """Headline statistics for the player: score, accuracy, centipawn loss and error counts per phase,
        conversion and save rates, time-trouble share, tactical pattern counts, and recent-vs-earlier comparison."""
        return json.dumps(summary_dict())

    @beta_tool
    def get_monthly_trends() -> str:
        """Month-by-month stats: games, score, accuracy, blunders per game, centipawn loss per phase, end-of-month rating."""
        rows = []
        for m in d["monthly"]:
            rows.append({"month": m["month"], "games": m["n"], "score": r1(m["score"]), "accuracy": r1(m["accuracy"]),
                         "blunders_pg": r1(m["blunders_pg"]), "acpl_opening": r1(m["acpl_opening"]),
                         "acpl_middlegame": r1(m["acpl_middlegame"]), "acpl_endgame": r1(m["acpl_endgame"]),
                         "conversion": r1(m["conversion"]), "tt_error_share": r1(m["tt_error_share"]),
                         "rating": m["rating_by_speed"]})
        return json.dumps(rows)

    @beta_tool
    def get_openings(color: str = "", min_games: int = 3) -> str:
        """Opening families the player used, with games, W/D/L, score %, accuracy, average eval when leaving
        the opening (centipawns, player's view) and opening-phase errors per game.

        Args:
            color: "White" or "Black" to filter, or empty for both.
            min_games: Minimum number of games for an opening to be listed.
        """
        rows = [o for o in d["openings"] if o["n"] >= min_games and (not color or o["color"].lower() == color.lower())]
        return json.dumps([{k: (r1(v) if isinstance(v, float) else v) for k, v in o.items()} for o in rows[:40]])

    @beta_tool
    def get_opening_games(name: str, color: str, limit: int = 10) -> str:
        """Recent games in one opening family, with the moves of the first 12 moves, where the player's first
        serious error came, and the result.

        Args:
            name: Opening family name exactly as get_openings returns it (e.g. "Sicilian Defense").
            color: "White" or "Black".
            limit: Maximum games to return.
        """
        white = color.lower() == "white"
        gs = [g for g in games if g["family"] == name and g["white"] == white][-limit:]
        out = []
        for g in gs:
            first_err = next((m for m in g["moves"] if m["cls"] in ("mistake", "blunder")), None)
            out.append({"url": game_url(g), "date": g["date"][:10], "opening": g["opening"], "result": g["score"],
                        "first_24_plies": " ".join(g["sans"][:24]),
                        "first_error": None if not first_err else {"ply": first_err["ply"], "move": first_err["san"],
                                                                   "best": first_err.get("best_san"), "phase": first_err["phase"],
                                                                   "win_pct_drop": r1(first_err["drop"])}})
        return json.dumps(out)

    @beta_tool
    def get_errors(phase: str = "", pattern: str = "", time_trouble: str = "", min_drop: float = 10.0,
                   recent_only: bool = False, limit: int = 25) -> str:
        """The player's mistakes and blunders with position (FEN), move played, engine best move, opponent's
        refutation, tactical pattern tags, clock and a link. Newest first.

        Args:
            phase: "opening", "middlegame" or "endgame", or empty for all.
            pattern: A tag to filter on: hung_piece, missed_material, allowed_fork, missed_fork, allowed_pin,
                missed_pin, missed_mate, allowed_mate, back_rank; "untagged" for errors with no tag; empty for all.
            time_trouble: "yes" for errors with under 10% of the clock left, "no" for the rest, empty for all.
            min_drop: Minimum drop in win percentage (10 = mistake, 15 = blunder).
            recent_only: Only the recent games used for the recent-vs-earlier comparison.
            limit: Maximum errors to return (keep it under 40).
        """
        pool = games[-d["k_recent"]:] if recent_only else games
        rows = []
        for g in reversed(pool):
            for m in g["moves"]:
                if m["drop"] < min_drop or m["cls"] not in ("mistake", "blunder"):
                    continue
                if phase and m["phase"] != phase:
                    continue
                tags = m.get("tags", [])
                if pattern == "untagged" and tags:
                    continue
                if pattern and pattern != "untagged" and pattern not in tags:
                    continue
                if time_trouble == "yes" and not m["time_trouble"]:
                    continue
                if time_trouble == "no" and m["time_trouble"]:
                    continue
                rows.append({"url": game_url(g, m["ply"]), "date": g["date"][:10], "fen": m["fen"], "played": m["san"],
                             "best": m.get("best_san"), "opponent_reply": m.get("reply_san"), "tags": tags,
                             "phase": m["phase"], "win_pct": [r1(m["wp_before"]), r1(m["wp_after"])],
                             "clock_s": m["clock"], "opening": g["family"]})
                if len(rows) >= min(limit, 40):
                    return json.dumps(rows)
        return json.dumps(rows)

    @beta_tool
    def get_conversion_games(kind: str = "thrown", limit: int = 12) -> str:
        """Games where the player was clearly winning but did not win ("thrown"), or was clearly lost but
        drew or won ("saved"). Shows the peak eval, the move where it turned and how the game ended.

        Args:
            kind: "thrown" or "saved".
            limit: Maximum games to return.
        """
        out = []
        for g in reversed(games):
            if kind == "thrown" and not (g["was_winning"] and g["score"] < 1):
                continue
            if kind == "saved" and not (g["was_losing"] and g["score"] >= 0.5):
                continue
            ms = g["moves"]
            peak = max(ms, key=lambda m: m["wp_before"]) if kind == "thrown" else min(ms, key=lambda m: m["wp_before"])
            after = [m for m in ms if m["ply"] >= peak["ply"]]
            turn = max(after, key=lambda m: m["drop"]) if after else peak
            out.append({"url": game_url(g, turn["ply"]), "date": g["date"][:10], "result": g["score"],
                        "termination": g["termination"], "peak_win_pct": r1(peak["wp_before"]), "peak_phase": peak["phase"],
                        "turning_move": turn["san"], "turning_phase": turn["phase"], "turning_drop": r1(turn["drop"]),
                        "turning_tags": turn.get("tags", []), "clock_at_turn_s": turn["clock"],
                        "base_time_s": g["base"], "increment_s": g["inc"]})
            if len(out) >= limit:
                break
        return json.dumps(out)

    @beta_tool
    def get_clock_profile() -> str:
        """How the player uses the clock: average time left at moves 10/20/30/40 as a share of the starting
        time, error rate with and without time trouble, and games lost or won on time per time control."""
        buckets = lc.collections.defaultdict(list)
        tt = {"tt_moves": 0, "tt_errors": 0, "other_moves": 0, "other_errors": 0}
        per_tc = lc.collections.defaultdict(lambda: {"games": 0, "lost_on_time": 0, "won_on_time": 0})
        for g in games:
            tc = f"{g['base'] // 60}+{g['inc']}"
            per_tc[tc]["games"] += 1
            per_tc[tc]["lost_on_time"] += g["lost_on_time"]
            per_tc[tc]["won_on_time"] += g["won_on_time"]
            for m in g["moves"]:
                if m["clock"] is None or not g["base"]:
                    continue
                mv = (m["ply"] + 1) // 2
                if mv in (10, 20, 30, 40):
                    buckets[mv].append(m["clock"] / g["base"])
                err = m["cls"] in ("mistake", "blunder")
                if m["time_trouble"]:
                    tt["tt_moves"] += 1
                    tt["tt_errors"] += err
                else:
                    tt["other_moves"] += 1
                    tt["other_errors"] += err
        return json.dumps({
            "share_of_clock_left_at_move": {k: r1(100 * lc.statistics.mean(v)) for k, v in sorted(buckets.items())},
            "error_rate_in_time_trouble_pct": r1(lc.pct(tt["tt_errors"], tt["tt_moves"])),
            "error_rate_otherwise_pct": r1(lc.pct(tt["other_errors"], tt["other_moves"])),
            "moves_in_time_trouble": tt["tt_moves"],
            "by_time_control": dict(per_tc),
        })

    @beta_tool
    def get_game(game_id: str) -> str:
        """One game move by move from the player's side: each player move with phase, win % before/after,
        classification, clock and tags.

        Args:
            game_id: The 8-character Lichess game id (the part after lichess.org/).
        """
        g = by_id.get(game_id.strip().split("/")[-1][:8])
        if not g:
            return json.dumps({"error": "unknown game id"})
        return json.dumps({"url": game_url(g), "opening": g["opening"], "color": "white" if g["white"] else "black",
                           "opponent_rating": g["opp_rating"], "rating": g["rating"], "result": g["score"],
                           "termination": g["termination"], "moves": " ".join(g["sans"]),
                           "player_moves": [{"ply": m["ply"], "move": m["san"], "phase": m["phase"],
                                             "win_pct": [r1(m["wp_before"]), r1(m["wp_after"])], "class": m["cls"],
                                             "clock_s": m["clock"], "best": m.get("best_san"), "tags": m.get("tags", [])}
                                            for m in g["moves"]]})

    @beta_tool
    def get_timeline() -> str:
        """How each problem changed over time. Games are split into chronological blocks; for every tactical pattern,
        error rate per phase, conversion, accuracy and score you get the value per block, the value in the earliest
        40% of games, in the latest games, a recency-weighted current value, and a status: fixed, improving, steady,
        worsening, new or rare. Use this before calling anything a current weakness."""
        tl = d["timeline"]
        return json.dumps({"blocks": tl["periods"], "early_games": tl["early_games"], "recent_games": tl["recent_games"],
                           "metrics": [{"metric": r["label"], "per_block": [r1(v) for v in r["periods"]],
                                        "early": r1(r["then"]), "recent": r1(r["recent"]), "current_weighted": r1(r["now"]),
                                        "status": r["status"]} for r in tl["rows"].values()]})

    @beta_tool
    def get_opening_dive(name: str = "", color: str = "") -> str:
        """Deep dive into the player's most-played openings: usual line, the move number where the first mistake
        usually comes, mistakes per move number, and recurring positions where the player goes wrong (how often
        reached, the wrong move, the engine's better move and line, example games).

        Args:
            name: Opening family to return, or empty for all of the most-played ones.
            color: "White" or "Black", or empty for both.
        """
        out = []
        for dv in d.get("opening_dives") or []:
            if name and dv["name"] != name:
                continue
            if color and dv["color"].lower() != color.lower():
                continue
            spots = [{"after": lc._fmt_line(sp["line"]), "fen": sp["fen"], "reached": sp["reached"], "errors": sp["errors"],
                      "wrong_move": sp["bad_move"], "times": sp["bad_count"], "avg_win_pct_drop": r1(sp["avg_drop"]),
                      "better": (sp.get("best") or {}).get("san"), "engine_line": (sp.get("best") or {}).get("line"),
                      "moves_played_here": sp["moves"],
                      "examples": [f"https://lichess.org/{gid}/{'white' if w else 'black'}#{ply}" for gid, w, ply in sp["examples"]]}
                     for sp in dv["spots"]]
            out.append({"opening": dv["name"], "color": dv["color"], "games": dv["n"], "score": r1(dv["score"]),
                        "usual_line": lc._fmt_line(dv["main_line"].split()), "first_error_median_move": dv["first_error_median"],
                        "share_first_error_by_move_10": r1(dv["first_error_by_10"]),
                        "errors_by_move_number": dv["errors_by_move"], "recurring_problem_positions": spots})
        return json.dumps(out)

    @beta_tool
    def get_opening_suggestions() -> str:
        """Candidate new openings picked by the data layer for the defences or systems where the player scores below
        average, with the main line, key ideas and a learning plan. Treat them as candidates: confirm or replace them
        with your own judgement."""
        return json.dumps({"learning_steps": lc.LEARN_STEPS,
                           "candidates": [{k: (r1(v) if isinstance(v, float) else v) for k, v in s.items()}
                                          for s in d.get("suggestions") or []]})

    @beta_tool
    def analyse_position(fen: str, seconds: float = 1.0) -> str:
        """Run Stockfish on a position and return the top 3 lines in SAN with evaluations (White's view, pawns).

        Args:
            fen: Position in FEN.
            seconds: Thinking time, 0.2 to 3 seconds.
        """
        try:
            board = chess.Board(fen)
        except ValueError as e:
            return json.dumps({"error": f"bad FEN: {e}"})
        with chess.engine.SimpleEngine.popen_uci(sf_path) as eng:
            infos = eng.analyse(board, chess.engine.Limit(time=max(0.2, min(3.0, seconds))), multipv=3)
        lines = []
        for info in infos:
            pv = info.get("pv", [])[:8]
            sc = info["score"].white()
            lines.append({"eval": f"#{sc.mate()}" if sc.is_mate() else round(sc.score() / 100, 2),
                          "line": board.variation_san(pv) if pv else ""})
        return json.dumps({"side_to_move": "white" if board.turn else "black", "lines": lines})

    tools = [get_summary, get_timeline, get_opening_dive, get_opening_suggestions, get_monthly_trends, get_openings, get_opening_games, get_errors,
             get_conversion_games, get_clock_profile, get_game, analyse_position]
    return tools, summary_dict


# ----------------------------------------------------------------------------
# Agents
# ----------------------------------------------------------------------------

COMMON = """You are part of a team of chess coaches analysing one Lichess player's games. A data layer has already
analysed every game with an engine: each of the player's moves is graded by the drop in win percentage
(5 = inaccuracy, 10 = mistake, 15 = blunder), games are split into opening, middlegame and endgame, and every
mistake and blunder has been checked for tactical patterns. Use the tools to look at the data and at concrete
positions; use analyse_position when you need to understand a position. Base every claim on numbers or games
you looked at, and include game links as evidence. Think in time: the player's games span a long period and old
mistakes may have disappeared. Call get_timeline early. Judge every weakness by how often it happens in recent
games, not by all-time totals; report problems that have faded as improvements, not as priorities, and point out
problems that are new or getting worse. Write for the player, in plain words, and keep recommendations concrete
(which puzzle themes, which lines, which habits). Valid Lichess puzzle theme keys include: hangingPiece, fork,
pin, skewer, discoveredAttack, doubleCheck, mateIn1, mateIn2, mateIn3, backRankMate, defensiveMove, quietMove,
advantage, crushing, equality, opening, middlegame, endgame, rookEndgame, pawnEndgame, queenEndgame,
bishopEndgame, knightEndgame, kingsideAttack, sacrifice, deflection, attraction, intermezzo, zugzwang."""

SPECIALISTS = {
    "openings": ("Openings specialist", """Your area is the opening. Start with get_opening_dive: for the openings the
player uses most, say exactly where in them the mistakes happen (move numbers and recurring positions, with the
better move), and check how results in each opening changed over time. Find which openings (as White and as Black)
score well and badly relative to the player's average, whether problems come from not knowing the lines (bad eval
when leaving the opening, early errors) or from later play, where the player's games typically leave sound
play, and what to study: name the specific lines or ideas and one or two model plans. Then suggest up to three new openings or
lines worth learning (use get_opening_suggestions as a starting point), chosen for where the player scores badly and
for their style, each with the main line, the key ideas and a concrete way to learn it. Don't replace openings that
score well."""),
    "tactics": ("Tactics specialist", """Your area is tactics and blunders in the middlegame and generally. Find the
recurring patterns behind the player's mistakes and blunders (hanging pieces, forks, pins, missed mates and so
on, plus untagged calculation errors), when they happen (phase, clock, kind of position) and whether they are
becoming more or less frequent. Look at several real positions with analyse_position before drawing
conclusions. Recommend puzzle themes and a pre-move checking habit that targets the actual pattern."""),
    "endgame_clock": ("Endgame and clock specialist", """Your area is endgames, converting winning positions,
defending bad ones, and clock management. Look at endgame errors by endgame type, games that were thrown from
winning positions and games that were saved, and how the player spends their time (get_clock_profile).
Say which endgame types to study and which clock habits to change, with evidence."""),
}

COACH = """You are the head coach. Three specialists (openings, tactics, endgame and clock) have each analysed the
same player's games and written reports. Merge them into one coaching report for the player: pick the three to
five priorities that would gain the most rating points (weigh how often a problem happens and how costly it
is, weighted toward recent games so problems the player has already outgrown don't take a slot), resolve overlaps
(one root cause can show up in several reports), keep the evidence and links, and list what is getting better,
what they have stopped doing, and the player's strengths. For the most-played openings, say where in them the
mistakes happen. Then write a seven-day training plan that mixes puzzles of
the named themes, opening study, review of the player's own games, and play. Be direct and specific; no filler."""


def request_kwargs(use_fallbacks):
    kw = {"model": MODEL}
    if use_fallbacks:
        kw["betas"] = [FALLBACK_BETA]
        kw["fallbacks"] = "default"
    return kw


def run_specialist(client, key, tools, summary_json, use_fallbacks, effort):
    name, brief = SPECIALISTS[key]
    runner = client.beta.messages.tool_runner(
        stream=True,
        max_tokens=32000,
        max_iterations=20,
        system=f"{COMMON}\n\nYou are the {name}. {brief}",
        tools=tools,
        output_format=SpecialistReport,
        output_config={"effort": effort},
        messages=[{"role": "user", "content":
                   f"Here are the player's headline numbers:\n{summary_json}\n\nInvestigate your area with the tools, "
                   f"then give your report."}],
        **request_kwargs(use_fallbacks),
    )
    final = runner.until_done()
    if final.stop_reason == "refusal":
        raise RuntimeError(f"{name}: request declined")
    if final.parsed_output is None:
        raise RuntimeError(f"{name}: no structured report (stop_reason={final.stop_reason})")
    return final.parsed_output


def run_coach(client, reports, summary_json, use_fallbacks, effort):
    body = "\n\n".join(f"## {SPECIALISTS[k][0]}\n{r.model_dump_json(indent=1)}" for k, r in reports.items())
    with client.beta.messages.stream(
        max_tokens=32000,
        system=COMMON + "\n\n" + COACH,
        output_format=CoachReport,
        output_config={"effort": effort},
        messages=[{"role": "user", "content": f"Headline numbers:\n{summary_json}\n\nSpecialist reports:\n{body}"}],
        **request_kwargs(use_fallbacks),
    ) as stream:
        resp = stream.get_final_message()
    if resp.stop_reason == "refusal" or resp.parsed_output is None:
        raise RuntimeError(f"Head coach: no report (stop_reason={resp.stop_reason})")
    return resp.parsed_output


# ----------------------------------------------------------------------------
# HTML for the agents' output
# ----------------------------------------------------------------------------

def _e(x):
    return html.escape(str(x))


def _links(urls):
    return " ".join(f"<a href='{_e(u)}' target='_blank' rel='noopener'>game {i}</a>"
                    for i, u in enumerate(urls[:4], 1) if str(u).startswith("https://lichess.org/"))


def _themes(ts):
    return "".join(f"<a class='chip' href='https://lichess.org/training/{_e(t)}' target='_blank' rel='noopener'>"
                   f"Puzzles: {_e(lc.THEME_NAMES.get(t, t))}</a>" for t in ts[:4] if t.isalnum())


def agents_html(coach_rep: CoachReport, reports: dict):
    h = ["<h2>Coach's report</h2>",
         f"<div class='card'><h3>{_e(coach_rep.headline)}</h3><div>{_e(coach_rep.overview)}</div></div>"]
    for i, p in enumerate(coach_rep.priorities, 1):
        h.append(f"<div class='card'><h3>{i}. {_e(p.title)}</h3><div>{_e(p.why)}</div>"
                 f"<div style='margin-top:6px'><b>What to do:</b> {_e(p.what_to_do)}</div>"
                 f"<div style='margin-top:4px'>{_links(p.example_links)}</div>{_themes(p.puzzle_themes)}</div>")
    h.append("<div class='cols'>")
    h.append("<div class='card'><h3>Getting better</h3><ul>" + "".join(f"<li class='up'>{_e(x)}</li>" for x in coach_rep.getting_better) + "</ul></div>")
    h.append("<div class='card'><h3>Strengths</h3><ul>" + "".join(f"<li>{_e(x)}</li>" for x in coach_rep.strengths) + "</ul></div>")
    h.append("<div class='card'><h3>Openings</h3><ul>" + "".join(f"<li>{_e(x)}</li>" for x in coach_rep.opening_plan) + "</ul></div>")
    h.append("</div>")
    if coach_rep.new_openings:
        h.append("<div class='card'><h3>New openings to learn</h3>")
        for no in coach_rep.new_openings:
            h.append(f"<div style='margin:8px 0'><b>{_e(no.name)}</b> as {_e(no.color)} (for {_e(no.replaces)}): {_e(no.why)}"
                     f"<div class='sub'>{_e(no.main_line)}</div><ol>" + "".join(f"<li>{_e(x)}</li>" for x in no.how_to_learn) + "</ol></div>")
        h.append("</div>")
    h.append("<div class='card'><h3>This week</h3><ol>" + "".join(f"<li>{_e(x)}</li>" for x in coach_rep.weekly_plan) + "</ol></div>")
    h.append("<details><summary>Specialists' full reports</summary>")
    for k, r in reports.items():
        h.append(f"<div class='card'><h3>{_e(SPECIALISTS[k][0])}</h3><div>{_e(r.summary)}</div>")
        for label, items in (("Weaknesses", r.weaknesses), ("Improvements and strengths", r.improvements)):
            if not items:
                continue
            h.append(f"<h3 style='margin-top:10px'>{label}</h3><ul>")
            for f in items:
                h.append(f"<li><b>{_e(f.title)}</b> ({_e(f.severity)}, {_e(f.trend)}): {_e(f.evidence)} "
                         f"<i>{_e(f.recommendation)}</i> {_links(f.example_links)}</li>")
            h.append("</ul>")
        h.append("</div>")
    h.append("</details>")
    return "".join(h)


# ----------------------------------------------------------------------------

def main():
    ap = lc.build_arg_parser()
    ap.description = "Multi-agent chess coach: data layer + openings, tactics and endgame/clock specialists + head coach."
    ap.add_argument("--no-fallbacks", action="store_true", help="don't use server-side refusal fallbacks")
    ap.add_argument("--effort", default="high", choices=["low", "medium", "high", "xhigh", "max"],
                    help="reasoning effort for the agents (default high)")
    ap.add_argument("--agents-json", help="also save the agents' reports as JSON")
    a = ap.parse_args()

    d, c, meta, sf = lc.prepare(a)
    tools, summary_dict = make_tools(d, sf)
    summary_json = json.dumps(summary_dict())
    client = anthropic.Anthropic()
    use_fb = not a.no_fallbacks

    print("Running specialists: openings, tactics, endgame & clock ...", file=sys.stderr)
    reports = {}
    with cf.ThreadPoolExecutor(max_workers=3) as ex:
        futs = {ex.submit(run_specialist, client, k, tools, summary_json, use_fb, a.effort): k for k in SPECIALISTS}
        for fu in cf.as_completed(futs):
            k = futs[fu]
            try:
                reports[k] = fu.result()
                print(f"  {SPECIALISTS[k][0]} done", file=sys.stderr)
            except Exception as e:  # keep going with the others
                print(f"  {SPECIALISTS[k][0]} failed: {e}", file=sys.stderr)
    reports = {k: reports[k] for k in SPECIALISTS if k in reports}
    extra = ""
    if reports:
        print("Head coach is merging the reports ...", file=sys.stderr)
        coach_rep = run_coach(client, reports, summary_json, use_fb, a.effort)
        extra = agents_html(coach_rep, reports)
        if a.agents_json:
            with open(a.agents_json, "w") as f:
                json.dump({"coach": coach_rep.model_dump(), "specialists": {k: r.model_dump() for k, r in reports.items()}}, f, indent=1)
    with open(a.out, "w", encoding="utf-8") as f:
        f.write(lc.render(d, c, meta, extra_html=extra))
    print(f"Wrote {a.out}", file=sys.stderr)
    if a.json:
        lc.write_json(a.json, d, c)


if __name__ == "__main__":
    main()
