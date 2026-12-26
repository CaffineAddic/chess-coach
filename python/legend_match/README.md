# Which chess legend do you play like?

The Python version of the legend match in Chess Coach. The method and the numbers behind it are all here, and it tells you when nothing fits.

    pip install chess numpy
    python3 legend_match.py match YOUR_LICHESS_NAME
    python3 legend_match.py match YOUR_NAME --pgn games.pgn     # Chess.com or any PGN

It writes one HTML page: who you resemble in the opening, in attack, in defence and in trades and endings, the overall match, the habits behind it and how sure it is. It needs at least 40 games. 200 or more is better. No chess engine is needed.

## How it works
1. Every game becomes 24 habits, such as pawns gambled in the opening, castling side, pressure on the enemy king and early queen trades (`features.py`).
2. You are compared with what is normal at your own rating and speed, and each legend with the other 15. A habit only counts if it is unusual for the player's own group. Otherwise everyone at 1200 would look alike. What is normal was measured on 43,902 random Lichess games from November 2026, in bands from 700 to 2300 for bullet, blitz and rapid.
3. The match is the legend who is unusual in the same ways (`match.py`). Overall is the average of the four parts.

## How good it is
Tested on legends' games that were left out of the profiles. Guessing would be right 6% of the time.

| Test | Right legend first | In the top 3 |
|---|---|---|
| Overall, 40 games | 62% | 86% |
| Overall, 100 games | 78% | 96% |
| Overall, 200 games | 89% | 98% |
| Opening only, 200 games | 67% | 92% |
| Attack only, 200 games | 43% | 73% |
| Defence only, 200 games | 57% | 83% |
| Trades and endings only, 200 games | 65% | 89% |

This shows that the profiles are distinct. It can't prove that an amateur "really" plays like a legend, because there is no right answer to check against.

## Limits
- How much players differ from each other was measured on 90 rapid players around 1200 and is used at every rating.
- Chess.com ratings run lower than Lichess ratings. The browser version adds 250 points, which is a rough guess. With a Chess.com PGN here, pass your Lichess rating with `--rating`.
- For a typical club player the nearest legend scores about 0.44 out of 1. Below 0.3 the tool says nobody fits.
- Clock times are left out, because old games have none. So it can't see Anand's or Nakamura's speed.
- Piece sacrifices are left out, because below master level most lost pieces are accidents. This makes Tal harder to recognise.
- Openings affect everything that follows, so some of the match is opening choice.

## Rebuilding the profiles
Legend games came from pgnmentor.com (up to 500 per player, 197 for Morphy). Put them in a folder as `Tal.pgn`, `Fischer.pgn` and so on, then run `legends DIR`, `validate DIR` and `population.py 2026-11` (needs `zstandard`). `peers DIR` re-measures how much players differ. `export ../../src/legends.json` hands the result to the browser version in `src/style.js`, which gives the same numbers. The JSON files hold only averages, with no games and no usernames of the comparison players.
