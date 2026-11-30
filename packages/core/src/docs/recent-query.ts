import { prisma } from "@pm-collab/db/prisma";
import { spaceWhere } from "./docs-query";
export async function loadRecent(user: {id:string;globalRole:string}) {
 const rows = await prisma.docPage.findMany({ where: { project: { status: { not: "archived" }, ...(await spaceWhere(user)) } }, include: { project: { select: { name: true } }, updatedBy: { select: { name: true, avatarUrl: true } }, creator: { select: { name: true, avatarUrl: true } } }, orderBy: { updatedAt: "desc" }, take: 60 });
 // 11-29 密级
 const { canSeeSecret } = await import("./secret");
 const ok = await Promise.all(rows.map((r) => canSeeSecret(user, r)));
 return rows.filter((_, i) => ok[i]).slice(0, 40);
}
