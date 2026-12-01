import { prisma } from "@pm-collab/db/prisma";
import type { SessionUser } from "../auth";
import { result } from "../nova/result";
import { requirementVisible } from "../access";
import { can } from "../permissions";
import { AUDIO_MAX, isAudio, transcribeAudio } from "./asr";
import { isMeetingLink, syncMeetingLink } from "./feishu-minutes";
import { normalizeAnalysis, type MeetingAnalysis } from "./shared";

/**
 * 11-29 需求的会议纪要（新建需求 / 需求详情里用）：录音、纪要文档、飞书妙记、粘贴文字 → 文字 → AI 整理摘要、结论、待办、风险。
 * 可见：能看到所属需求的人；改、删、重新处理：创建人、系统管理员、有「编辑需求」权限的人。
 * 处理在本进程后台排队（一次一份），页面轮询状态；进程重启打断的，超过 40 分钟仍在处理中的显示为失败，可重试。
 */
const STALE_MS = 40 * 60_000;
const TEXT_MAX = 400_000;
const DOC_EXT = /\.(txt|md|markdown|csv|docx)$/i;

type Note = { id: string; requirementId: string | null; projectId: string | null; createdById: string; status: string; updatedAt: Date };

async function loadVisible(session: SessionUser, id: string) {
  const m = await prisma.meetingNote.findUnique({ where: { id } });
  if (!m) return null;
  if (session.globalRole === "admin" || m.createdById === session.id) return m;
  if (m.requirementId && (await requirementVisible(session, m.requirementId))) return m;
  return null;
}

async function canEdit(session: SessionUser, m: Note) {
  if (session.globalRole === "admin" || m.createdById === session.id) return true;
  return Boolean(m.requirementId) && (await can(session, "requirements.edit", m.projectId));
}

async function editableRequirement(session: SessionUser, requirementId: string) {
  const r = await prisma.requirement.findFirst({ where: { id: requirementId, deletedAt: null }, select: { id: true, projectId: true } });
  if (!r || !(await requirementVisible(session, r.id))) return { error: "需求不存在", status: 404 } as const;
  if (!(await can(session, "requirements.edit", r.projectId))) return { error: "没有编辑这条需求的权限", status: 403 } as const;
  return { req: r } as const;
}

function effectiveStatus(m: { status: string; updatedAt: Date }) {
  return ["queued", "transcribing", "analyzing"].includes(m.status) && Date.now() - m.updatedAt.getTime() > STALE_MS ? "failed" : m.status;
}

/** 需求的纪要列表（带全文，条数不多） */
export async function listMeetings(session: SessionUser, requirementId: string) {
  if (!(await requirementVisible(session, requirementId))) return result({ error: "需求不存在" }, { status: 404 });
  const rows = await prisma.meetingNote.findMany({ where: { requirementId }, orderBy: { createdAt: "desc" }, take: 50 });
  const [users, atts, edit] = await Promise.all([
    prisma.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.createdById))] } }, select: { id: true, name: true } }),
    prisma.attachment.findMany({ where: { id: { in: rows.map((r) => r.attachmentId).filter(Boolean) as string[] } }, select: { id: true, name: true, size: true, mime: true } }),
    Promise.all(rows.map((r) => canEdit(session, r))),
  ]);
  return result({
    items: rows.map((r, i) => {
      const status = effectiveStatus(r);
      return {
        id: r.id,
        title: r.title,
        source: r.source,
        url: r.url,
        status,
        error: status === "failed" ? r.error || "处理被中断，请重试" : null,
        durationSec: r.durationSec,
        transcript: r.transcript || "",
        analysis: normalizeAnalysis(r.analysis),
        attachment: atts.find((a) => a.id === r.attachmentId) || null,
        creator: users.find((u) => u.id === r.createdById)?.name || "",
        createdAt: r.createdAt.toISOString(),
        canEdit: edit[i],
      };
    }),
  });
}

type FileIn = { name: string; mime: string; data: Buffer };
type NewInput = { requirementId: string; source: string; title?: string; url?: string; text?: string; transcript?: string; file?: FileIn | null };

export async function createMeeting(session: SessionUser, input: NewInput) {
  const got = await editableRequirement(session, String(input.requirementId || ""));
  if (!got.req) return result({ error: got.error }, { status: got.status ?? 403 });
  const source = input.source;
  if (!["audio", "minutes", "text", "doc"].includes(source)) return result({ error: "请选择来源" }, { status: 400 });
  const pre = String(input.transcript || "").trim().slice(0, TEXT_MAX);
  let title = String(input.title || "").trim().slice(0, 200);
  const base = { createdById: session.id, requirementId: got.req.id, projectId: got.req.projectId, source };
  if (source === "minutes") {
    const url = String(input.url || "").trim();
    if (!isMeetingLink(url)) return result({ error: "请粘贴飞书妙记链接（…/minutes/…）或飞书文档链接（…/docx/…、…/wiki/…）" }, { status: 400 });
    // 新建需求页已经读过文字：直接存，只做 AI 整理
    const m = await prisma.meetingNote.create({ data: { ...base, title: title || (/\/minutes\//.test(url) ? "飞书妙记" : "飞书文档"), url, ...(pre ? { transcript: pre, status: "analyzing", syncedAt: new Date() } : { status: "transcribing" }) } });
    kick(session, m.id, pre ? "analyze" : "sync");
    return result({ id: m.id });
  }
  if (source === "text") {
    const text = (pre || String(input.text || "").trim()).slice(0, TEXT_MAX);
    if (text.replace(/\s/g, "").length < 20) return result({ error: "请粘贴会议文字（至少 20 个字）" }, { status: 400 });
    const m = await prisma.meetingNote.create({ data: { ...base, title: title || firstLine(text), transcript: text, status: "analyzing" } });
    kick(session, m.id, "analyze");
    return result({ id: m.id });
  }
  const f = input.file;
  if (!f || !f.data.length) return result({ error: "请选择文件" }, { status: 400 });
  if (f.data.length > AUDIO_MAX) return result({ error: "文件不能超过 30MB：录音可以先压缩成 m4a / mp3，或者改用飞书妙记链接" }, { status: 400 });
  const audio = isAudio(f.name, f.mime);
  if (source === "audio" && !audio) return result({ error: "录音支持 mp3 / m4a / wav / aac / ogg / webm / flac" }, { status: 400 });
  if (source === "doc" && !DOC_EXT.test(f.name)) return result({ error: "纪要文档支持 docx / txt / md / csv" }, { status: 400 });
  title = title || f.name.replace(/\.[^.]+$/, "").slice(0, 200) || (audio ? "会议录音" : "会议纪要");
  const att = await prisma.attachment.create({ data: { ownerType: "meeting", name: f.name.slice(0, 200), mime: f.mime || "application/octet-stream", size: f.data.length, data: f.data, uploaderId: session.id } });
  const m = await prisma.meetingNote.create({ data: { ...base, title, attachmentId: att.id, ...(pre ? { transcript: pre, status: "analyzing" } : { status: "transcribing" }) } });
  await prisma.attachment.update({ where: { id: att.id }, data: { ownerId: m.id } });
  kick(session, m.id, pre ? "analyze" : "transcribe");
  return result({ id: m.id });
}

function firstLine(t: string) {
  return (t.split("\n").find((l) => l.trim()) || "会议纪要").trim().slice(0, 60);
}

/** 重新处理：sync 重新同步妙记 / transcribe 重新转写（录音、文档）/ analyze 重新整理 */
export async function rerunMeeting(session: SessionUser, id: string, step: string) {
  const m = await loadVisible(session, id);
  if (!m) return result({ error: "纪要不存在" }, { status: 404 });
  if (!(await canEdit(session, m))) return result({ error: "没有权限" }, { status: 403 });
  if (["queued", "transcribing", "analyzing"].includes(effectiveStatus(m))) return result({ error: "正在处理中，请稍候" }, { status: 409 });
  const mode = step === "sync" && m.source === "minutes" ? "sync" : step === "transcribe" && m.attachmentId ? "transcribe" : "analyze";
  if (mode === "analyze" && !m.transcript) return result({ error: "还没有文字，先转写或同步" }, { status: 400 });
  await prisma.meetingNote.update({ where: { id }, data: { status: mode === "analyze" ? "analyzing" : "transcribing", error: null } });
  kick(session, id, mode);
  return result({ ok: true });
}

export async function updateMeeting(session: SessionUser, id: string, body: Record<string, unknown>) {
  const m = await loadVisible(session, id);
  if (!m) return result({ error: "纪要不存在" }, { status: 404 });
  if (!(await canEdit(session, m))) return result({ error: "没有权限" }, { status: 403 });
  const data: Record<string, unknown> = {};
  if ("title" in body) data.title = String(body.title || "").trim().slice(0, 200) || m.title;
  let reanalyze = false;
  if ("transcript" in body) {
    const t = String(body.transcript || "").trim().slice(0, TEXT_MAX);
    if (t !== (m.transcript || "")) {
      data.transcript = t || null;
      reanalyze = Boolean(t);
      if (reanalyze) Object.assign(data, { status: "analyzing", error: null });
    }
  }
  await prisma.meetingNote.update({ where: { id }, data });
  if (reanalyze) kick(session, id, "analyze");
  return result({ ok: true, reanalyze });
}

export async function deleteMeeting(session: SessionUser, id: string) {
  const m = await loadVisible(session, id);
  if (!m) return result({ error: "纪要不存在" }, { status: 404 });
  if (!(await canEdit(session, m))) return result({ error: "没有权限" }, { status: 403 });
  await prisma.$transaction([prisma.meetingNote.delete({ where: { id } }), ...(m.attachmentId ? [prisma.attachment.deleteMany({ where: { id: m.attachmentId, ownerType: "meeting" } })] : [])]);
  return result({ ok: true });
}

// ———————————————————— 新建需求页：先解析，不保存 ————————————————————

async function docText(name: string, data: Buffer): Promise<{ text: string } | { error: string }> {
  const lower = name.toLowerCase();
  if (/\.(txt|md|markdown|csv)$/.test(lower)) return { text: data.toString("utf8").replace(/^﻿/, "").trim() };
  if (lower.endsWith(".docx")) {
    const { unzipEntry, docxText } = await import("../delivery/extract");
    try {
      const xml = unzipEntry(data, "word/document.xml");
      return xml ? { text: docxText(xml.toString("utf8")) } : { error: `「${name}」不是有效的 Word 文件` };
    } catch {
      return { error: `「${name}」读不出来，请另存为 .docx 后重试` };
    }
  }
  return { error: `「${name}」暂不支持自动解析：纪要文档支持 docx / txt / md / csv` };
}

/**
 * 新建需求页：录音 / 纪要文档 / 飞书妙记加进来后立即取文字（不保存），AI 整理成原始需求（现状 / 问题 / 期望）和需求名称。
 * 文字随创建一起提交，创建后不再重复转写。
 */
export async function parseDraft(session: SessionUser, input: { file?: FileIn | null; url?: string }) {
  let text = "";
  let sourceTitle = "";
  if (input.url) {
    if (!isMeetingLink(input.url)) return result({ error: "请粘贴飞书妙记链接（…/minutes/…）或飞书文档链接（…/docx/…、…/wiki/…）" }, { status: 400 });
    try {
      const r = await syncMeetingLink(input.url, session.id);
      if (!r.transcript) return result({ error: r.warning || "妙记没有文字记录" }, { status: 422 });
      text = r.transcript;
      sourceTitle = r.info?.title || "";
    } catch (e) {
      return result({ error: (e as Error).message }, { status: 422 });
    }
  } else {
    const f = input.file;
    if (!f || !f.data.length) return result({ error: "请选择文件" }, { status: 400 });
    if (f.data.length > AUDIO_MAX) return result({ error: "文件不能超过 30MB" }, { status: 400 });
    const got = isAudio(f.name, f.mime) ? await transcribeAudio(session, f.name, f.mime, f.data) : await docText(f.name, f.data);
    if ("error" in got) return result({ error: got.error }, { status: 422 });
    text = got.text;
    sourceTitle = f.name.replace(/\.[^.]+$/, "");
  }
  text = text.slice(0, TEXT_MAX);
  if (text.replace(/\s/g, "").length < 10) return result({ error: "里面没有可用的文字" }, { status: 422 });
  const t = await tidy(session, text);
  return result({ text, sourceTitle: sourceTitle.slice(0, 200), title: "title" in t ? t.title : "", original: "original" in t ? t.original : "", warning: "error" in t ? t.error : undefined });
}

const TIDY_PROMPT = `你是需求分析助手。把会议 / 访谈 / 录音转写的文字整理成一条需求的「原始需求」，输出 JSON，不要输出别的内容：
{"title":"需求名称，20 字以内","original":"按【现状】【问题】【期望】三段写，每段 1~4 句，只写文字里提到的内容，转写里明显的同音错字按上下文纠正"}`;

async function tidy(session: SessionUser, text: string): Promise<{ title: string; original: string } | { error: string }> {
  const out = await chat(session, "meeting_tidy", TIDY_PROMPT, text.slice(0, 40_000), 8000);
  if ("error" in out) return out;
  try {
    const t = out.text.replace(/^```(?:json)?\s*|\s*```$/g, "");
    const j = JSON.parse(t.slice(t.indexOf("{"), t.lastIndexOf("}") + 1)) as { title?: string; original?: string };
    return { title: String(j.title || "").slice(0, 200), original: String(j.original || "").slice(0, 20_000) };
  } catch {
    return { error: "AI 返回格式不对" };
  }
}

// ———————————————————— 后台处理 ————————————————————

let chain: Promise<unknown> = Promise.resolve();

function kick(session: SessionUser, id: string, mode: "sync" | "transcribe" | "analyze") {
  const run = () =>
    runStep(session, id, mode).catch(async (e) => {
      await prisma.meetingNote.update({ where: { id }, data: { status: "failed", error: String((e as Error).message || e).slice(0, 500) } }).catch(() => undefined);
    });
  chain = chain.then(run, run);
}

async function setStatus(id: string, data: Record<string, unknown>) {
  await prisma.meetingNote.update({ where: { id }, data });
}

async function runStep(session: SessionUser, id: string, mode: "sync" | "transcribe" | "analyze") {
  const m = await prisma.meetingNote.findUnique({ where: { id } });
  if (!m) return;
  if (mode === "sync") {
    if (!isMeetingLink(m.url || "")) return setStatus(id, { status: "failed", error: "链接不对" });
    let r;
    try {
      r = await syncMeetingLink(m.url || "", session.id);
    } catch (e) {
      return setStatus(id, { status: "failed", error: `${(e as Error).message}。也可以在妙记里复制文字记录，在这里「粘贴文字」后让 AI 整理` });
    }
    const title = (m.title === "飞书妙记" || m.title === "飞书文档") && r.info?.title ? r.info.title : m.title;
    await setStatus(id, { title, durationSec: r.info?.durationSec ?? m.durationSec, syncedAt: new Date(), ...(r.transcript ? { transcript: r.transcript } : {}) });
    if (!r.transcript) return setStatus(id, { status: "failed", error: `${r.warning || "妙记没有文字记录"}。也可以在妙记里复制文字记录，在这里「粘贴文字」后让 AI 整理` });
  }
  if (mode === "transcribe") {
    const att = m.attachmentId ? await prisma.attachment.findUnique({ where: { id: m.attachmentId }, select: { name: true, mime: true, data: true } }) : null;
    if (!att) return setStatus(id, { status: "failed", error: "文件不存在" });
    const data = Buffer.from(att.data);
    const t = isAudio(att.name, att.mime) ? await transcribeAudio(session, att.name, att.mime, data) : await docText(att.name, data);
    if ("error" in t) return setStatus(id, { status: "failed", error: t.error });
    await setStatus(id, { transcript: t.text.slice(0, TEXT_MAX) });
  }
  await setStatus(id, { status: "analyzing", error: null });
  const fresh = await prisma.meetingNote.findUnique({ where: { id }, select: { transcript: true, title: true } });
  if (!fresh?.transcript) return setStatus(id, { status: "failed", error: "没有可整理的文字" });
  const a = await analyze(session, fresh.title, fresh.transcript);
  if ("error" in a) return setStatus(id, { status: "failed", error: a.error });
  await setStatus(id, { analysis: a.analysis as object, status: "ready", error: null });
}

async function chat(session: SessionUser, feature: string, system: string, user: string, maxTokens: number): Promise<{ text: string } | { error: string }> {
  const { availableModels, credentialForUse } = await import("../ai/credentials");
  const { chatOnce } = await import("../ai/providers");
  const { recordUsage } = await import("../ai/quota");
  const { options } = await availableModels(session);
  const opt = options.find((o) => !o.disabled && !/whisper|transcri|asr|tts|embedding|speech/i.test(o.model));
  if (!opt) return { error: "还没有可用的 AI 模型：请在「企业模型」或个人「模型管理」里添加模型" };
  const use = await credentialForUse(session, opt.credentialId, opt.model);
  if ("error" in use) return { error: use.error || "模型不可用" };
  try {
    const out = await chatOnce(use.cred, opt.model, system, [{ role: "user", content: user }], maxTokens);
    await recordUsage({ userId: session.id, enterpriseId: use.enterpriseId, credentialId: use.credentialId, billedTo: use.billedTo, provider: use.cred.provider, model: opt.model, feature, inputTokens: out.inputTokens, outputTokens: out.outputTokens });
    return { text: out.text };
  } catch (e) {
    return { error: `模型调用失败：${(e as Error).message}` };
  }
}

const ANALYZE_PROMPT = `你是会议纪要分析助手。根据会议 / 访谈的文字记录（可能是语音转写，有错别字和口语，请按上下文理解），输出 JSON，不要输出别的内容：
{"title":"10~20 字的会议主题","summary":"200 字以内的中文摘要，突出结论和分歧","decisions":["已经达成的结论"],"todos":[{"text":"待办事项","owner":"负责人姓名，没有就空","due":"截止时间（原话或 MM-DD），没有就空"}],"risks":["风险或待确认的问题"],"requirements":[{"title":"提到的需求点，20 字以内","description":"现状、问题、期望，100 字以内","priority":"p0|p1|p2|p3"}],"chapters":[{"title":"议题","start":"时间点 mm:ss，没有就空"}]}
只写记录里确实出现的内容，没有就给空数组；转写里明显的同音错字按上下文纠正。`;

async function analyze(session: SessionUser, title: string, transcript: string): Promise<{ analysis: MeetingAnalysis } | { error: string }> {
  const out = await chat(session, "meeting", ANALYZE_PROMPT, `会议标题：${title}\n\n文字记录：\n${transcript.slice(0, 60_000)}`, 8000);
  if ("error" in out) return { error: `${out.error}，配置好后点「重新整理」` };
  try {
    const t = out.text.replace(/^```(?:json)?\s*|\s*```$/g, "");
    const a = normalizeAnalysis(JSON.parse(t.slice(t.indexOf("{"), t.lastIndexOf("}") + 1)));
    return a ? { analysis: a } : { error: "AI 返回格式不对，可以点「重新整理」" };
  } catch {
    return { error: "AI 返回格式不对，可以点「重新整理」" };
  }
}
