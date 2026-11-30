import { createHash, randomBytes } from "crypto";
import { prisma } from "@pm-collab/db/prisma";
import type { SessionUser } from "../auth";
import { result } from "../nova/result";
import { canEditDocs, canViewSpace } from "../shared/docs";
import { canSeeSecret } from "../docs/secret";

/**
 * 11-29 文档只读分享链接（不需要登录）：能编辑这篇文档的人创建 / 作废；链接里是随机令牌，库里只存哈希。
 * 分享页只给已发布的正文（不含草稿）和下一级的文档页（如 PRD），不带评论、动态、人名以外的内部信息；
 * 保密 / 绝密文档不能分享，分享后被改成保密也立即打不开。正文里的配图经 /api/share/doc/<令牌>/file/<附件 id> 读取，
 * 只给出现在这些页面正文里的图片。
 */
const hash = (t: string) => createHash("sha256").update(t).digest("hex");
const MAX_ACTIVE = 20;
const DAY = 24 * 60 * 60 * 1000;
const SHAREABLE = { deletedAt: null, archivedAt: null, secretLevel: { lte: 2 } } as const;

type LinkRow = { id: string; label: string; expiresAt: Date | null; revokedAt: Date | null; viewCount: number; lastViewedAt: Date | null; createdAt: Date };
const view = (l: LinkRow) => ({
  id: l.id,
  label: l.label,
  expiresAt: l.expiresAt?.toISOString() ?? null,
  revoked: Boolean(l.revokedAt),
  expired: Boolean(l.expiresAt && l.expiresAt.getTime() <= Date.now()),
  viewCount: l.viewCount,
  lastViewedAt: l.lastViewedAt?.toISOString() ?? null,
  createdAt: l.createdAt.toISOString(),
});

async function guard(session: SessionUser, pageId: string) {
  if (session.isDemo) return { error: result({ error: "体验账号不能分享文档" }, { status: 403 }) };
  const page = await prisma.docPage.findUnique({ where: { id: pageId } });
  const gone = { error: result({ error: "页面不存在或已删除" }, { status: 404 }) };
  if (!page || page.deletedAt || page.archivedAt) return gone;
  if (!(await canViewSpace(session, page.projectId)) || !(await canSeeSecret(session, page))) return gone;
  if (!(await canEditDocs(session, page.projectId))) return { error: result({ error: "需要文档编辑权限才能管理对外分享链接" }, { status: 403 }) };
  return { page };
}

export async function listDocShareLinks(session: SessionUser, pageId: string) {
  const g = await guard(session, pageId);
  if (g.error) return g.error;
  const rows = await prisma.docShareLink.findMany({ where: { pageId }, orderBy: { createdAt: "desc" }, take: 50 });
  return result({ links: rows.map(view), secret: g.page.secretLevel >= 3, published: g.page.version > 0 });
}

/** body: { label?, days?: 7 | 30 | 90 | 0（0 = 不过期） } → 明文令牌只在这里返回一次 */
export async function createDocShareLink(session: SessionUser, pageId: string, body: Record<string, unknown>) {
  const g = await guard(session, pageId);
  if (g.error) return g.error;
  if (g.page.secretLevel >= 3) return result({ error: "保密 / 绝密文档不能对外分享" }, { status: 400 });
  if (g.page.kind !== "doc") return result({ error: "只有文档页可以对外分享" }, { status: 400 });
  if (!g.page.version) return result({ error: "文档还没有发布，发布后才能分享（分享页只显示已发布的内容）" }, { status: 400 });
  const days = Number(body.days ?? 30);
  if (![0, 7, 30, 90].includes(days)) return result({ error: "有效期只能选 7 天、30 天、90 天或不过期" }, { status: 400 });
  const label = String(body.label || "").trim().slice(0, 60);
  const active = await prisma.docShareLink.count({ where: { pageId, revokedAt: null, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] } });
  if (active >= MAX_ACTIVE) return result({ error: `每篇文档最多 ${MAX_ACTIVE} 个有效链接，请先作废不用的` }, { status: 400 });
  const token = randomBytes(24).toString("base64url");
  const row = await prisma.docShareLink.create({ data: { pageId, tokenHash: hash(token), label, createdById: session.id, expiresAt: days ? new Date(Date.now() + days * DAY) : null } });
  await prisma.activityLog.create({ data: { entityType: "doc", entityId: pageId, action: "share_link.create", actorId: session.id, message: label ? `创建对外分享链接「${label}」` : "创建对外分享链接" } }).catch(() => undefined);
  return result({ link: view(row), token });
}

export async function revokeDocShareLink(session: SessionUser, pageId: string, id: string) {
  const g = await guard(session, pageId);
  if (g.error) return g.error;
  const r = await prisma.docShareLink.updateMany({ where: { id, pageId, revokedAt: null }, data: { revokedAt: new Date() } });
  if (!r.count) return result({ error: "链接不存在或已作废" }, { status: 404 });
  await prisma.activityLog.create({ data: { entityType: "doc", entityId: pageId, action: "share_link.revoke", actorId: session.id, message: "作废对外分享链接" } }).catch(() => undefined);
  return result({ ok: true });
}

/** 令牌 → 有效的链接和根页面；无效、过期、作废、页面删除 / 归档 / 改成保密都按不存在 */
async function resolve(token: string) {
  if (!token || token.length > 64 || !/^[A-Za-z0-9_-]+$/.test(token)) return null;
  const link = await prisma.docShareLink.findUnique({ where: { tokenHash: hash(token) } });
  if (!link || link.revokedAt || (link.expiresAt && link.expiresAt.getTime() <= Date.now())) return null;
  const root = await prisma.docPage.findFirst({ where: { id: link.pageId, kind: "doc", version: { gt: 0 }, ...SHAREABLE }, select: { id: true, title: true, body: true, version: true, publishedAt: true, projectId: true } });
  if (!root) return null;
  return { link, root };
}

async function sharedChildren(rootId: string) {
  return prisma.docPage.findMany({ where: { parentId: rootId, kind: "doc", version: { gt: 0 }, ...SHAREABLE }, select: { id: true, title: true, body: true, version: true, publishedAt: true }, orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }], take: 50 });
}

const ATT = /\/api\/attachments\/([a-z0-9]{6,40})/gi;

/** 分享页数据：sub 是下一级文档页 id（不传 = 根文档） */
export async function loadSharedDoc(token: string, sub?: string | null) {
  const got = await resolve(token);
  if (!got) return null;
  const { link, root } = got;
  const kids = await sharedChildren(root.id);
  const cur = (sub && kids.find((k) => k.id === sub)) || root;
  const project = await prisma.project.findUnique({ where: { id: root.projectId }, select: { name: true } });
  if (cur.id === root.id) await prisma.docShareLink.update({ where: { id: link.id }, data: { viewCount: { increment: 1 }, lastViewedAt: new Date() } }).catch(() => undefined);
  // 配图改走分享链接的读图地址；正文已经在入库时清洗过
  const body = cur.body.replace(ATT, (_m, id: string) => `/api/share/doc/${token}/file/${id}`);
  return {
    root: { id: root.id, title: root.title },
    page: { id: cur.id, title: cur.title, version: cur.version, publishedAt: cur.publishedAt?.toISOString() ?? null, body },
    children: kids.map((k) => ({ id: k.id, title: k.title })),
    project: project?.name || "",
    expiresAt: link.expiresAt?.toISOString() ?? null,
  };
}

/** 分享页里的图片：只给出现在被分享页面正文里的位图附件 */
export async function sharedDocFile(token: string, attachmentId: string) {
  const got = await resolve(token);
  if (!got || !/^[a-z0-9]{6,40}$/i.test(attachmentId)) return null;
  const kids = await sharedChildren(got.root.id);
  const needle = `/api/attachments/${attachmentId}`;
  if (![got.root, ...kids].some((p) => p.body.includes(`${needle}"`) || p.body.includes(`${needle}'`))) return null;
  const att = await prisma.attachment.findUnique({ where: { id: attachmentId }, select: { mime: true, name: true, data: true } });
  if (!att || !/^image\/(png|jpeg|gif|webp)$/.test(att.mime)) return null;
  return att;
}
