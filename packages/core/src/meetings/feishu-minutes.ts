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

/** 11-30 飞书云文档 / 知识库链接（智能纪要、导出的妙记文字常常是一篇文档） */
export function feishuDocLink(url: string) {
  return /^https:\/\/[^/]+\/(docx|wiki)\/[A-Za-z0-9]{8,}/.test(String(url || "").trim());
}

/** 妙记链接或飞书文档链接 */
export function isMeetingLink(url: string) {
  return Boolean(minutesToken(url)) || feishuDocLink(url);
}

/** 同步妙记或飞书文档：返回和 syncMinute 一样的结构（文档的正文当作文字记录） */
export async function syncMeetingLink(url: string): Promise<{ info: MinuteInfo | null; transcript: string | null; warning: string | null }> {
  const token = minutesToken(url);
  if (token) return syncMinute(token);
  if (!feishuDocLink(url)) throw new Error("请粘贴飞书妙记链接（…/minutes/…）或飞书文档链接（…/docx/…、…/wiki/…）");
  const { parseDocUrl, listSourceDocs, readDocx } = await import("../cloud-docs/feishu-docx");
  const { docPlainText } = await import("../shared/doc-html");
  const [first] = await listSourceDocs(parseDocUrl(url.trim()));
  if (!first) throw new Error("链接里没有可读的文档");
  const doc = await readDocx(first.token);
  const text = docPlainText(doc.html).trim();
  return { info: { title: doc.title.slice(0, 200), durationSec: null, createdAt: null }, transcript: text ? text.slice(0, 400_000) : null, warning: text ? null : "文档没有正文" };
}
