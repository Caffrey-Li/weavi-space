/**
 * 11-29 飞书妙记同步（应用身份，凭据沿用「登录管理」里的飞书应用）：
 * - 妙记信息：GET /minutes/v1/minutes/{token}（标题、时长、创建时间）
 * - 文字记录：GET /minutes/v1/minutes/{token}/transcript（txt，带发言人和时间）
 * 应用要开通「查看妙记文件」「导出妙记转写的文字内容」，并且对这篇妙记有阅读权限。
 * 12-01：传了 userId 时先用本人的飞书授权（用户身份）读，读不到再用应用身份；应用也读不到时提示「授权飞书」。
 */
import { feishuUserFetch, feishuUserToken } from "./feishu-user-token";

/** 应用身份读不到、需要本人授权时，错误信息里带这个词，前端据此显示「授权飞书」按钮 */
export const NEED_FEISHU_AUTH = "授权飞书";

/** 链接里的妙记 token：https://xxx.feishu.cn/minutes/obcn… */
export function minutesToken(url: string) {
  const m = /^https:\/\/[^/]+\/minutes\/([A-Za-z0-9]{8,64})/.exec(String(url || "").trim());
  return m ? m[1] : null;
}

export type MinuteInfo = { title: string; durationSec: number | null; createdAt: string | null };

export async function readMinuteInfo(token: string, userToken?: string | null): Promise<MinuteInfo> {
  const { feishuFetch } = await import("../shared/feishu-api");
  type R = { minute?: { title?: string; duration?: string; create_time?: string } };
  const d = userToken ? await feishuUserFetch<R>(userToken, `/minutes/v1/minutes/${token}`) : await feishuFetch<R>(`/minutes/v1/minutes/${token}`);
  const ms = Number(d.minute?.duration || 0);
  const ct = Number(d.minute?.create_time || 0);
  return { title: String(d.minute?.title || "").slice(0, 200), durationSec: ms ? Math.round(ms / 1000) : null, createdAt: ct ? new Date(ct).toISOString() : null };
}

/** 文字记录（纯文本，「发言人 时间」+ 内容） */
export async function readMinuteTranscript(token: string, userToken?: string | null): Promise<string> {
  const { feishuFetchRaw } = await import("../shared/feishu-api");
  const query = { need_speaker: "true", need_timestamp: "true", file_format: "txt" };
  const data = userToken ? await feishuUserFetch<Buffer>(userToken, `/minutes/v1/minutes/${token}/transcript`, query, true) : (await feishuFetchRaw(`/minutes/v1/minutes/${token}/transcript`, query)).data;
  return data.toString("utf8").replace(/^﻿/, "").replace(/\r\n/g, "\n").trim();
}

/** 同步一篇妙记：信息和文字分别读，读到多少给多少；都失败时抛出第一个错误 */
export async function syncMinute(token: string, userId?: string | null): Promise<{ info: MinuteInfo | null; transcript: string | null; warning: string | null }> {
  const ut = userId ? await feishuUserToken(userId).catch(() => null) : null;
  if (ut) {
    const [i, t] = await Promise.allSettled([readMinuteInfo(token, ut), readMinuteTranscript(token, ut)]);
    if (t.status === "fulfilled" && t.value) return { info: i.status === "fulfilled" ? i.value : null, transcript: t.value.slice(0, 400_000), warning: null };
    // 12-01 本人能打开妙记，但授权里少了「导出文字记录」：说清楚要开哪个权限、重新授权
    const tc = t.status === "rejected" ? (t.reason as { code?: number }).code : undefined;
    if (i.status === "fulfilled" && (tc === 99991679 || tc === 99991672)) {
      const app = await syncMinuteAsApp(token).catch(() => null);
      if (app?.transcript) return app;
      throw Object.assign(
        new Error(`你的飞书授权里还没有「导出妙记文字记录」权限：请管理员在飞书应用的用户身份权限里开通 minutes:minutes.transcript:export 并发布版本，然后重新点「${NEED_FEISHU_AUTH}」`),
        { code: tc },
      );
    }
  }
  try {
    return await syncMinuteAsApp(token);
  } catch (e) {
    const code = (e as { code?: number }).code;
    if (code === 2091005 && userId) {
      throw Object.assign(
        new Error(ut ? "应用和你的飞书账号都读不到这篇妙记：请确认你在飞书里能打开它，或者请妙记所有者把它分享给你" : `应用没有这篇妙记的阅读权限。点「${NEED_FEISHU_AUTH}」用你自己的飞书账号读取，你在飞书里能看到的妙记都能同步`),
        { code },
      );
    }
    throw e;
  }
}

async function syncMinuteAsApp(token: string): Promise<{ info: MinuteInfo | null; transcript: string | null; warning: string | null }> {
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
export async function syncMeetingLink(url: string, userId?: string | null): Promise<{ info: MinuteInfo | null; transcript: string | null; warning: string | null }> {
  const token = minutesToken(url);
  if (token) return syncMinute(token, userId);
  if (!feishuDocLink(url)) throw new Error("请粘贴飞书妙记链接（…/minutes/…）或飞书文档链接（…/docx/…、…/wiki/…）");
  const { parseDocUrl, listSourceDocs, readDocx } = await import("../cloud-docs/feishu-docx");
  const { docPlainText } = await import("../shared/doc-html");
  const [first] = await listSourceDocs(parseDocUrl(url.trim()));
  if (!first) throw new Error("链接里没有可读的文档");
  const doc = await readDocx(first.token);
  const text = docPlainText(doc.html).trim();
  return { info: { title: doc.title.slice(0, 200), durationSec: null, createdAt: null }, transcript: text ? text.slice(0, 400_000) : null, warning: text ? null : "文档没有正文" };
}
