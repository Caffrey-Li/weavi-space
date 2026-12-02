import type { SessionUser } from "../auth";
import { prisma } from "@pm-collab/db/prisma";
import { result } from "../nova/result";
import { chatLong } from "../ai/providers";
import { credentialForUse } from "../ai/credentials";
import { recordUsage } from "../ai/quota";
import { canEditDocs, canViewSpace } from "../docs/docs-query";
import { escapeHtml, sanitizeDocHtml } from "../shared/doc-html";
import { logDoc } from "../shared/docs-api";
import { liveAppend, liveEnd, liveGet, liveStart } from "../delivery/progress";
import { mdToHtml, stripFence, unresolved } from "../delivery/blocks";
import { skillPrompt } from "./service";
import { WIKI_TARGET, wikiStyleFor } from "./wiki-style";

/**
 * 11-26 用个人能力（skill）生成文档：和需求交付生成 PRD 一样，先在文档空间建好页面，正文边生成边实时显示在文档里，
 * 写完发布成第 1 版；对话里不再贴整篇正文，只给文档链接和待确认问题。
 * 入口：AI 对话「动手模式」的 run_skill、个人能力页「存到文档空间」。MCP 外部调用仍是同步返回全文（skills/service.ts runSkill）。
 * 生成中的正文只放在本进程内存里（同需求交付），服务重启会中断，页面留在未发布状态，可以删掉重来。
 */

/** 文档类能力的额外输出要求：待确认问题编号、正文标记（和 PRD 生成一致），文档里会显示成黄色「待确认」标签 */
const PENDING_FORMAT =
  "\n\n输出要求（系统追加，必须遵守）：直接输出文档正文（Markdown），不要写文档标题（系统会加），不要前言、结束语和思考过程。" +
  "如果有需要用户确认的问题，最后一节标题写「待确认问题」，每个问题一行列表，按 Q1、Q2… 编号，写成「Q1：问题（关联：章节号 章节名）」；" +
  "正文里和这个问题有关、暂时按推测写的地方紧跟着写标记【待确认 Q1】（编号对应问题）。除了这种标记，正文其他地方不要出现「待确认」。";

type Gen = { userId: string; spaceId: string; title: string; isHtml: boolean; startedAt: number; status: "running" | "done" | "failed"; error?: string; done: Promise<DocGenResult> };
export type DocGenResult = { ok: boolean; pageId: string; spaceId: string; title: string; href: string; chars: number; truncated: boolean; questions: string[]; marks: number; error?: string };
// 放在 globalThis 上：文档页（服务端组件）和接口路由在 Next 里是不同的打包层，模块级变量各有一份
const g0 = globalThis as unknown as { __skillDocGens?: Map<string, Gen> };
const gens = (g0.__skillDocGens ??= new Map<string, Gen>());
const KEEP_MS = 10 * 60 * 1000;

const pageHref = (spaceId: string, pageId: string) => `/docs/${spaceId}/pages/${pageId}`;

/** 页面正在生成（文档阅读页据此显示实时正文） */
export function docGenActive(pageId: string) {
  const g = gens.get(pageId);
  return !!g && g.status === "running";
}

/**
 * 开始生成：{ skillId, input, credentialId, model, spaceId, parentId?, title? }。
 * 返回 { pageId, spaceId, title, href, done }，done 是生成结束的 Promise（动手模式要等它拿到待确认问题）。
 */
export async function startSkillDoc(session: SessionUser, body: Record<string, unknown>) {
  const sk = await skillPrompt(session, String(body.skillId || ""));
  if (!sk) return { error: "能力不存在", status: 404 } as const;
  const input = String(body.input || "").trim().slice(0, 20_000);
  if (!input) return { error: "请输入内容", status: 400 } as const;
  const spaceId = String(body.spaceId || "");
  if (!spaceId || !(await canViewSpace(session, spaceId))) return { error: "文档空间不存在", status: 404 } as const;
  if (!(await canEditDocs(session, spaceId))) return { error: "没有在这个空间写文档的权限", status: 403 } as const;
  const model = String(body.model || "");
  const use = await credentialForUse(session, String(body.credentialId || ""), model);
  if ("error" in use) return { error: use.error || "模型不可用", status: 402 } as const;
  let parentId: string | null = null;
  if (body.parentId) {
    const parent = await prisma.docPage.findFirst({ where: { id: String(body.parentId), projectId: spaceId, deletedAt: null }, select: { id: true } });
    parentId = parent?.id ?? null;
  }
  const firstLine = input
    .split(/\r?\n/)
    .map((l) => l.replace(/^#+\s*/, "").trim())
    .find((l) => l.length >= 2 && l.length <= 50 && !/^(https?:\/\/|\{)/.test(l));
  const title = (String(body.title || "").trim() || firstLine || `${sk.name} · ${new Date().toLocaleDateString("zh-CN")}`).slice(0, 200);
  const max = await prisma.docPage.aggregate({ where: { projectId: spaceId, parentId }, _max: { sortOrder: true } });
  const page = await prisma.docPage.create({
    data: { projectId: spaceId, parentId, title, body: "", statusTag: "draft", sortOrder: (max._max.sortOrder ?? -1) + 1, creatorId: session.id, updatedById: session.id },
  });
  await logDoc(session.id, page.id, "created", `用「${sk.name}」生成：${title}`);

  const isWikiSkill = body.skillId === "builtin:wiki-format";
  const system = sk.prompt + (sk.html ? "" : (isWikiSkill ? `\n\n${WIKI_TARGET}` : await wikiStyleFor(session.id)) + PENDING_FORMAT);
  liveStart(page.id, "doc", title);
  const done = run(session, page.id, spaceId, title, sk.html, use, model, system, input);
  gens.set(page.id, { userId: session.id, spaceId, title, isHtml: sk.html, startedAt: Date.now(), status: "running", done });
  return { pageId: page.id, spaceId, title, href: pageHref(spaceId, page.id), done } as const;
}

async function run(
  session: SessionUser,
  pageId: string,
  spaceId: string,
  title: string,
  isHtml: boolean,
  use: Exclude<Awaited<ReturnType<typeof credentialForUse>>, { error: string }>,
  model: string,
  system: string,
  input: string,
): Promise<DocGenResult> {
  const base = { pageId, spaceId, title, href: pageHref(spaceId, pageId) };
  try {
    const out = await chatLong(use.cred, model, system, [{ role: "user", content: input }], {
      fallbackTokens: 8000,
      onDelta: (t) => liveAppend(pageId, "doc", t),
      onRetry: () => liveStart(pageId, "doc", title),
    });
    await recordUsage({ userId: session.id, enterpriseId: use.enterpriseId, credentialId: use.credentialId, billedTo: use.billedTo, provider: use.cred.provider, model, feature: "skill", inputTokens: out.inputTokens, outputTokens: out.outputTokens });
    // 原型图存成代码块（文档里不执行 HTML）；其他按 Markdown 转成文档（待确认标记转成黄色标签）
    const html = isHtml ? sanitizeDocHtml(`<pre><code>${escapeHtml(out.text)}</code></pre>`) : mdToHtml(stripFence(out.text));
    const tail = out.truncated ? '<div class="doc-panel" data-tone="warning"><p>内容较长，续写 3 次后仍未写完，末尾可能不完整；可以精简输入或分模块生成。</p></div>' : "";
    const body = html + tail;
    const now = new Date();
    await prisma.$transaction([
      prisma.docPage.update({ where: { id: pageId }, data: { body, version: 1, publishedAt: now, updatedById: session.id } }),
      prisma.docPageVersion.create({ data: { pageId, version: 1, title, body, authorId: session.id } }),
    ]);
    await logDoc(session.id, pageId, "published", `生成完成：${title}（第 1 版）`, { version: 1 });
    const left = isHtml ? { questions: [], marks: [] as string[] } : unresolved(html);
    const res: DocGenResult = { ok: true, ...base, chars: out.text.length, truncated: out.truncated, questions: left.questions, marks: left.marks.length };
    await prisma.notification
      .create({ data: { userId: session.id, kind: "system", title: `文档已生成：${title}`, body: left.questions.length ? `有 ${left.questions.length} 个待确认问题，已在文档里标出` : undefined, href: base.href, entityType: "doc" } })
      .catch(() => {});
    finish(pageId, "done");
    return res;
  } catch (e) {
    const msg = (e as Error).message || "生成失败";
    console.error("[个人能力] 生成文档失败", e);
    // 失败也发布一版，页面里写明原因，不留空白的未发布页
    const body = `<div class="doc-panel" data-tone="danger"><p>生成失败：${escapeHtml(msg.slice(0, 300))}。可以删除这一页后换个模型重试。</p></div>`;
    await prisma.$transaction([
      prisma.docPage.update({ where: { id: pageId }, data: { body, version: 1, publishedAt: new Date(), updatedById: session.id } }),
      prisma.docPageVersion.create({ data: { pageId, version: 1, title, body, authorId: session.id } }),
    ]).catch(() => {});
    finish(pageId, "failed", msg);
    return { ok: false, ...base, chars: 0, truncated: false, questions: [], marks: 0, error: msg };
  } finally {
    liveEnd(pageId, "doc");
  }
}

function finish(pageId: string, status: "done" | "failed", error?: string) {
  const g = gens.get(pageId);
  if (g) Object.assign(g, { status, error });
  setTimeout(() => gens.delete(pageId), KEEP_MS).unref?.();
}

/** 文档阅读页轮询：生成中的正文（按 Wiki 渲染，待确认标记显示成标签），不给思考过程 */
export async function skillDocLive(session: SessionUser, pageId: string) {
  const page = await prisma.docPage.findFirst({ where: { id: pageId, deletedAt: null }, select: { projectId: true, title: true } });
  if (!page || !(await canViewSpace(session, page.projectId))) return result({ error: "页面不存在" }, { status: 404 });
  const g = gens.get(pageId);
  if (!g) return result({ active: false });
  if (g.status !== "running") return result({ active: false, status: g.status, error: g.error || null });
  const l = liveGet(pageId, "doc");
  const text = l?.text || "";
  return result({
    active: true,
    title: g.title,
    chars: text.length,
    startedAt: new Date(g.startedAt).toISOString(),
    html: !text ? "" : g.isHtml ? `<pre><code>${escapeHtml(text.slice(-40_000))}</code></pre>` : mdToHtml(stripFence(text.replace(/```[a-z]*\s*$/i, ""))),
  });
}
