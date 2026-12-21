// Model providers for the coach. Pick one with the AI_PROVIDER variable:
//   workers-ai (default)  Cloudflare Workers AI through the AI binding; no key needed.
//   anthropic             Claude through the Anthropic API; needs the ANTHROPIC_API_KEY secret.
//   openai                Any OpenAI-compatible chat completions API (OpenAI, OpenRouter, Groq,
//                         Together, a local Ollama or vLLM server…); needs OPENAI_BASE_URL and
//                         usually the OPENAI_API_KEY secret.
// Each provider takes { messages, maxTokens } (messages with system/user/assistant roles) and
// returns { text, inputTokens, outputTokens } (token counts may be null if the API doesn't say).
import Anthropic from "@anthropic-ai/sdk";

const num = (x) => (typeof x === "number" && Number.isFinite(x) ? x : null);

// ---------- Workers AI ----------
function workersText(r) {
  if (typeof r === "string") return r;
  if (typeof r?.response === "string") return r.response;
  const ch = r?.choices?.[0]; if (ch) return ch.message?.content ?? ch.text ?? "";
  if (Array.isArray(r?.output)) return r.output.filter((o) => o.type === "message").flatMap((o) => o.content || []).map((c) => c.text || "").join("");
  return r?.result?.response ?? "";
}
const workersAi = {
  name: "workers-ai",
  model: (env) => env.WORKERS_AI_MODEL || "@cf/openai/gpt-oss-120b",
  async run(env, { messages, maxTokens }) {
    const r = env.AI_TEST_URL // local tests only: a mock server instead of the AI binding
      ? await (await fetch(env.AI_TEST_URL, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ messages, max_tokens: maxTokens }) })).json()
      : await env.AI.run(this.model(env), { messages, max_tokens: maxTokens });
    const u = r?.usage || {};
    return { text: workersText(r), inputTokens: num(u.prompt_tokens ?? u.input_tokens), outputTokens: num(u.completion_tokens ?? u.output_tokens) };
  },
};

// ---------- Anthropic (Claude) ----------
const anthropic = {
  name: "anthropic",
  model: (env) => env.ANTHROPIC_MODEL || "claude-opus-5-5",
  async run(env, { messages, maxTokens }) {
    if (!env.ANTHROPIC_API_KEY) throw new Error("ANTHROPIC_API_KEY is not set (wrangler secret put ANTHROPIC_API_KEY).");
    const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, ...(env.ANTHROPIC_BASE_URL ? { baseURL: env.ANTHROPIC_BASE_URL } : {}) });
    const system = messages.filter((m) => m.role === "system").map((m) => m.content).join("\n\n");
    const chat = messages.filter((m) => m.role !== "system");
    const model = this.model(env);
    const params = {
      model,
      // Claude thinks before answering and the thinking counts toward max_tokens, so leave room.
      max_tokens: Math.max(maxTokens, +env.ANTHROPIC_MAX_TOKENS || 16000),
      ...(system ? { system } : {}),
      messages: chat,
      output_config: { effort: env.ANTHROPIC_EFFORT || "medium" },
    };
    // If Claude declines on safety grounds, let the API retry on a fallback model in the same call.
    const fallback = env.ANTHROPIC_FALLBACKS !== "off" && /^claude-(opus-5|fable-5|sonnet-5-5)/.test(model);
    let r;
    try {
      r = fallback
        ? await client.beta.messages.create({ ...params, betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" })
        : await client.messages.create(params);
    } catch (e) {
      if (e instanceof Anthropic.RateLimitError) throw new Error("429: Anthropic rate limit reached. Try again in a minute.");
      if (e instanceof Anthropic.AuthenticationError) throw new Error("Anthropic rejected the API key.");
      if (e instanceof Anthropic.APIError) throw new Error(`Anthropic API error ${e.status ?? ""}: ${e.message}`);
      throw e;
    }
    if (r.stop_reason === "refusal") throw new Error("Claude declined to answer this request.");
    const text = r.content.filter((b) => b.type === "text").map((b) => b.text).join("");
    return { text, inputTokens: num(r.usage?.input_tokens), outputTokens: num(r.usage?.output_tokens) };
  },
};

// ---------- OpenAI-compatible ----------
const openai = {
  name: "openai",
  model: (env) => env.OPENAI_MODEL,
  async run(env, { messages, maxTokens }) {
    if (!env.OPENAI_MODEL) throw new Error("OPENAI_MODEL is not set (the model name your API expects).");
    const base = (env.OPENAI_BASE_URL || "https://api.openai.com/v1").replace(/\/+$/, "");
    const headers = { "content-type": "application/json" };
    if (env.OPENAI_API_KEY) headers.authorization = `Bearer ${env.OPENAI_API_KEY}`;
    const tokenField = env.OPENAI_MAX_TOKENS_FIELD || "max_completion_tokens"; // some servers want "max_tokens"
    const res = await fetch(`${base}/chat/completions`, { method: "POST", headers,
      body: JSON.stringify({ model: this.model(env), messages, [tokenField]: Math.max(maxTokens, +env.OPENAI_MAX_TOKENS || 0) }) });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`${res.status}: ${j?.error?.message || "model API error"}`);
    const u = j.usage || {};
    return { text: j.choices?.[0]?.message?.content ?? "", inputTokens: num(u.prompt_tokens), outputTokens: num(u.completion_tokens) };
  },
};

const PROVIDERS = { "workers-ai": workersAi, anthropic, openai };
export function providerFor(env) {
  const p = PROVIDERS[(env.AI_PROVIDER || "workers-ai").toLowerCase()];
  if (!p) throw new Error(`Unknown AI_PROVIDER "${env.AI_PROVIDER}". Use workers-ai, anthropic or openai.`);
  return p;
}
