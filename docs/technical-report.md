# Chess Coach: Technical Report

*Browser-side analysis of Lichess and Chess.com games, temporal error modelling, a famous-player style match and a provider-agnostic multi-agent coach.* CaffineAddic, December 2026. Also available as [PDF](technical-report.pdf) and [LaTeX](technical-report.tex).

**Abstract.** Chess Coach turns a Lichess or Chess.com username into a coaching report. All game analysis runs in the browser: it downloads the player's games from the public Lichess or Chess.com API, evaluates unanalysed games with Stockfish compiled to WebAssembly, grades every move by its drop in win probability, tags the tactical pattern behind each error, and tracks how every pattern changes over time. A deterministic style model measures 24 habits, compares them with what is normal at the player’s rating, and matches them to sixteen famous players whose profiles are measured from their own games. An optional team of language-model agents (three specialists and a head coach) turns the evidence into prioritised advice and a training plan. The only server component is a small Cloudflare Worker. It forwards model calls to Workers AI, Anthropic or any OpenAI-compatible API, and a Durable Object enforces a daily spending cap. This report describes the design, the algorithms, the cost controls and the known limitations.

## Goals and design principles

1.  **Useful without AI.** Every number in the report is computed deterministically. The language models only interpret evidence they are given.

2.  **No server-side analysis or storage.** Games are fetched by the browser, engine work runs in Web Workers, and nothing about the player is stored on the server.

3.  **Time-aware advice.** Club players improve. Advice based on all-time totals keeps flagging problems the player has outgrown, so every metric is tracked over time and ranked on recent behaviour.

4.  **Bounded cost.** Anyone can open a public deployment, so model usage is metered and capped per day.

5.  **Swappable models.** The coach prompts are plain chat messages with JSON answers, so any capable chat model can serve them.

## Architecture

Figure 1 shows the analysis pipeline and Figure 2 shows the agent structure.

<figure id="fig:pipeline">
<img src="pipeline.png" />
<figcaption>Analysis pipeline. Everything runs in the browser.</figcaption>
</figure>

<figure id="fig:agents">
<img src="agents.png" />
<figcaption>Agent structure. The browser builds the evidence packs and runs the agent workflow. Every model call goes through the Worker, which meters usage and dispatches to the configured provider.</figcaption>
</figure>

**Components.**

- `src/analysis.js`: normalisation, move grading, tactical tagging, the temporal model, opening tables, the opening deep dive and opening suggestions.

- `src/engine.js`: a pool of Stockfish 19 (lite, single-threaded WASM) Web Workers. It uses up to four workers, or the core count minus one if that is smaller.

- `src/style.js`: the habits and the famous-player match.

- `src/agents.js`: evidence packs, prompts, JSON parsing and the specialist and head-coach workflow.

- `src/report.js`, `src/player.js`: HTML rendering and clickable move boards. These also work in the offline download.

- `worker/index.js`, `worker/providers.js`: the Worker, with the `UsageMeter` Durable Object and the three model providers.

## Analysis pipeline

### Data acquisition

**Lichess.**

The browser streams the player’s games as NDJSON from `/api/games/user/{name}`, with clocks, openings, game divisions and Lichess’s computer evaluations where they exist. Variants, aborted games and games without a clock are dropped.

**Chess.com.**

The browser reads `/pub/player/{name}/games/archives`, then fetches monthly archives from newest to oldest until it has enough games of the chosen time classes (bullet, blitz, rapid or daily). Each game is converted into the Lichess shape: SAN moves and `[%clk]` clock comments are parsed from the PGN, the time control `base+inc` becomes the clock, results are mapped to statuses (a timeout becomes `outoftime`, for example), and the opening name is rebuilt from the `ECOUrl` slug into Lichess’s “Family: Variation” form, with spelling fixes such as *Caro-Kann* and *King’s*. Chess.com provides no engine evaluations, so every Chess.com game is analysed in the browser. The page shows a time estimate of about 2.2 s per game per engine thread before the user starts. If the browser cannot call the API directly, it falls back to a Worker proxy that only accepts player-archive URLs.

**Both.**

Each game is replayed with `chess.js` to obtain the FEN and UCI notation of every move. Game links point back to the site the game was played on.

### Engine evaluation

A game with Lichess’s own analysis uses those evaluations as they are. The most recent unanalysed games, up to a limit the user sets, are evaluated at depth 10 by the in-browser Stockfish pool. Mate scores are mapped to $\pm(10\,000 - n)$ centipawns.

### Move grading

Evaluations are converted to Lichess’s win probability (in percent) from the mover’s side: $$W(c) = 50 + 50\left(\frac{2}{1+e^{-0.00368208\,c}} - 1\right),$$ where $c$ is the evaluation in centipawns, clamped to the mate range. The drop $\Delta = W_\text{before} - W_\text{after}$ grades each of the player’s moves as an inaccuracy ($\Delta \ge 5$), a mistake ($\Delta \ge 10$) or a blunder ($\Delta \ge 15$). Move accuracy follows Lichess’s published curve, $A = 103.1668\,e^{-0.04354\,\Delta} - 2.1669$, clipped to $[0,100]$. Game accuracy combines a volatility-weighted mean with a harmonic mean, as Lichess does. Moves are split into opening, middlegame and endgame using Lichess’s division where it is given, and a material and development heuristic otherwise. A move counts as made in time trouble when the clock is below $\max(10\%$ of the base time$,\,10\,\text{s})$.

### Playing level

Each analysed rapid or blitz game with at least ten own moves also gets a level, shown as "you played like a 1600". Rating is regressed on accuracy and $\log(\text{ACPL}+5)$ over 100 540 player-games from the Lichess open database (September to November 2026), which gives one quality score $q$ per game. The median of $q$ is then fitted as

$$q = k_0 + k_1\,\text{rating} + k_2\log(\text{moves}) + k_3\,\text{score},$$

and solved for the rating. Including the result matters, because winners look more accurate than losers of the same strength. In rapid the medians come out close to the truth (1243 for players rated 1200, 1622 for 1600, 1915 for 2000), but one game says little: its correlation with rating is 0.34, and half of a 1200 player's games land between 563 and 1899. The stories therefore show the level over the last 100 games beside the latest one. Levels are cut off at 600 and 2600. The code is in `src/level.js` and `python/level/`.

### Tactical tagging

Each mistake and blunder is checked against the engine’s best move and the opponent’s reply:

- *Allowed*: the reply wins material (hung piece), forks two or more valuable pieces, creates a new pin, or forces mate.

- *Missed*: the best move would have won material, forked, pinned or forced mate.

These rules are heuristics that look one ply deep. They label the likely cause of an error and are not a complete tactical solver.

## Temporal model

Games are sorted by date and summarised in three ways:

- **Blocks**: $k$ equal chronological blocks, where $k = 5, 4, 3$ or $2$ for at least 150, 80, 40 or fewer games.

- **Early vs recent**: the first 40% of games against the last $\max(30, \lfloor n/4 \rfloor)$ games (the last half when $n < 60$).

- **Weighted now**: an exponentially weighted value with half-life $h = \max(20, n/6)$ games, where game $i$ has weight $w_i = 2^{-(n-1-i)/h}$.

Each metric (tactical patterns per game, error rates by phase, conversion and save rates, accuracy, score and time losses) gets a status. For metrics where lower is better, with early and recent counts $e$ and $r$:

<div class="center">

| Status    | Rule                                     |
|:----------|:-----------------------------------------|
| rare      | fewer than 5 occurrences in both windows |
| new       | $e < 3$ and $r \ge 5$                    |
| fixed     | recent/early ratio $\le 0.4$             |
| improving | ratio $\le 0.8$                          |
| worsening | ratio $\ge 1.25$                         |
| steady    | otherwise                                |

</div>

For metrics where higher is better, a change of 7 points counts as improving or worsening (2 points for accuracy). Recommendations are ranked on the weighted-now values, so problems the player has outgrown drop out of the rankings and are reported as improvements.

## Openings

Openings are grouped by family and colour, with the score, the recency-weighted score, the older and newer score, accuracy and opening errors per game. For the most-played openings with each colour, the deep dive finds the player’s usual line, the median move of the first mistake, mistakes by move number, and recurring positions where the player goes wrong, each with the engine’s better move and example games. New openings are suggested from a curated list for the defences and systems where the player scores below their own recency-weighted average.

## Famous-player style match

### Habits

Each game of at least 15 moves becomes 24 numbers in four parts. They need no engine and describe how someone plays, not how well.

| Part | Habits |
|---|---|
| Opening | pawns down by move 10; share of 1.e4; early queen moves; fianchetto; castling by move 10; how far the pawns are advanced |
| Attack | queenside castling; kings on opposite wings; pawns pushed at the enemy king; piece pressure around the enemy king; pieces in the enemy half; checks per move |
| Defence | pressure allowed around the own king; pieces guarding it; pawns still in front of it; backward piece moves; king moves |
| Trades and endings | captures per move; captures left on the board; early queen trades; pieces left at move 20; games that reach an endgame; game length; bishop pair |

### Matching

Raw habits can't be compared across levels: a 1200 player castles later and loses more pieces than any world champion. So each player is described by how unusual they are among their own kind. For habit $k$ with player average $\bar x_k$ and squared standard error $e_k^2$,

$$z_k = \operatorname{clip}\Big(\frac{\bar x_k-\mu_k}{\sigma_k}\cdot\frac{\sigma_k^2}{\sigma_k^2+e_k^2},\,-3,\,3\Big).$$

The second factor pulls habits with little evidence toward zero. For the user, $\mu$ is the average at their own rating and speed, interpolated between bands from 700 to 2300 that were measured on 43 902 random Lichess games from November 2026. The spread $\sigma$ between players comes from 90 rapid players around 1200, with sampling noise removed. For a legend, $\mu$ is the median and $\sigma$ the spread over the sixteen legends (Morphy, Lasker, Capablanca, Alekhine, Botvinnik, Tal, Petrosian, Spassky, Fischer, Karpov, Kasparov, Judit Polgar, Anand, Kramnik, Carlsen and Nakamura), measured on up to 500 of their games each.

Within each part the similarity of user $z$ and legend $y$ is a cosine in the metric $M=(C+I)^{-1}$, where $C$ is the legends' covariance, so that overlapping habits are not counted twice:

$$\text{sim}(z,y)=\frac{z^\top M y}{\sqrt{z^\top M z}\,\sqrt{y^\top M y}}.$$

The overall match is the average of the four parts, so one extreme opening habit cannot decide it alone. The user's games are redrawn at random 300 times. If the top legend wins less than 70% of the redraws, the report names two. If the similarity is below 0.3, it says that nobody fits.

### Validation

Profiles were built from part of each legend's games and tested on games left out, 25 times. Guessing would be right 6% of the time.

| Test | Right legend first | In the top 3 |
|---|---|---|
| Overall, 40 games | 62% | 86% |
| Overall, 100 games | 78% | 96% |
| Overall, 200 games | 89% | 98% |
| Opening only, 200 games | 67% | 92% |
| Attack only, 200 games | 43% | 73% |
| Defence only, 200 games | 57% | 83% |
| Trades and endings only, 200 games | 65% | 89% |

This shows that the profiles are distinct. It does not prove that an amateur plays like a given legend, because there is no right answer to test against. Among 45 club players around 1200, no legend took more than 7 of the matches, and the nearest legend typically scored 0.44. The result is shown on the page and as story slides with a poster to share (`src/look.js`, `src/stories.js` and `src/facts.js`). An optional short AI explanation is given the measured numbers and may not name specific games or tournaments, which models tend to invent.

## Multi-agent coach

### Workflow

The browser builds an *evidence pack* for each specialist from the computed data:

- **Openings**: the timeline, opening tables for each colour, the deep dive, candidate new openings and opening-phase errors.

- **Tactics**: the timeline, recent errors with FEN, best move, refutation and tags, a sample of older errors, and monthly trends.

- **Endgame and clock**: endgame errors, thrown and saved games with their turning points, the clock profile and time-trouble errors.

The three specialists run in parallel. Each gets a shared system prompt (grading scale, temporal rules, valid puzzle themes, a requirement to cite evidence and game links) and a role brief, and must answer with a fixed JSON shape of weaknesses and improvements, each with evidence, severity, trend, recommendation, puzzle themes and links. An answer that isn’t valid JSON is retried once with a correction. If a specialist fails, the others continue. The head coach receives the headline numbers and the specialists’ reports, and returns priorities, improvements, strengths, an opening plan, up to three new openings (with main lines rendered as clickable boards) and a seven-day plan.

### Why the browser orchestrates

Keeping the workflow in the browser keeps the Worker stateless and generic: it is a metered chat proxy with no chess logic, so a new provider is about thirty lines. The browser already holds the data, so no game data has to be uploaded beyond the evidence in each prompt.

## Providers and cost control

### Providers

`AI_PROVIDER` selects one of three providers:

- `workers-ai` (the default): `@cf/openai/gpt-oss-120b` through the `AI` binding, with no key.

- `anthropic`: Claude through the official SDK. The default model is `claude-opus-5-5`, with effort set by `ANTHROPIC_EFFORT` and at least 16 000 output tokens because thinking counts toward the limit. Server-side refusal fallbacks are on by default. System messages are lifted into the top-level `system` field.

- `openai`: any OpenAI-compatible `/chat/completions` endpoint, set with `OPENAI_BASE_URL` and `OPENAI_MODEL`.

Keys are Worker secrets and never reach the browser.

### Metering

A single `UsageMeter` Durable Object keeps one counter per UTC day. Before each call the Worker *reserves* an estimate: input characters divided by 3.5 as input tokens, plus the requested output tokens. It refuses the call if the reservation would cross the cap. After the call it *settles* the difference using the provider’s reported usage. Because the Durable Object processes requests one at a time, concurrent requests cannot overshoot the cap together.

- Workers AI is metered in neurons, using gpt-oss-120b’s published rates (31 818 per million input tokens and 68 182 per million output tokens). The cap is 9 000, below the free 10 000 a day. One full coach run is about 1 800 neurons, and the page warns visitors when about one run is left.

- Paid providers are metered in tokens, with an optional `DAILY_TOKEN_CAP`. One coach run is roughly 40 000 tokens.

Requests are limited to six messages and 160 kB, and output to 5 000 tokens before the provider-specific floor.

## Report presentation

The report draws attention to what matters most. A hero panel lists the three biggest leaks (the top recommendations, ranked on recency-weighted values), and the worst one gets a glowing border. Headline numbers count up, sections and cards fade in as they scroll into view, line charts draw themselves in, board arrows animate in, and trend statuses become badges (“fixed”, “improving”, “getting worse”, “new”). The effects layer works only on the DOM, so the same code enhances the live report, a downloaded report and a sample made by the Python tools. When the visitor prefers reduced motion, the content is the same and all motion is off.

## Privacy

Game data goes from Lichess or Chess.com straight to the browser, or through the Worker’s caching proxy when Chess.com can’t be reached directly. The Worker sees only the prompts for coach calls, which contain aggregate statistics, positions and Lichess game links, and it stores nothing except the daily usage counter. Downloaded reports are self-contained files that stay on the user’s machine.

## Limitations

- **Engine depth.** Depth 10 in WASM is noisy in sharp positions, so some gradings and tags will be wrong. Lichess’s server analysis is deeper and is preferred where it exists.

- **Heuristic tags.** Tactical tags look one ply deep. Deeper combinations, zwischenzugs and positional errors stay untagged.

- **Style match.** Speed is left out because old games have no clock times, so Anand's and Nakamura's pace is invisible. Sacrifices are left out because in most amateur games a lost piece is an accident. Openings shape everything that follows, so part of a match is opening choice.

- **Ratings.** The spread between players was measured around 1200 and is used at every rating. Chess.com ratings are shifted by 250 points to compare with Lichess, which is a rough guess.

- **Model reliability.** The coaches’ advice depends on the model following instructions. Prompts demand evidence and links, and answers are validated as JSON, but a model can still misread numbers or invent details.

- **Open endpoint.** A public deployment’s chat endpoint can be called directly. The daily cap bounds the damage but does not stop one visitor from using up the allowance. Cloudflare Access or rate-limiting rules can be added.

- **Single meter.** One global Durable Object is a serialisation point. This is fine at hobby scale, but a busy site would shard it.

- **Chess.com cost.** Every Chess.com game needs in-browser analysis, so large Chess.com imports take minutes. Opening names are rebuilt from URL slugs and can differ slightly from Lichess’s names.

- **API limits.** Lichess and Chess.com both rate-limit large downloads.

## Reproducibility

`npm install && npm run deploy` builds and deploys everything. `wrangler.test.jsonc` with `AI_TEST_URL` runs the Worker against a mock model. The `python/` directory has an earlier command-line implementation of the same analysis with native Stockfish, plus a Claude agent team with tool access to the data. `python/legend_match/` builds and validates the legend profiles; it and `src/style.js` give identical habits on 500 test games.
