# Lichess coach

Type a Lichess username and get a full coaching report on that player's games:

- **Every move graded** with engine analysis (Lichess's own analysis where it exists, Stockfish 19 in your browser for the rest), using Lichess's win-chance formula.
- **Recurring mistakes** tagged by tactical pattern: hanging pieces, missed free material, forks, pins, missed and allowed mates.
- **Progress over time**: each pattern tracked across chronological blocks of games, marked fixed, improving, steady, worsening or new.
- **Openings**: results per opening, where in your main lines the first mistake usually comes, recurring problem positions with the better move, and new openings to try. Every line is a clickable board.
- **Famous-player style match**: five style traits (attack, sacrifices, open positions, endgame play, solidity) measured from your games and matched against 16 legends, from Morphy and Tal to Petrosian and Carlsen.
- **AI coaches** (optional): three specialists (openings, tactics, endgame and clock) and a head coach write a prioritised report and a 7-day training plan.

All of the analysis runs in the browser. The only server part is a small Cloudflare Worker that serves the page and forwards the AI coach's requests to the model you choose.

## Self-hosting

You need Node.js 20+ and a Cloudflare account (the free plan is enough).

```bash
git clone https://github.com/CaffineAddic/lichess-coach.git
cd lichess-coach
npm install
npx wrangler login
npm run deploy        # builds into public/ and deploys the Worker
```

Wrangler prints the URL (`https://lichess-coach.<your-subdomain>.workers.dev`). To use your own domain, add a `routes` entry in `wrangler.jsonc` (there's a commented example).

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

```
Browser                                                     Worker (worker/)
───────                                                     ────────────────
Lichess API ─► src/analysis.js  grade moves, tag patterns,   /api/coach/chat ─► providers.js
               timeline, openings, suggestions                │                  ├─ Workers AI
Stockfish WASM (src/engine.js) for unanalysed games          │                  ├─ Anthropic
src/style.js   style traits + famous-player match            │                  └─ OpenAI-compatible
src/report.js  HTML report with clickable boards             │
src/agents.js  3 specialists + head coach ───────────────────┘  UsageMeter (Durable Object): daily cap
src/hero.js    homepage animation and legend showcase
```

- `build.sh` bundles `src/` with esbuild into `public/app.js` and `public/player.js`, and copies the Stockfish engine into `public/engine/`.
- The "Download report" button saves a self-contained HTML file whose boards still work offline.
- If you put a report at `public/sample.html`, the homepage links to it as a sample. Without one, the links are hidden.

## Python version

`python/` has the original command-line tools: the same analysis in Python with native Stockfish, an offline opening trainer, and a Claude agent team with tool access to the data. See `python/README.md`.

## Testing without a model

`wrangler.test.jsonc` has no AI binding. Put `AI_TEST_URL=http://127.0.0.1:8799/` in `.dev.vars`, run any server there that answers POSTs with `{"choices":[{"message":{"content":"..."}}]}`, then `npx wrangler dev -c wrangler.test.jsonc`.

## Licence

MIT for this project's code (see `LICENSE`). The Stockfish engine that `build.sh` copies from the `stockfish` npm package is GPL-3.0, and its licence ships with it in `public/engine/COPYING.txt`. Game data comes from the public [Lichess API](https://lichess.org/api). The homepage replays famous 19th- and early-20th-century games, which are in the public domain.
