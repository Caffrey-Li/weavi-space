import type { SessionUser } from "../auth";
import { prisma } from "@pm-collab/db/prisma";
import { getAccess, productWhere, projectWhere } from "../access";
import { can } from "../permissions";

/**
 * 产品展示站（/products/[id]/site）：一页读出产品介绍、功能结构、架构图、环境、关联项目。
 * 看不到的产品返回 null（按不存在处理）。
 */
export async function loadProductSite(session: SessionUser, id: string) {
  const access = await getAccess(session);
  const product = await prisma.product.findFirst({
    where: { id, AND: [productWhere(access)] },
    include: {
      owner: { select: { name: true, avatarUrl: true } },
      nodes: { select: { id: true, parentId: true, type: true, name: true, description: true, sortOrder: true }, orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] },
      intro: { select: { html: true, updatedAt: true } },
      architectures: { select: { id: true, type: true, name: true, imageId: true }, orderBy: { createdAt: "asc" } },
    },
  });
  if (!product) return null;
  const [projects, reqCount, canManage] = await Promise.all([
    prisma.project.findMany({
      where: { productId: product.id, status: { not: "space" }, deletedAt: null, ...projectWhere(access) },
      select: { id: true, name: true, key: true, iconUrl: true, description: true },
      orderBy: { createdAt: "asc" },
    }),
    prisma.requirement.count({ where: { productId: product.id, archivedAt: null } }),
    can(session, "products.manage"),
  ]);
  return { product, projects, reqCount, canManage };
}
