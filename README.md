# Chess Coach

**Chess Coach for Lichess and Chess.com.** Type a username from either site and get an animated coaching report on that player's games:

- **Every move graded** with engine analysis, using Lichess's win-chance formula. Lichess games use Lichess's own analysis where it exists. Chess.com games, and any other unanalysed games, are analysed by Stockfish 19 in your browser.
- **Recurring mistakes** tagged by tactical pattern: hanging pieces, missed free material, forks, pins, missed and allowed mates.
- **Progress over time**: each pattern tracked across chronological blocks of games, marked fixed, improving, steady, worsening or new.
- **Openings**: results per opening, where in your main lines the first mistake usually comes, recurring problem positions with the better move, and new openings to try. Every line is a clickable board.
- **Your story**: full-screen slides you tap through, like stories on a phone. Who you attack and defend like, what rating you played like, your best win, greatest escape, most expensive move, what to fix first, and a poster to save or share.
- **Which legend you play like**: 24 habits measured from your games, compared with what is normal at your rating, and matched against 16 legends whose profiles come from their own games. You get an overall match and separate ones for the opening, attack, defence and endings, with how sure it is. In tests it recognises a legend from 200 unseen games 89% of the time (guessing: 6%).
- **How likely each blunder was**: under every blunder in the review section, the chance that a player with your rating and time left would go wrong in the same position. A small neural network works it out in the browser.
- **AI coaches** (optional): three specialists (openings, tactics, endgame and clock) and a head coach write a prioritised report and a 7-day training plan.
- **Built to grab attention**: the report opens with your three biggest leaks, numbers count up, charts draw in as you scroll, critical weaknesses glow, and improvements get "fixed" badges. All motion is turned off for visitors who prefer reduced motion.

All of the analysis runs in the browser. The only server part is a small Cloudflare Worker that serves the page and forwards the AI coach's requests to the model you choose.

## Self-hosting

You need Node.js 20+ and a Cloudflare account (the free plan is enough).

```bash
git clone https://github.com/CaffineAddic/chess-coach.git
cd chess-coach
npm install
npx wrangler login
npm run deploy        # builds into public/ and deploys the Worker
```

Wrangler prints the URL (`https://chess-coach.<your-subdomain>.workers.dev`). To use your own domain, add a `routes` entry in `wrangler.jsonc` (there's a commented example).

Local development: `npm run dev`, then open http://localhost:8787.

## Choosing the AI model

The analysis needs no AI. The model is used only for "Ask the coaches" and for the "Explain my match" button. Set `AI_PROVIDER` in the `vars` block of `wrangler.jsonc` and put keys in Worker secrets (never in the file).

### Cloudflare Workers AI (default)

```jsonc
"vars": { "AI_PROVIDER": "workers-ai" }
```

No key needed. It uses `@cf/openai/gpt-oss-120b` through the `AI` binding. Cloudflare gives every account 10,000 free neurons a day, which is about five full coach runs. The Worker stops at 9,000 (`DAILY_CAP`), and the page warns visitors when the allowance is nearly used up. Change the model with `WORKERS_AI_MODEL`. Usage is counted with gpt-oss-120b's neuron rates, so adjust `IN_RATE` and `OUT_RATE` in `worker/index.js` if you switch models.

### Anthropic (Claude)

```jsonc
"vars": { "AI_PROVIDER": "anthropic", "ANTHROPIC_MODEL": "claude-opus-5-5", "DAILY_TOKEN_CAP": "2000000" }
```

```bash
npx wrangler secret put ANTHROPIC_API_KEY
npm run deploy
```

Get a key from the Claude Console (console.anthropic.com). Optional settings:

| Variable | Default | What it does |
|---|---|---|
| `ANTHROPIC_MODEL` | `claude-opus-5-5` | Any Claude model id, for example `claude-sonnet-5-5` for a cheaper run. |
| `ANTHROPIC_EFFORT` | `medium` | How hard Claude thinks: `low`, `medium`, `high`, `xhigh` or `max`. |
| `ANTHROPIC_MAX_TOKENS` | `16000` | Output budget per call, thinking included. |
| `ANTHROPIC_FALLBACKS` | on | If Claude declines a request on safety grounds, the API retries on a fallback model in the same call. Set to `off` to turn it off. |
| `ANTHROPIC_BASE_URL` | Anthropic API | For a proxy or gateway. |

### Any OpenAI-compatible API

This works with OpenAI, OpenRouter, Groq, Together, DeepSeek, Mistral, or a local Ollama or vLLM server exposed over HTTPS.

```jsonc
"vars": { "AI_PROVIDER": "openai", "OPENAI_BASE_URL": "https://openrouter.ai/api/v1", "OPENAI_MODEL": "your-model-name" }
```

```bash
npx wrangler secret put OPENAI_API_KEY     # skip if your server needs no key
npm run deploy
```

Set `OPENAI_MAX_TOKENS_FIELD` to `max_tokens` if your server doesn't accept `max_completion_tokens`. The coaches ask for JSON answers, so pick a model that follows instructions well.

### Spending cap

With `anthropic` and `openai`, the site is open to anyone who finds it, and every coach run spends your money: one run is roughly 40,000 tokens. Set `DAILY_TOKEN_CAP` to stop at a daily limit (input plus output tokens, reset at 00:00 UTC). Without it there is no cap. You can also put the site behind Cloudflare Access to make it private.

## How it works

### Analysis pipeline (in the browser)

```mermaid
flowchart LR
    U([Username]) --> SRC{Site}
    SRC -- Lichess --> API[Lichess API<br/>games, clocks,<br/>openings, evals]
    SRC -- Chess.com --> CC[Chess.com API<br/>monthly archives,<br/>PGN to Lichess shape]
    API --> Q{Engine<br/>evals?}
    CC --> Q
    Q -- yes --> G
    Q -- no --> SF[Stockfish 19<br/>WASM workers]
    SF --> G[Grade moves<br/>win-% drop]
    G --> T[Tactical tags]
    G --> TL[Temporal model<br/>blocks, early vs recent,<br/>weighted now]
    T --> TL
    TL --> OP[Openings<br/>deep dive]
    G --> ST[24 habits vs<br/>your rating] --> SM[Legend match]
    TL --> R([Animated report])
    OP --> R
    SM --> R
```

### Agent structure

```mermaid
flowchart TB
    subgraph B [Browser]
        direction TB
        S[Analysed games<br/>stats, timeline, openings,<br/>errors, clock, style] --> P1[Openings pack]
        S --> P2[Tactics pack]
        S --> P3[Endgame and clock pack]
        P1 --> A1[Openings<br/>specialist]
        P2 --> A2[Tactics<br/>specialist]
        P3 --> A3[Endgame and clock<br/>specialist]
        A1 -- JSON findings --> HC[Head coach]
        A2 -- JSON findings --> HC
        A3 -- JSON findings --> HC
        HC --> OUT([Coach's report<br/>priorities, new openings,<br/>7-day plan])
        SM[Legend match] -.-> EX[Style explainer]
    end
    subgraph W [Cloudflare Worker: /api/coach/chat]
        direction LR
        M[UsageMeter<br/>reserve estimate,<br/>settle real usage,<br/>daily cap] --> PS{AI_PROVIDER}
        PS -- workers-ai --> W1[Workers AI<br/>gpt-oss-120b]
        PS -- anthropic --> W2[Claude<br/>Anthropic API]
        PS -- openai --> W3[OpenAI-compatible<br/>API]
    end
    A1 & A2 & A3 & HC & EX <==> M
```

SVG copies of both diagrams are in [`docs/`](docs/). The [technical report](docs/technical-report.md) ([PDF](docs/technical-report.pdf), [LaTeX](docs/technical-report.tex)) explains the design, the grading and temporal model, the style-match method, the agents, the cost caps and the limitations.

| Piece | File |
|---|---|
| Lichess and Chess.com download, Chess.com PGN to Lichess shape | `src/app.js`, `src/chesscom.js` |
| Stockfish WASM worker pool | `src/engine.js` |
| Grading, tactical tags, temporal model, openings | `src/analysis.js` |
| Legend match: habits and matching | `src/style.js` |
| Colours, portraits, legend result and style chart | `src/look.js` |
| "You played like a 1600" | `src/level.js`, fitted by `python/level/` |
| Story slides and the poster | `src/stories.js`, with the moments picked in `src/facts.js` |
| Copy-link button and page events | `src/events.js` (the page announces finished reports, saved or shared posters and copied links; nothing in this repo records them) |
| Link preview picture | `public/preview.jpg`. Add an `og:image` tag with your own domain in `public/index.html` |
| Chance of a blunder | `src/blunder.js` runs the network in plain JavaScript, `src/odds.js` shows the result, `src/odds-demo.js` is the front-page example, `public/model/blunder.bin` holds the weights (1.6 MB). `npm test` checks it against PyTorch's answers |
| Legend photos and fonts | `public/legends/` (see its `CREDITS.md`), `public/fonts/` |
| Measured legend and rating profiles | `src/legends.json`, built by `python/legend_match/` |
| Report HTML, clickable boards, animations | `src/report.js`, `src/player.js`, `src/fx.js` |
| Agents: evidence packs, prompts, JSON workflow | `src/agents.js` |
| Homepage animation and legend showcase | `src/hero.js`, `src/animboard.js` |
| Worker: metering, providers, Chess.com proxy | `worker/index.js`, `worker/providers.js` |

- `build.sh` bundles `src/` with esbuild into `public/app.js` and `public/player.js`, and copies the Stockfish engine into `public/engine/`.
- The "Download report" button saves a self-contained HTML file whose boards and animations still work offline.
- The page asks Chess.com's public API directly first. If the browser can't reach it (for example because of CORS), it falls back to the Worker's `/api/chesscom` proxy, which only accepts Chess.com player-archive URLs and caches them for 10 minutes.
- If you put a report at `public/sample.html`, the homepage links to it as a sample. Without one, the links are hidden.

## Python version

`python/` has the original command-line tools: the same analysis in Python with native Stockfish, an offline opening trainer, and a Claude agent team with tool access to the data. See `python/README.md`. `python/legend_match/` has the legend match, with the scripts that measure and test its profiles.

## Testing without a model

`wrangler.test.jsonc` has no AI binding. Put `AI_TEST_URL=http://127.0.0.1:8799/` in `.dev.vars`, run any server there that answers POSTs with `{"choices":[{"message":{"content":"..."}}]}`, then `npx wrangler dev -c wrangler.test.jsonc`.

## Licence

MIT for this project's code (see `LICENSE`). The Stockfish engine that `build.sh` copies from the `stockfish` npm package is GPL-3.0, and its licence ships with it in `public/engine/COPYING.txt`. Game data comes from the public [Lichess API](https://lichess.org/api) and the [Chess.com Published-Data API](https://www.chess.com/news/view/published-data-api). Legend profiles were measured on games from [PGN Mentor](https://www.pgnmentor.com/files.html), and the rating averages on the [Lichess open database](https://database.lichess.org/) (CC0). Only averages are included here. Legend photos come from Wikimedia Commons under their own licences, listed in [`public/legends/CREDITS.md`](public/legends/CREDITS.md). The fonts are Big Shoulders Display and Familjen Grotesk (SIL Open Font License). Chess Coach isn't affiliated with Lichess or Chess.com. The homepage replays famous 19th- and early-20th-century games, which are in the public domain.
