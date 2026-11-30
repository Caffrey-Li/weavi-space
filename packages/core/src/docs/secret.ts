import type { Prisma } from "@prisma/client";
import { prisma } from "@pm-collab/db/prisma";
import { can } from "../permissions";

type Who = { id: string; globalRole: string };

/**
 * 11-29 文档密级（GoldWind 11-28 同款）：1 个人 · 2 组织 · 3 保密 · 4 绝密。
 * 1、2 级沿用空间的可见规则；3 级只给创建人和有「docs.secret」的人；4 级只给创建人和有「docs.topsecret」的人。
 * 权限按项目算（角色权限矩阵可以给某个角色开），系统管理员、管理者默认都有。
 */
export async function secretLevels(user: Who, projectId?: string | null) {
  const out = [1, 2];
  if (await can(user, "docs.secret", projectId)) out.push(3);
  if (await can(user, "docs.topsecret", projectId)) out.push(4);
  return out;
}

/** 查文档列表时拼进 where：看不到的密级只留自己创建的 */
export async function secretWhere(user: Who, projectId?: string | null): Promise<Prisma.DocPageWhereInput> {
  const lv = await secretLevels(user, projectId);
  if (lv.length === 4) return {};
  return { OR: [{ secretLevel: { in: lv } }, { creatorId: user.id }] };
}

/** 单篇文档能不能看 */
export async function canSeeSecret(user: Who, page: { secretLevel: number; creatorId: string; projectId: string }) {
  if (page.secretLevel <= 2 || page.creatorId === user.id) return true;
  return can(user, page.secretLevel >= 4 ? "docs.topsecret" : "docs.secret", page.projectId);
}

/** 多个空间一起查（文档首页、搜索）：每个空间各自的可见密级 */
export async function secretWhereMulti(user: Who, spaceIds: string[]): Promise<Prisma.DocPageWhereInput> {
  const per = await Promise.all(spaceIds.map(async (id) => ({ id, lv: await secretLevels(user, id) })));
  if (per.every((x) => x.lv.length === 4)) return {};
  return { OR: [{ creatorId: user.id }, ...per.map((x) => ({ projectId: x.id, secretLevel: { in: x.lv } }))] };
}

// ———— 11-29 开放接口 / MCP：再按企业「数据开放」里设的最高密级收紧 ————

/** 令牌最多能读到的密级（企业数据开放设置，默认 L2） */
export async function apiMaxSecretLevel(userId: string) {
  const { readPolicy, enterpriseOfOrg } = await import("../api-tokens/policy");
  const u = await prisma.user.findUnique({ where: { id: userId }, select: { orgId: true } });
  return (await readPolicy(await enterpriseOfOrg(u?.orgId))).maxSecretLevel ?? 2;
}

/** 通过令牌能不能读这篇：自己创建的可以；否则密级不超过企业上限，且本人本来就看得到 */
export async function apiCanSeeSecret(user: Who, page: { secretLevel: number; creatorId: string; projectId: string }, max?: number) {
  if (page.creatorId === user.id) return true;
  if (page.secretLevel > (max ?? (await apiMaxSecretLevel(user.id)))) return false;
  // 令牌身份带 apiTokenScopes，can() 会把 docs.secret 这类非 scope 功能点直接判否；这里按本人角色判断
  return canSeeSecret(plain(user), page);
}

const plain = (u: Who): Who => ({ id: u.id, globalRole: u.globalRole });

/** 通过令牌查某空间的文档列表时拼进 where */
export async function apiSecretWhere(user: Who, projectId: string): Promise<Prisma.DocPageWhereInput> {
  const max = await apiMaxSecretLevel(user.id);
  const lv = (await secretLevels(plain(user), projectId)).filter((l) => l <= max);
  return { OR: [{ secretLevel: { in: lv } }, { creatorId: user.id }] };
}
