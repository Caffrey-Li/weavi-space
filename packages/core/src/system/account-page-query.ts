import type { SessionUser } from "../auth";
import { prisma } from "@pm-collab/db/prisma";
import { positionLabels, roleLabels } from "../shared/roles";
import { accountLabel } from "../shared/unbound-account";

/** 设置 · 账号页数据（11-29 账号页不再显示所属项目，不查项目） */
export async function loadAccountPage(user: SessionUser) {
  const [me, roleNames, posNames] = await Promise.all([
    prisma.user.findUnique({ where: { id: user.id }, select: { position: true, passwordHash: true } }),
    roleLabels(),
    positionLabels(),
  ]);
  return {
    force: Boolean(user.mustChangePassword),
    /** 还没有密码（接受邀请或被重置后）：设置密码时不需要当前密码 */
    hasPassword: Boolean(me?.passwordHash),
    profile: {
      name: user.name,
      avatarUrl: user.avatarUrl,
      account: accountLabel(user.email),
      jobRole: me?.position ? posNames[me.position] || me.position : "未设置岗位",
      globalRole: roleNames[user.globalRole] || user.globalRole,
    },
  };
}
