/**
 * 11-29 飞书妙记同步（应用身份，凭据沿用「登录管理」里的飞书应用）：
 * - 妙记信息：GET /minutes/v1/minutes/{token}（标题、时长、创建时间）
 * - 文字记录：GET /minutes/v1/minutes/{token}/transcript（txt，带发言人和时间）
 * 应用要开通「查看妙记文件」「导出妙记转写的文字内容」，并且对这篇妙记有阅读权限。
 */

/** 链接里的妙记 token：https://xxx.feishu.cn/minutes/obcn… */
export function minutesToken(url: string) {
  const m = /^https:\/\/[^/]+\/minutes\/([A-Za-z0-9]{8,64})/.exec(String(url || "").trim());
  return m ? m[1] : null;
}

export type MinuteInfo = { title: string; durationSec: number | null; createdAt: string | null };

export async function readMinuteInfo(token: string): Promise<MinuteInfo> {
  const { feishuFetch } = await import("../shared/feishu-api");
  const d = await feishuFetch<{ minute?: { title?: string; duration?: string; create_time?: string } }>(`/minutes/v1/minutes/${token}`);
  const ms = Number(d.minute?.duration || 0);
  const ct = Number(d.minute?.create_time || 0);
  return { title: String(d.minute?.title || "").slice(0, 200), durationSec: ms ? Math.round(ms / 1000) : null, createdAt: ct ? new Date(ct).toISOString() : null };
}

/** 文字记录（纯文本，「发言人 时间」+ 内容） */
export async function readMinuteTranscript(token: string): Promise<string> {
  const { feishuFetchRaw } = await import("../shared/feishu-api");
  const r = await feishuFetchRaw(`/minutes/v1/minutes/${token}/transcript`, { need_speaker: "true", need_timestamp: "true", file_format: "txt" });
  return r.data.toString("utf8").replace(/^﻿/, "").replace(/\r\n/g, "\n").trim();
}

/** 同步一篇妙记：信息和文字分别读，读到多少给多少；都失败时抛出第一个错误 */
export async function syncMinute(token: string): Promise<{ info: MinuteInfo | null; transcript: string | null; warning: string | null }> {
  const [info, text] = await Promise.allSettled([readMinuteInfo(token), readMinuteTranscript(token)]);
  const warn = [info, text].filter((x): x is PromiseRejectedResult => x.status === "rejected").map((x) => (x.reason as Error).message);
  if (info.status === "rejected" && text.status === "rejected") throw info.reason;
  return {
    info: info.status === "fulfilled" ? info.value : null,
    transcript: text.status === "fulfilled" && text.value ? text.value.slice(0, 400_000) : null,
    warning: text.status === "rejected" ? `没读到文字记录：${warn[warn.length - 1]}` : warn[0] || null,
  };
}
