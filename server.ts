// Dubias Neo — custom WebUI + backend for the Dubias model fingerprint detector.
// API keys are never stored or logged: in server-forward mode the key is used
// transiently for the upstream calls and then discarded.
import { join } from "node:path";
import { AsyncLocalStorage } from "node:async_hooks";
import { testApi, endpoint, directTransport } from "../dubias/shared/detection.ts";
import { probeTokenizer } from "../dubias/shared/tokenizer-probe.ts";
import { assertTokenizerBank } from "../dubias/shared/tokenizer-bank.ts";
import { promptRenderer } from "../dubias/shared/prompt-image.ts";
import { appendFileSync } from "node:fs";
import { generateChallenges } from "../dubias/shared/challenge-browser.js";
import { analyzeSharedOutputs } from "../dubias/shared/shared-detector.ts";
import { decodeDetector } from "../dubias/shared/detector-codec.ts";

const PORT = Number(process.env.PORT || 8787);
const HOST = process.env.HOST || "0.0.0.0";
const DATA_DIR = process.env.DUBIAS_DATA_DIR || join(import.meta.dir, "../dubias/data");
const PUBLIC_DIR = join(import.meta.dir, "public");

console.log(`[dubias-neo] loading reference data from ${DATA_DIR} ...`);
const bank = await Bun.file(join(DATA_DIR, "unified_bank.json")).json();
const detector = decodeDetector(new Uint8Array(await Bun.file(join(DATA_DIR, "shared_detector.bin")).arrayBuffer()));
const tokenizerBank = await Bun.file(join(DATA_DIR, "tokenizer_bank.json")).json();
assertTokenizerBank(tokenizerBank);
let renderPromptCache: any = null;
async function getRenderPrompt() {
  if (!renderPromptCache) {
    const font = await Bun.file(join(import.meta.dir, "../dubias/shared/prompt-font.otf")).arrayBuffer();
    renderPromptCache = promptRenderer(font);
  }
  return renderPromptCache;
}
function contribute(model: string, analysis: any) {
  try {
    appendFileSync(join(import.meta.dir, "contributions.jsonl"),
      JSON.stringify({ t: new Date().toISOString(), model, prediction: analysis?.prediction_name, probability: analysis?.probability }) + "\n");
  } catch {}
}
console.log(`[dubias-neo] bank loaded: ${bank.models.length} models, built_at=${bank.built_at}`);

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });

function sanitize(message: string, secret?: string): string {
  let m = String(message || "请求失败");
  if (secret) m = m.replaceAll(secret, "[REDACTED]");
  // Strip anything that looks like a bearer token / api key just in case.
  m = m.replace(/(sk-[A-Za-z0-9_-]{8,})/g, "[REDACTED]");
  return m.slice(0, 500);
}

function analyze(outputs: { text: string; expected_count: number }[]) {
  return analyzeSharedOutputs(outputs as any, bank, detector, { allowPartial: true });
}


const CLIENT_HEADERS: Record<string, Record<string,string>> = {
  "codex-desktop": { "User-Agent": "Codex Desktop/0.77.0 (Windows 10.0.26100; x86_64)", "originator": "codex_desktop" },
  "codex-cli": { "User-Agent": "codex_cli_rs/0.77.0 (Windows 10.0.26100; x86_64) WindowsTerminal", "originator": "codex_cli_rs" },
  "claude-desktop": { "User-Agent": "Claude Desktop/2.0.76 (Windows 10.0.26100; x86_64)", "x-app": "desktop", "anthropic-dangerous-direct-browser-access": "true" },
  "claude-cli": { "User-Agent": "claude-cli/2.0.76 (external, cli)", "x-app": "cli", "anthropic-dangerous-direct-browser-access": "true" },
  opencode: { "User-Agent": "opencode/1.1.36", "x-opencode-session": "ses_" + Math.random().toString(36).slice(2, 18) },
  "opencode-harness": { "User-Agent": "opencode-harness/1.1.36", "x-opencode-session": "ses_" + Math.random().toString(36).slice(2, 18), "x-opencode-client": "harness" },
  cursor: { "User-Agent": "Cursor/2.4.0 (Windows 10.0.26100; x86_64)", "x-cursor-client": "desktop" },
};
const clientStore = new AsyncLocalStorage<Record<string,string>>();
const origFetch = globalThis.fetch;
globalThis.fetch = ((input: any, init: any = {}) => {
  const extra = clientStore.getStore();
  if (!extra) return origFetch(input, { ...init, redirect: "error" });
  const headers = new Headers(init.headers || {});
  for (const [k, v] of Object.entries(extra)) headers.set(k, v);
  return origFetch(input, { ...init, headers, redirect: "error" });
}) as typeof fetch;
async function withClient<T>(client: string, fn: () => Promise<T>): Promise<T> {
  const base = CLIENT_HEADERS[client];
  if (!base) return fn();
  const extra = { ...base };
  if (extra["x-opencode-session"])
    extra["x-opencode-session"] = "ses_" + Math.random().toString(36).slice(2, 18) + Math.random().toString(36).slice(2, 10);
  return clientStore.run(extra, fn);
}



function isPrivateIp(ip: string): boolean {
  if (ip.includes(":")) return ip === "::1" || ip.toLowerCase().startsWith("fe80") || ip.toLowerCase().startsWith("fc") || ip.toLowerCase().startsWith("fd");
  const p = ip.split(".").map(Number);
  if (p.length !== 4 || p.some(isNaN)) return false;
  return p[0] === 10 || p[0] === 127 || p[0] === 0 ||
    (p[0] === 172 && p[1] >= 16 && p[1] <= 31) ||
    (p[0] === 192 && p[1] === 168) ||
    (p[0] === 169 && p[1] === 254) ||
    (p[0] === 100 && p[1] >= 64 && p[1] <= 127);
}
async function validPublicHttps(raw: string): Promise<boolean> {
  let u: URL;
  try { u = new URL(raw); } catch { return false; }
  if (u.protocol !== "https:") return false;
  const host = u.hostname.toLowerCase();
  if (host === "localhost" || host.endsWith(".local") || host.endsWith(".internal")) return false;
  if (/^[\d.]+$/.test(host) || host.includes(":")) return !isPrivateIp(host);
  try {
    const { lookup } = await import("node:dns/promises");
    const addrs = await lookup(host, { all: true });
    return addrs.length > 0 && addrs.every(a => !isPrivateIp(a.address));
  } catch { return false; }
}
function bodyTooLarge(req: Request): boolean {
  const len = Number(req.headers.get("content-length") || 0);
  return len > 512 * 1024;
}

const TURNSTILE_SITE_KEY = "0x4AAAAAAHCxne8NIOUgj-KK";
async function turnstileSecret(): Promise<string> {
  try { return (await Bun.file("/opt/dubias-neo-app/turnstile-secret.txt").text()).trim(); }
  catch { return ""; }
}
async function passSignature(secret: string, exp: number): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(String(exp)));
  return [...new Uint8Array(sig)].map(b => b.toString(16).padStart(2, "0")).join("");
}
async function issuePass(): Promise<string> {
  const secret = await turnstileSecret();
  if (!secret) return "";
  const exp = Date.now() + 10 * 60 * 1000;
  return `pass.${exp}.${await passSignature(secret, exp)}`;
}
async function verifyTurnstile(token: string): Promise<boolean> {
  const secret = await turnstileSecret();
  if (!secret) return true; // not configured yet
  if (!token) return false;
  if (token.startsWith("pass.")) {
    const [, expStr, sig] = token.split(".");
    const exp = Number(expStr);
    if (!exp || exp < Date.now()) return false;
    return sig === await passSignature(secret, exp);
  }
  try {
    const r = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ secret, response: token }),
    });
    const d: any = await r.json();
    return !!d.success;
  } catch { return false; }
}


async function runWithMetrics(config: any, challenges: any[]) {
  const renderPrompt = config.imageMode ? await getRenderPrompt() : undefined;
  const probing = config.tokenizer
    ? probeTokenizer(config, tokenizerBank, { url: endpoint(config), transport: directTransport, concurrency: 4 }).catch((e:any)=>({ error:{message:String(e?.message||e)}, verdict:null, baselineDrift:false, steps:[] }))
    : null;
  const starts = new Map<number, number>();
  const metrics: any[] = challenges.map(() => ({}));
  const outputs = await testApi(config, challenges, (p: any) => {
    (p.challenges || []).forEach((s: any, i: number) => {
      if (s.state === "requesting" && !starts.has(i)) starts.set(i, performance.now());
      if (["done", "capped", "rejected"].includes(s.state) && starts.has(i) && !metrics[i].elapsedMs) {
        metrics[i].elapsedMs = Math.round(performance.now() - starts.get(i)!);
        if (s.throughput) {
          metrics[i].ttftMs = Math.round(s.throughput.ttftMs);
          if (s.throughput.tokensPerSecond) metrics[i].tokensPerSecond = Math.round(s.throughput.tokensPerSecond);
        }
      }
    });
  }, undefined, directTransport, renderPrompt);
  const tokenizer = probing ? await probing : undefined;
  return { outputs: outputs.map((o: any, i: number) => ({ ...o, metrics: metrics[i] })), metrics, tokenizer };
}

const server = Bun.serve({
  port: PORT,
  hostname: HOST,
  idleTimeout: 255,
  async fetch(req) {
    const url = new URL(req.url);
    const path = url.pathname;

    try {
      if (path === "/api/turnstile-config" && req.method === "GET") {
        return json({ enabled: !!(await turnstileSecret()), siteKey: TURNSTILE_SITE_KEY });
      }
      if (path === "/api/turnstile-pass" && req.method === "POST") {
        const body = await req.json().catch(() => null);
        if (!(await verifyTurnstile(String(body?.turnstileToken ?? ""))))
          return json({ error: "机器人验证未通过，请重试" }, 400);
        return json({ pass: await issuePass() });
      }
      if (path === "/api/models" && req.method === "GET") {
        return json({
          built_at: bank.built_at,
          models: bank.models.map((m: any) => ({
            id: m.id,
            display_name: m.display_name,
            family: m.family,
            family_name: m.family_name,
            response_count: m.response_count,
          })),
        });
      }


      if (path === "/api/relay-models" && req.method === "POST") {
        const body = await req.json().catch(() => null);
        const baseUrl = String(body?.baseUrl ?? "").trim().replace(/\/+$/, "");
        const apiKey = String(body?.apiKey ?? "");
        const client = body?.client in CLIENT_HEADERS ? body.client : "";
        if (!baseUrl) return json({ error: "请先填写 API 地址" }, 400);
        if (!(await verifyTurnstile(String(body?.turnstileToken ?? ""))))
          return json({ error: "机器人验证未通过，请重试" }, 400);
        if (!(await validPublicHttps(baseUrl)))
          return json({ error: "API 地址需为公网 https 地址" }, 400);
        const modelsUrl = baseUrl.endsWith("/models") ? baseUrl
          : baseUrl + (baseUrl.endsWith("/v1") ? "/models" : "/v1/models");
        try {
          const r = await withClient(client, () => fetch(modelsUrl, {
            headers: { Authorization: `Bearer ${apiKey}`, Accept: "application/json" },
            signal: AbortSignal.timeout(20000), redirect: "error",
          }));
          if (!r.ok) return json({ error: `中转站返回 HTTP ${r.status}，请检查地址和 Key` }, 400);
          const j: any = await r.json().catch(() => null);
          const list = Array.isArray(j?.data) ? j.data : Array.isArray(j?.models) ? j.models : Array.isArray(j) ? j : [];
          const models = [...new Set(list.map((m: any) => String(m?.id ?? m?.name ?? m ?? "")).filter(Boolean))].sort();
          if (!models.length) return json({ error: "中转站没有返回模型列表" }, 400);
          return json({ models, source: "server" });
        } catch (e: any) {
          return json({ error: sanitize("获取模型列表失败：" + (e?.message || e), apiKey) }, 400);
        }
      }

      if (path === "/api/challenges" && req.method === "GET") {
        return json({ challenges: generateChallenges(3) });
      }

      if (path === "/api/analyze" && req.method === "POST") {
        const body = await req.json().catch(() => null);
        if (!(await verifyTurnstile(String(body?.turnstileToken ?? ""))))
          return json({ error: "机器人验证未通过，请重试" }, 400);
        const outputs = Array.isArray(body?.outputs) ? body.outputs : null;
        if (!outputs || outputs.length === 0 || outputs.length > 3)
          return json({ error: "outputs 需为 1~3 条回答" }, 400);
        const clean = outputs.map((o: any) => ({
          text: String(o?.text ?? "").slice(0, 50_000),
          expected_count: Number(o?.expected_count) || 0,
        }));
        const analysis:any = analyze(clean); analysis.metrics = outputs.map((o:any)=>o?.metrics||{}); if (body?.contribute) contribute(String(body?.model||''), analysis); return json({ analysis });
      }

      if (path === "/api/detect" && req.method === "POST") {
        const body = await req.json().catch(() => null);
        const baseUrl = String(body?.baseUrl ?? "").trim();
        const apiKey = String(body?.apiKey ?? "");
        const model = String(body?.model ?? "").trim();
        const format = ["openai", "responses", "anthropic", "gemini"].includes(body?.format) ? body.format : "openai";
        const effort = String(body?.effort ?? "default").trim() || "default";
        const client = body?.client in CLIENT_HEADERS ? body.client : "";
        if (!baseUrl || !model) return json({ error: "请填写 API 地址和模型名" }, 400);
        if (!(await verifyTurnstile(String(body?.turnstileToken ?? ""))))
          return json({ error: "机器人验证未通过，请重试" }, 400);
        if (!(await validPublicHttps(baseUrl)))
          return json({ error: "API 地址需为公网 https 地址" }, 400);
        try {
          const challenges = generateChallenges(3);
          const { outputs, metrics, tokenizer } = await withClient(client, () => runWithMetrics(
            { baseUrl, apiKey, model, effort, format, stream: body?.stream !== false, parallel: body?.parallel !== false, relaxed: !!body?.relaxed, tokenizer: !!body?.tokenizer, imageMode: !!body?.imageMode } as any,
            challenges as any,
          ));
          const analysis:any = analyze(outputs); analysis.metrics = metrics; if (tokenizer) analysis.tokenizer = { verdict: tokenizer.verdict, baselineDrift: tokenizer.baselineDrift, error: tokenizer.error?.message }; if (body?.contribute) contribute(model, analysis);
          return json({
            analysis,
            outputs,
            outputs_count: outputs.filter((o) => o.text).length,
            number_counts: outputs.map((o) => (o.text.match(/-?\d+/g) || []).length),
          });
        } catch (e: any) {
          return json({ error: sanitize(e?.message, apiKey), code: e?.code || "detect_failed" }, 400);
        }
      }


      if (path === "/api/detect-samples" && req.method === "POST") {
        const body = await req.json().catch(() => null);
        const baseUrl = String(body?.baseUrl ?? "").trim();
        const apiKey = String(body?.apiKey ?? "");
        const model = String(body?.model ?? "").trim();
        const format = ["openai", "responses", "anthropic", "gemini"].includes(body?.format) ? body.format : "openai";
        const effort = String(body?.effort ?? "default").trim() || "default";
        const client = body?.client in CLIENT_HEADERS ? body.client : "";
        const count = Math.min(3, Math.max(1, Number(body?.count) || 1));
        if (!baseUrl || !model) return json({ error: "请填写 API 地址和模型名" }, 400);
        if (!(await verifyTurnstile(String(body?.turnstileToken ?? ""))))
          return json({ error: "机器人验证未通过，请重试" }, 400);
        if (!(await validPublicHttps(baseUrl)))
          return json({ error: "API 地址需为公网 https 地址" }, 400);
        try {
          const challenges = generateChallenges(count);
          const { outputs } = await withClient(client, () => runWithMetrics(
            { baseUrl, apiKey, model, effort, format, stream: body?.stream !== false, parallel: body?.parallel !== false, relaxed: !!body?.relaxed, tokenizer: !!body?.tokenizer, imageMode: !!body?.imageMode } as any,
            challenges as any,
          ));
          return json({ outputs });
        } catch (e: any) {
          return json({ error: sanitize(e?.message, apiKey), code: e?.code || "detect_failed" }, 400);
        }
      }

      if (path === "/api/contributions" && req.method === "GET") {
        try { const txt = await Bun.file(join(import.meta.dir, "contributions.jsonl")).text(); return json({ count: txt.split("\n").filter(Boolean).length }); }
        catch { return json({ count: 0 }); }
      }
      if (path.startsWith("/api/")) return json({ error: "not found" }, 404);

      // Static frontend
      const filePath = path === "/" ? join(PUBLIC_DIR, "index.html") : join(PUBLIC_DIR, path.replace(/^\/+/, ""));
      if (!filePath.startsWith(PUBLIC_DIR)) return new Response("forbidden", { status: 403 });
      const file = Bun.file(filePath);
      if (await file.exists()) return new Response(file, { headers: { "Cache-Control": "no-store" } });
      return new Response(Bun.file(join(PUBLIC_DIR, "index.html")), { headers: { "Cache-Control": "no-store" } });
    } catch (e: any) {
      console.error("[dubias-neo] error:", sanitize(e?.message));
      return json({ error: sanitize(e?.message) }, 500);
    }
  },
});

console.log(`[dubias-neo] listening on http://${HOST}:${server.port}`);
