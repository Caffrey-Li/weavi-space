import { prisma } from "@pm-collab/db/prisma";
import type { SessionUser } from "../auth";

/**
 * 11-29 语音转文字（会议纪要、GoldWind 调研录音共用）：
 * 1. 云端：已配置模型里支持 OpenAI 兼容 /audio/transcriptions 的（OpenAI whisper-1，或名字带 whisper / asr / sensevoice / paraformer / transcribe 的模型）；
 * 2. 本机：只有 .env 显式配置了 LOCAL_ASR_BIN（如 openai-whisper 的 `whisper` 命令）才启用，给自己电脑上部署的实例用；
 *    云服务器默认不配置，不假设装了 Whisper。同一时间只跑一个本机转写，避免吃满 CPU / 内存；
 * 3. 都没有：如实提示，录音照常保存，可以粘贴文字或改用飞书妙记链接。
 */
const ASR_MODEL = /whisper|transcri|asr|sensevoice|paraformer|speech/i;
const AUDIO_EXT = /\.(mp3|m4a|wav|aac|ogg|webm|mp4|mpeg|mpga|flac|amr)$/i;
export const AUDIO_MAX = 30 * 1024 * 1024;

export function isAudio(name: string, mime: string) {
  return mime.startsWith("audio/") || AUDIO_EXT.test(name);
}

export const NO_ASR_MESSAGE =
  "还没有能转写录音的服务：请管理员在「企业模型」或个人「模型管理」里添加 OpenAI（whisper-1）或带语音转写模型的 OpenAI 兼容接口；也可以粘贴文字，或改用飞书妙记链接（飞书已经转好文字）";

/** 本机转写是否可用（只看配置，不检查命令是否存在） */
export function localAsrEnabled() {
  return Boolean(process.env.LOCAL_ASR_BIN?.trim());
}

/** 有没有可用的转写方式：页面上提前提示用 */
export async function asrAvailable(session: SessionUser): Promise<{ cloud: boolean; local: boolean }> {
  return { cloud: Boolean(await cloudCandidates(session).then((l) => l.length)), local: localAsrEnabled() };
}

async function cloudCandidates(session: SessionUser) {
  const { availableModels } = await import("../ai/credentials");
  const { providerMeta } = await import("../ai/providers");
  const { options } = await availableModels(session);
  const seen = new Set<string>();
  const out: { credentialId: string; chatModel: string; asr: string }[] = [];
  for (const o of options) {
    if (o.disabled || seen.has(o.credentialId)) continue;
    seen.add(o.credentialId);
    const c = await prisma.aiCredential.findUnique({ where: { id: o.credentialId }, select: { provider: true, models: true } });
    if (!c || providerMeta(c.provider)?.kind === "anthropic") continue;
    const asr = c.models.find((m) => ASR_MODEL.test(m)) || (c.provider === "openai" ? "whisper-1" : "");
    if (asr) out.push({ credentialId: o.credentialId, chatModel: o.model, asr });
  }
  return out;
}

async function cloudTranscribe(session: SessionUser, name: string, mime: string, data: Buffer): Promise<{ text: string } | { error: string } | null> {
  const list = await cloudCandidates(session);
  if (!list.length) return null;
  const { credentialForUse } = await import("../ai/credentials");
  const { providerMeta, checkBaseUrl } = await import("../ai/providers");
  let lastErr = "";
  for (const c of list) {
    const use = await credentialForUse(session, c.credentialId, c.chatModel);
    if ("error" in use) {
      lastErr = use.error || "";
      continue;
    }
    try {
      const base = checkBaseUrl((use.cred.baseUrl || providerMeta(use.cred.provider)?.baseUrl || "").replace(/\/+$/, ""));
      const fd = new FormData();
      fd.set("file", new Blob([new Uint8Array(data)], { type: mime || "audio/mpeg" }), name);
      fd.set("model", c.asr);
      fd.set("response_format", "json");
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 600_000);
      const res = await fetch(`${base}/audio/transcriptions`, { method: "POST", headers: { Authorization: `Bearer ${use.cred.apiKey}` }, body: fd, signal: ctrl.signal, cache: "no-store" }).finally(() => clearTimeout(t));
      const j = (await res.json().catch(() => ({}))) as { text?: string; error?: { message?: string } | string };
      if (!res.ok) {
        lastErr = typeof j.error === "string" ? j.error : j.error?.message || `HTTP ${res.status}`;
        continue;
      }
      const text = String(j.text || "").trim();
      if (text) return { text };
      lastErr = "转写结果为空";
    } catch (e) {
      lastErr = (e as Error).name === "AbortError" ? "转写超时" : (e as Error).message;
    }
  }
  return { error: `云端转写失败（${lastErr.slice(0, 160)}）` };
}

/** 本机转写排队：同一时间一个 */
let localChain: Promise<unknown> = Promise.resolve();

async function localTranscribe(name: string, data: Buffer): Promise<{ text: string } | { error: string }> {
  const run = async (): Promise<{ text: string } | { error: string }> => {
    const { mkdtemp, writeFile, readFile, readdir, rm } = await import("node:fs/promises");
    const { tmpdir } = await import("node:os");
    const path = await import("node:path");
    const { spawn } = await import("node:child_process");
    const dir = await mkdtemp(path.join(tmpdir(), "weavi-asr-"));
    try {
      const ext = (AUDIO_EXT.exec(name)?.[0] || ".m4a").toLowerCase();
      const file = path.join(dir, `audio${ext}`);
      await writeFile(file, data);
      const bin = process.env.LOCAL_ASR_BIN!.trim();
      const model = process.env.LOCAL_ASR_MODEL?.trim() || "small";
      const args = [file, "--model", model, "--language", "zh", "--output_format", "txt", "--output_dir", dir, "--verbose", "False", "--fp16", "False", "--initial_prompt", "以下是普通话的会议录音，使用简体中文和标点。"];
      const timeoutMs = Math.max(60, Number(process.env.LOCAL_ASR_TIMEOUT_SEC) || 3600) * 1000;
      const code = await new Promise<{ code: number | null; err: string }>((resolve) => {
        let err = "";
        const p = spawn(bin, args, { stdio: ["ignore", "ignore", "pipe"], env: { ...process.env, PYTHONWARNINGS: "ignore" } });
        const timer = setTimeout(() => p.kill("SIGKILL"), timeoutMs);
        p.stderr.on("data", (b: Buffer) => {
          err = (err + b.toString("utf8")).slice(-2000);
        });
        p.on("error", (e) => {
          clearTimeout(timer);
          resolve({ code: -1, err: e.message });
        });
        p.on("close", (c) => {
          clearTimeout(timer);
          resolve({ code: c, err });
        });
      });
      if (code.code !== 0) return { error: `本机转写失败（${(code.err.split("\n").filter(Boolean).pop() || `退出码 ${code.code}`).slice(0, 160)}）` };
      const txt = (await readdir(dir)).find((f) => f.endsWith(".txt"));
      const text = txt ? (await readFile(path.join(dir, txt), "utf8")).trim() : "";
      return text ? { text } : { error: "本机转写结果为空" };
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  };
  const p = localChain.then(run, run);
  localChain = p.catch(() => undefined);
  return p;
}

/** 录音转文字：云端优先，没有或失败再用本机（已配置时） */
export async function transcribeAudio(session: SessionUser, name: string, mime: string, data: Buffer): Promise<{ text: string; engine: "cloud" | "local" } | { error: string }> {
  const cloud = await cloudTranscribe(session, name, mime, data);
  if (cloud && "text" in cloud) return { ...cloud, engine: "cloud" };
  if (localAsrEnabled()) {
    const local = await localTranscribe(name, data);
    if ("text" in local) return { ...local, engine: "local" };
    return { error: cloud ? `${cloud.error}；${local.error}` : local.error };
  }
  if (cloud) return { error: `${cloud.error}，可以粘贴文字或改用飞书妙记链接` };
  return { error: NO_ASR_MESSAGE };
}
