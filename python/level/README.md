# You played like a …

Turns one analysed game into a rating: the level whose players are typically this accurate in a game of this length and result. The app uses the fitted numbers in [`src/level.js`](../../src/level.js).

```
pip install chess numpy zstandard
python sample.py 2026-11 60    # stream a month of Lichess's open database for 60 seconds
python fit.py *.jsonl          # fit the curve, print the checks, write curve.json
```

Fitted on 100,540 player-games (42,398 rapid, 58,142 blitz) from September to November 2026. No player names are stored.

**One game is a noisy measure.** Accuracy in a single game correlates only about 0.3 with rating. For rapid players rated 1200 the median level is 1243, but half of their games land between 563 and 1899. The level over many games is the one to trust, so the stories show it next to the level of the latest game. Levels stop at 600 and 2600, where the samples get thin.
