// Serves the static site and runs the coach's model calls.
// The model provider is chosen with AI_PROVIDER (see providers.js); Workers AI is the default.
// A Durable Object counts usage each UTC day and refuses requests past the daily cap:
//   - Workers AI: neurons, capped at DAILY_CAP (default 9,000, under the free 10,000 a day).
//   - Other providers: tokens, capped at DAILY_TOKEN_CAP if you set it (no cap otherwise).
import { DurableObject } from "cloudflare:workers";
import { providerFor } from "./providers.js";

// Workers AI price for gpt-oss-120b, in neurons per token (used only for the workers-ai provider).
const IN_RATE = 31818 / 1e6, OUT_RATE = 68182 / 1e6;
const DEFAULT_NEURON_CAP = 9000;
const NEURONS_PER_RUN = 1800, TOKENS_PER_RUN = 40000; // rough cost of one full coach run (3 specialists + head coach)
const MAX_OUT = 5000, MAX_BODY = 160000;

export class UsageMeter extends DurableObject {
  async used(day) { return (await this.ctx.storage.get(day)) || 0; }
  // Reserve an estimate before calling the model; refuse if it would cross the cap.
  async reserve(day, est, cap) {
    const u = (await this.ctx.storage.get(day)) || 0;
    if (cap && u + est > cap) return { ok: false, used: u };
    await this.ctx.storage.put(day, u + est);
    return { ok: true, used: u + est };
  }
  async adjust(day, delta) {
    const u = Math.max(0, ((await this.ctx.storage.get(day)) || 0) + delta);
    await this.ctx.storage.put(day, u);
    for (const k of (await this.ctx.storage.list()).keys()) if (k < day) await this.ctx.storage.delete(k); // forget old days
    return u;
  }
}

const json = (status, obj) => new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
const today = () => new Date().toISOString().slice(0, 10);

// How usage is counted and capped for the active provider.
function meterFor(env, provider) {
  if (provider.name === "workers-ai") {
    return { unit: "neurons", cap: +env.DAILY_CAP || DEFAULT_NEURON_CAP, perRun: NEURONS_PER_RUN,
      cost: (i, o) => i * IN_RATE + o * OUT_RATE };
  }
  return { unit: "tokens", cap: +env.DAILY_TOKEN_CAP || 0, perRun: TOKENS_PER_RUN, cost: (i, o) => i + o };
}
const quotaOf = (m, provider, env) => (used) => m.cap
  ? { used: Math.round(used), cap: m.cap, unit: m.unit, remaining: Math.max(0, Math.round(m.cap - used)), runs_left: Math.max(0, Math.floor((m.cap - used) / m.perRun)), run_cost: m.perRun, resets: "00:00 UTC", provider: provider.name, model: provider.model(env) }
  : { used: Math.round(used), cap: null, unit: m.unit, unlimited: true, provider: provider.name, model: provider.model(env) };

async function coach(request, env, url) {
  let provider; try { provider = providerFor(env); } catch (e) { return json(500, { error: e.message }); }
  const meter = env.METER.get(env.METER.idFromName("global"));
  const m = meterFor(env, provider), day = today(), quota = quotaOf(m, provider, env);
  if (url.pathname === "/api/coach/quota" && request.method === "GET") return json(200, quota(await meter.used(day)));
  if (url.pathname !== "/api/coach/chat" || request.method !== "POST") return json(404, { error: "Not found" });
  const raw = await request.text();
  if (raw.length > MAX_BODY) return json(413, { error: "Request too large." });
  let body; try { body = JSON.parse(raw); } catch { return json(400, { error: "Bad JSON" }); }
  const messages = (Array.isArray(body.messages) ? body.messages : []).filter((x) => ["system", "user", "assistant"].includes(x?.role) && typeof x.content === "string").slice(0, 6).map(({ role, content }) => ({ role, content }));
  if (!messages.some((x) => x.role === "user")) return json(400, { error: "No user message" });
  const maxTokens = Math.min(MAX_OUT, Math.max(256, +body.max_tokens || 2000));
  const inEst = Math.ceil(messages.reduce((a, x) => a + x.content.length, 0) / 3.5);
  const est = m.cost(inEst, maxTokens);
  const res = await meter.reserve(day, est, m.cap);
  if (!res.ok) return json(429, { error: "Today's AI allowance for this site is used up. It resets at 00:00 UTC.", quota: quota(res.used) });
  let out;
  try {
    out = await provider.run(env, { messages, maxTokens });
  } catch (e) {
    await meter.adjust(day, -est);
    const msg = String(e?.message || e);
    if (provider.name === "workers-ai" && /429|limit|exceeded|neuron/i.test(msg)) return json(429, { error: "Cloudflare's free AI allowance is used up for today. It resets at 00:00 UTC.", quota: quota(m.cap) });
    if (/^429/.test(msg)) return json(429, { error: msg.replace(/^429:\s*/, "") });
    return json(502, { error: "The AI model failed: " + msg.slice(0, 200) });
  }
  const cost = out.inputTokens != null && out.outputTokens != null ? m.cost(out.inputTokens, out.outputTokens) : est;
  const used = await meter.adjust(day, cost - est);
  return json(200, { text: out.text, quota: quota(used) });
}

// Fallback proxy for the Chess.com public API, used only if the browser can't fetch it directly.
// Restricted to player archive endpoints, GET only, cached at the edge for 10 minutes.
async function chessComProxy(request, url) {
  if (request.method !== "GET") return json(405, { error: "GET only" });
  const target = url.searchParams.get("u") || "";
  if (!/^https:\/\/api\.chess\.com\/pub\/player\/[a-z0-9_-]{1,40}\/games\/(archives|\d{4}\/\d{2})$/i.test(target)) return json(400, { error: "Only Chess.com player archive URLs are allowed." });
  const res = await fetch(target, { headers: { "user-agent": "chess-coach (open source)" }, cf: { cacheTtl: 600, cacheEverything: true } });
  return new Response(res.body, { status: res.status, headers: { "content-type": "application/json", "cache-control": "public, max-age=600" } });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/coach/")) return coach(request, env, url);
    if (url.pathname === "/api/chesscom") return chessComProxy(request, url);
    return env.ASSETS.fetch(request);
  },
};
