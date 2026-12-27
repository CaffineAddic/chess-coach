# Python tools (Lichess)

Analyses a Lichess player's games and writes one self-contained HTML report: where they lose points, which tactical patterns keep costing them, which openings work, what is getting better, and what to train.

For "which legend do you play like", see [`legend_match/`](legend_match/). For "you played like a 1600", see [`level/`](level/).

Entry points:

| Script | What it does | Needs |
|---|---|---|
| `lichess_coach.py` | Data layer only. Engine analysis, move grading, tactical tagging, trends, rule-based recommendations. | Python 3.10+, `chess`, Stockfish |
| `opening_trainer.py` | Offline practice page for your own openings (Danish Gambit as White, King's Indian setup as Black): you play against the replies your opponents really chose, it warns you at spots where you went wrong before and grades every move. | Python, `chess`, Stockfish |
| `lichess_agents.py` | Everything above, plus a team of Claude agents that investigate the data and write a coach's report. | also `anthropic`, `pydantic`, Claude API access |

## How it works

```
Lichess API / PGN export
        │
        ▼
Data layer (lichess_coach.py, no LLM)
  • Lichess evals where a game has them, Stockfish (depth 12) for the rest
  • every move graded by win-% drop: 5 / 10 / 15 = inaccuracy / mistake / blunder
  • opening / middlegame / endgame split, clock, time trouble
  • each mistake and blunder re-checked with Stockfish and tagged:
    hung piece, missed free material, allowed / missed fork, pin, mate, back-rank mate
  • time dimension: games split into chronological blocks; every pattern, phase error
    rate and result tracked per block, early vs recent, plus a recency-weighted current
    value and a status (fixed / improving / steady / worsening / new). Recommendations are
    ranked on current values, so mistakes you've outgrown drop out
  • opening deep-dive: for the 3 most-played openings per colour, the usual line, the move
    where the first mistake usually comes, mistakes by move number, and recurring positions
    where you go wrong (with the engine's better move)
  • new opening suggestions for the defences where you score below average, with main
    line, key ideas and a study plan
        │
        ├──────────────┬───────────────────┐
        ▼              ▼                   ▼
 Openings agent   Tactics agent   Endgame & clock agent     (Claude Opus 5.5, in parallel)
   each with 11 read-only tools over the data + a live Stockfish tool,
   each returns a structured report: findings, evidence, trend, links
        │              │                   │
        └──────────────┴─────────┬─────────┘
                                 ▼
                         Head coach agent
          merges, ranks 3–5 priorities, writes a 7-day plan
                                 │
                                 ▼
                  Self-contained HTML report
```

Agent tools: `get_summary`, `get_timeline`, `get_opening_dive`, `get_monthly_trends`, `get_openings`, `get_opening_games`, `get_errors` (filter by phase, pattern, time trouble, recent only), `get_conversion_games` (thrown and saved games), `get_clock_profile`, `get_game`, `analyse_position` (Stockfish multi-PV).

## Install

```bash
pip install chess anthropic pydantic
# Stockfish: apt install stockfish  |  brew install stockfish  |  https://stockfishchess.org/download/
```

## Run

```bash
# data layer only, downloads the last 500 games
python3 lichess_coach.py <username>

# from an export file (https://lichess.org/api/games/user/USERNAME?max=500&evals=true&clocks=true&opening=true)
python3 lichess_coach.py <username> --input lichess_yourname.pgn

# with the agent team
ant auth login        # or: export ANTHROPIC_API_KEY=...
python3 lichess_agents.py <username> --input lichess_yourname.pgn --out your-report.html

# opening practice page (reuses the same cache; pass the same --out so it finds it)
python3 opening_trainer.py <username> --input lichess_yourname.pgn --out your-report.html --trainer-out your-opening-practice.html
```

Useful options: `--speed rapid` (one time control), `--max 1000`, `--depth 14`, `--workers 8`, `--effort medium` (agents; default `high`), `--agents-json agents.json` (save the agents' reports), `--no-fallbacks`.

Engine results are cached in `<out>.cache.json`, so a second run (for example with the agents added) skips Stockfish. A first run on 500 games with ~370 unanalysed takes about 10 minutes on 4 cores.

## Notes

- The agents use Claude Opus 5.5 with adaptive thinking and server-side refusal fallbacks (`fallbacks: "default"`), turn off with `--no-fallbacks`. One run is three tool-using agent sessions plus one merge call.
- No credentials are stored anywhere in this folder; the Anthropic SDK reads them from `ant auth login` or `ANTHROPIC_API_KEY`. A `LICHESS_TOKEN` env var is optional and only raises the download rate limit.
- Accuracy uses Lichess's published formula but a simplified phase split, so numbers can differ a little from the site.
