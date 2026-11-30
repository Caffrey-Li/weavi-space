import { prisma } from "@pm-collab/db/prisma";
import type { Prisma } from "@prisma/client";
import type { SessionUser } from "../auth";
import { can } from "../permissions";
import { requirementVisible } from "../access";
import { canViewSpace } from "../docs/docs-query";
import { REQ_SECTION_KEYS, REQ_SECTION_LABEL, SECTION_ARTIFACT_KIND, type ReqSection, type ReqSectionKey, type ReqSectionPreview, type ReqSectionVersion } from "../shared/req-sections-shared";
import { figmaEmbedUrl } from "../shared/artifacts-shared";
import { parseCasesBody } from "../shared/testcases";

/**
 * 11-29 需求的四类资料：需求文档 / 原型文件 / 测试用例 / 设计文件，每类都有自己的编辑页，记录版本号和修订日期。
 * - 需求文档：需求的主文档（requirements.docPageId），版本 = 文档发布的版本；
 * - 测试用例：需求交付生成的用例页，或主文档下的用例页、挂在资料里的用例页；版本 = 用例页的版本；要先有需求文档才能生成；
 * - 原型文件 / 设计文件：需求资料里的原型 / UI 设计稿（线上地址或上传文件），每传一次是一个新版本。
 * 看 = 能看需求；改 = 需求的「编辑」权限。
 */

const docHref = (projectId: string, id: string) => `/docs/${projectId}/pages/${id}`;

async function loadReq(session: SessionUser, id: string) {
  if (!(await requirementVisible(session, id))) return null;
  const r = await prisma.requirement.findFirst({ where: { id, deletedAt: null }, select: { id: true, number: true, title: true, projectId: true, docPageId: true, archivedAt: true } });
  return r;
}

async function docFilter(session: SessionUser, projectId: string): Promise<Prisma.DocPageWhereInput> {
  void session;
  void projectId;
  return {};
}

type PageRow = { id: string; projectId: string; title: string; version: number; publishedAt: Date | null; updatedAt: Date };

/** 主需求文档 + 测试用例页（看不到的空间 / 密级按没有处理） */
async function docPages(session: SessionUser, r: { id: string; docPageId: string | null }) {
  let doc: PageRow | null = null;
  let cases: PageRow | null = null;
  let prd: { status: string; version: number | null } | null = null;
  const sel = { id: true, projectId: true, title: true, version: true, publishedAt: true, updatedAt: true } as const;
  if (r.docPageId) {
    const p = await prisma.docPage.findFirst({ where: { id: r.docPageId, deletedAt: null }, select: { ...sel, projectId: true } });
    if (p && (await canViewSpace(session, p.projectId)) && (await prisma.docPage.count({ where: { id: p.id, ...(await docFilter(session, p.projectId)) } }))) doc = p;
  }
  if (doc) {
    const d = await prisma.delivery.findFirst({ where: { sourcePageId: doc.id }, select: { casesPageId: true, prdStatus: true, prdConfirmedVersion: true, prdPageId: true } });
    if (d?.prdPageId) prd = { status: d.prdStatus, version: d.prdConfirmedVersion };
    const vis = await docFilter(session, doc.projectId);
    if (d?.casesPageId) cases = await prisma.docPage.findFirst({ where: { id: d.casesPageId, deletedAt: null, ...vis }, select: sel });
    if (!cases) cases = await prisma.docPage.findFirst({ where: { parentId: doc.id, kind: "testcases", deletedAt: null, ...vis }, orderBy: { updatedAt: "desc" }, select: sel });
  }
  if (!cases) {
    const a = await prisma.requirementArtifact.findFirst({ where: { requirementId: r.id, kind: "testcases", source: "doc", docPageId: { not: null } }, orderBy: { updatedAt: "desc" }, select: { docPageId: true } });
    const p = a?.docPageId ? await prisma.docPage.findFirst({ where: { id: a.docPageId, deletedAt: null }, select: sel }) : null;
    if (p && (await canViewSpace(session, p.projectId)) && (await prisma.docPage.count({ where: { id: p.id, ...(await docFilter(session, p.projectId)) } }))) cases = p;
  }
  return { doc, cases, prd };
}

async function pageVersions(p: PageRow, take: number): Promise<{ list: ReqSectionVersion[]; count: number }> {
  const [rows, count] = await Promise.all([
    prisma.docPageVersion.findMany({ where: { pageId: p.id }, orderBy: { version: "desc" }, take, select: { id: true, version: true, title: true, createdAt: true, author: { select: { name: true } } } }),
    prisma.docPageVersion.count({ where: { pageId: p.id } }),
  ]);
  const list: ReqSectionVersion[] = rows.map((v, i) => ({
    id: v.id,
    version: v.version,
    at: v.createdAt.toISOString(),
    by: v.author?.name || "—",
    title: v.title,
    note: null,
    href: i === 0 && v.version === p.version ? docHref(p.projectId, p.id) : `${docHref(p.projectId, p.id)}/history?v=${v.version}`,
    external: false,
    removable: false,
  }));
  // 从未发布过（只有草稿）：当前版本按页面本身算
  if (!list.length) list.push({ id: p.id, version: p.version, at: (p.publishedAt || p.updatedAt).toISOString(), by: "—", title: p.title, note: p.version ? null : "草稿", href: docHref(p.projectId, p.id), external: false, removable: false });
  return { list, count: Math.max(count, 1) };
}

async function artifactVersions(reqId: string, kind: string, take: number): Promise<{ list: ReqSectionVersion[]; count: number }> {
  const where = { requirementId: reqId, kind, source: { in: ["link", "file"] } };
  const [rows, count] = await Promise.all([
    prisma.requirementArtifact.findMany({ where, orderBy: [{ version: "desc" }, { updatedAt: "desc" }], take }),
    prisma.requirementArtifact.count({ where }),
  ]);
  const users = await prisma.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.createdById))] } }, select: { id: true, name: true } });
  const atts = await prisma.attachment.findMany({ where: { id: { in: rows.map((r) => r.attachmentId).filter((x): x is string => !!x) } }, select: { id: true, mime: true } });
  const list: ReqSectionVersion[] = [];
  for (const r of rows) {
    let href = "";
    let external = true;
    if (r.source === "link" && r.url) href = r.url;
    else if (r.attachmentId) {
      const mime = atts.find((a) => a.id === r.attachmentId)?.mime || "";
      // 图片在系统里预览；HTML（沙箱）和其他文件新标签页打开
      if (mime.startsWith("image/")) {
        href = `/requirements/${reqId}/artifacts/${r.id}`;
        external = false;
      } else href = `/api/artifact-raw/${r.id}`;
    }
    if (!href) continue;
    list.push({ id: r.id, version: r.version, at: r.updatedAt.toISOString(), by: users.find((u) => u.id === r.createdById)?.name || "—", title: r.title, note: r.note, href, external, removable: !/^(原型|UI 设计稿) · 需求交付/.test(r.title) });
  }
  return { list, count };
}

function section(key: ReqSectionKey, reqId: string, v: { list: ReqSectionVersion[]; count: number } | null, extra: Partial<ReqSection> = {}): ReqSection {
  return { key, label: REQ_SECTION_LABEL[key], current: v?.list[0] ?? null, count: v?.count ?? 0, openHref: null, pageHref: `/requirements/${reqId}/files/${key}`, blocked: null, badge: null, ...extra };
}

/** 需求详情页：四类资料的当前版本（看不到需求返回 null） */
export async function requirementSections(session: SessionUser, id: string) {
  const r = await loadReq(session, id);
  if (!r) return null;
  const all = await buildSections(session, r, 1);
  return { sections: all.map((s) => s.section), canEdit: !session.isDemo && !r.archivedAt && (await can(session, "requirements.edit", r.projectId)) };
}

async function buildSections(session: SessionUser, r: { id: string; docPageId: string | null }, take: number) {
  const { doc, cases, prd } = await docPages(session, r);
  const [docV, casesV, protoV, designV] = await Promise.all([
    doc ? pageVersions(doc, take) : null,
    cases ? pageVersions(cases, take) : null,
    artifactVersions(r.id, SECTION_ARTIFACT_KIND.prototype, take),
    artifactVersions(r.id, SECTION_ARTIFACT_KIND.design, take),
  ]);
  const prdBadge = prd ? (prd.status === "confirmed" ? `PRD 已确认${prd.version ? ` v${prd.version}` : ""}` : prd.status === "draft" ? "PRD 草稿" : null) : null;
  const out: { section: ReqSection; versions: ReqSectionVersion[] }[] = [
    { section: section("doc", r.id, docV, { openHref: doc ? docHref(doc.projectId, doc.id) : null, badge: prdBadge }), versions: docV?.list ?? [] },
    { section: section("prototype", r.id, protoV), versions: protoV.list },
    { section: section("cases", r.id, casesV, { openHref: cases ? docHref(cases.projectId, cases.id) : null, blocked: doc || cases ? null : "先有需求文档，才能生成测试用例" }), versions: casesV?.list ?? [] },
    { section: section("design", r.id, designV), versions: designV.list },
  ];
  return REQ_SECTION_KEYS.map((k) => out.find((x) => x.section.key === k)!);
}

/** 某一类资料的编辑页：当前版本 + 版本记录（最近 50 版） */
export async function requirementSection(session: SessionUser, id: string, key: ReqSectionKey) {
  const r = await loadReq(session, id);
  if (!r) return null;
  const all = await buildSections(session, r, 50);
  const one = all.find((x) => x.section.key === key)!;
  const { doc, cases } = await docPages(session, r);
  return {
    preview: await sectionPreview(key, r.id, key === "doc" ? doc : key === "cases" ? cases : null, one.versions[0] ?? null),
    requirement: { id: r.id, number: r.number, title: r.title, projectId: r.projectId },
    section: one.section,
    versions: one.versions,
    doc: doc ? { id: doc.id, projectId: doc.projectId, title: doc.title } : null,
    canEdit: !session.isDemo && !r.archivedAt && (await can(session, "requirements.edit", r.projectId)),
    canEditDocs: doc ? await can(session, "docs.edit", doc.projectId) : r.projectId ? await can(session, "docs.edit", r.projectId) : false,
  };
}

/** 新传一版原型 / 设计文件时的版本号：同一需求同一类资料的最大版本 + 1 */
export async function nextArtifactVersion(requirementId: string, kind: string, exceptId?: string) {
  const m = await prisma.requirementArtifact.aggregate({ where: { requirementId, kind, ...(exceptId ? { id: { not: exceptId } } : {}) }, _max: { version: true } });
  return (m._max.version ?? 0) + 1;
}

/** 当前版本的预览：文档正文 / 用例清单 / 原型和设计稿（Figma 内嵌、沙箱 HTML、图片） */
async function sectionPreview(key: ReqSectionKey, reqId: string, page: PageRow | null, cur: ReqSectionVersion | null): Promise<ReqSectionPreview> {
  if (key === "doc" || key === "cases") {
    if (!page) return null;
    const p = await prisma.docPage.findUnique({ where: { id: page.id }, select: { body: true } });
    if (!p) return null;
    if (key === "doc") return { kind: "html", html: p.body || "" };
    const list = parseCasesBody(p.body || "");
    return { kind: "cases", total: list.length, items: list.slice(0, 30).map((c) => ({ code: c.code, title: c.title, priority: c.priority })) };
  }
  if (!cur) return null;
  const a = await prisma.requirementArtifact.findFirst({ where: { id: cur.id, requirementId: reqId }, select: { source: true, url: true, attachmentId: true } });
  if (!a) return null;
  if (a.source === "link" && a.url) {
    const embed = figmaEmbedUrl(a.url);
    return embed ? { kind: "frame", src: embed } : { kind: "link", url: a.url };
  }
  if (a.attachmentId) {
    const att = await prisma.attachment.findUnique({ where: { id: a.attachmentId }, select: { mime: true } });
    if (att?.mime === "text/html") return { kind: "frame", src: `/api/artifact-raw/${cur.id}` };
    if (att?.mime.startsWith("image/")) return { kind: "image", src: `/api/artifact-raw/${cur.id}` };
  }
  return { kind: "link", url: cur.href };
}
