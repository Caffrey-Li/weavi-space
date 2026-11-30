import type { SessionUser } from "../auth";
import { prisma } from "@pm-collab/db/prisma";
import { startOfDay, startOfWeek } from "date-fns";
import { bugWhere, getAccess, requirementWhere } from "../access";
import { REQ_ACTIVE_STATUSES, REQ_STAGE_TABS, SEVERITY_OPTIONS, SEVERITY_LABELS, reqStatusLabel } from "../shared/constants";
import { reqCodeOf } from "../shared/codes";

/**
 * 工作台「我的待办 / 我的 Bug / 需求池」三张入口卡（11-29）：数量 + 分布 + 最近几条，标题和「查看全部」跳到完整页面。
 * 口径和侧栏计数一致（layout-query.ts）：
 * - 我的待办 = 负责人里有我、未终态的需求（/my/requirements）
 * - 我的 Bug = 处理人 / 前端 / 后端是我、未关闭未取消的 Bug（/my/bugs）
 * - 需求池 = 本人数据范围内处于「需求阶段」的需求（新进、待梳理；/requirements?stage=req）
 */

export type QuickRow = { id: string; code: string; title: string; href: string; meta: string; status: string; tag?: { label: string; tone: "danger" | "warning" | "info" | "neutral" } };
export type QuickStat = { label: string; value: number; tone?: "danger" | "warning" };
export type QuickCard = { count: number; href: string; stats: QuickStat[]; rows: QuickRow[] };
export type WorkbenchQuick = { todo: QuickCard; bugs: QuickCard; pool: QuickCard };

const ROWS = 4;
const md = (d: Date) => `${d.getMonth() + 1} 月 ${d.getDate()} 日`;
const sevRank = (s: string) => {
  const i = (SEVERITY_OPTIONS as readonly string[]).indexOf(s);
  return i < 0 ? 99 : i;
};
const STAGE_OF = new Map(REQ_STAGE_TABS.filter((t) => t.key).flatMap((t) => t.statuses.map((s) => [s, t.key] as const)));

export async function loadWorkbenchQuick(user: SessionUser, now = new Date()): Promise<WorkbenchQuick> {
  const access = await getAccess(user);
  const today = startOfDay(now);
  const rq = requirementWhere(access);
  const todoWhere = { archivedAt: null, status: { in: [...REQ_ACTIVE_STATUSES] }, assignees: { some: { userId: user.id } }, AND: [rq] };
  const bugsWhere = { archivedAt: null, OR: [{ assigneeId: user.id }, { frontendId: user.id }, { backendId: user.id }], status: { notIn: ["closed", "cancelled"] }, AND: [bugWhere(access)] };
  const poolStatuses = [...(REQ_STAGE_TABS.find((t) => t.key === "req")?.statuses || [])];
  const poolWhere = { archivedAt: null, deletedAt: null, status: { in: poolStatuses }, AND: [rq] };
  const reqSelect = { id: true, number: true, title: true, status: true, plannedEndAt: true, createdAt: true, project: { select: { name: true } }, proposer: { select: { name: true } } } as const;

  const [todoByStatus, todoOverdue, todoRows, bugBySev, bugRows, poolByStatus, poolWeek, poolRows] = await Promise.all([
    prisma.requirement.groupBy({ by: ["status"], where: todoWhere, _count: { _all: true } }),
    prisma.requirement.count({ where: { ...todoWhere, plannedEndAt: { lt: today } } }),
    // 先到期的在前，没有计划日期的排后面
    prisma.requirement.findMany({ where: todoWhere, select: reqSelect, orderBy: [{ plannedEndAt: { sort: "asc", nulls: "last" } }, { updatedAt: "desc" }], take: ROWS }),
    prisma.bug.groupBy({ by: ["severity"], where: bugsWhere, _count: { _all: true } }),
    prisma.bug.findMany({ where: bugsWhere, select: { id: true, title: true, status: true, severity: true, dueAt: true, updatedAt: true, project: { select: { name: true } } }, orderBy: { updatedAt: "desc" }, take: 30 }),
    prisma.requirement.groupBy({ by: ["status"], where: poolWhere, _count: { _all: true } }),
    prisma.requirement.count({ where: { ...poolWhere, createdAt: { gte: startOfWeek(now, { weekStartsOn: 1 }) } } }),
    prisma.requirement.findMany({ where: poolWhere, select: reqSelect, orderBy: { createdAt: "desc" }, take: ROWS }),
  ]);

  // 我的待办：按阶段分布 + 逾期
  const stageCount = (k: string) => todoByStatus.filter((g) => STAGE_OF.get(g.status) === k).reduce((n, g) => n + g._count._all, 0);
  const todoCount = todoByStatus.reduce((n, g) => n + g._count._all, 0);
  const todo: QuickCard = {
    count: todoCount,
    href: "/my/requirements",
    stats: [
      { label: "逾期", value: todoOverdue, tone: todoOverdue ? "danger" : undefined },
      { label: "需求", value: stageCount("req") },
      { label: "开发", value: stageCount("dev") },
      { label: "测试", value: stageCount("test") },
    ],
    rows: todoRows.map((r) => {
      const overdue = r.plannedEndAt && r.plannedEndAt < today;
      return {
        id: r.id,
        code: reqCodeOf(r),
        title: r.title,
        href: `/requirements/${r.id}`,
        status: r.status,
        meta: [r.project?.name, r.plannedEndAt ? `计划 ${md(r.plannedEndAt)}` : "未排期"].filter(Boolean).join(" · "),
        tag: overdue ? { label: "逾期", tone: "danger" as const } : undefined,
      };
    }),
  };

  // 我的 Bug：按严重级别分布；最近几条严重的在前
  const sevCount = (k: string) => bugBySev.find((g) => g.severity === k)?._count._all || 0;
  const bugCount = bugBySev.reduce((n, g) => n + g._count._all, 0);
  const severe = sevCount("blocker") + sevCount("critical");
  const bugs: QuickCard = {
    count: bugCount,
    href: "/my/bugs",
    stats: [
      { label: "阻塞 / 严重", value: severe, tone: severe ? "danger" : undefined },
      { label: SEVERITY_LABELS.major, value: sevCount("major") },
      { label: "次要 / 轻微", value: sevCount("minor") + sevCount("trivial") },
    ],
    rows: [...bugRows]
      .sort((a, b) => sevRank(a.severity) - sevRank(b.severity) || b.updatedAt.getTime() - a.updatedAt.getTime())
      .slice(0, ROWS)
      .map((b) => ({
        id: b.id,
        code: `BUG-${b.id.slice(-4).toUpperCase()}`,
        title: b.title,
        href: `/bugs/${b.id}`,
        status: b.severity,
        meta: [b.project?.name, b.dueAt ? `${b.dueAt < today ? "已过期 · " : ""}截止 ${md(b.dueAt)}` : ""].filter(Boolean).join(" · "),
        tag: b.status === "reopened" ? { label: "重新打开", tone: "warning" as const } : undefined,
      })),
  };

  // 需求池：需求阶段的需求，新进的在前
  const poolCount = poolByStatus.reduce((n, g) => n + g._count._all, 0);
  const pool: QuickCard = {
    count: poolCount,
    href: "/requirements?stage=req",
    stats: [
      { label: "本周新增", value: poolWeek },
      ...poolStatuses.map((s) => ({ label: reqStatusLabel(s), value: poolByStatus.find((g) => g.status === s)?._count._all || 0 })).filter((x) => x.value || x.label !== reqStatusLabel("req_design")),
    ],
    rows: poolRows.map((r) => ({
      id: r.id,
      code: reqCodeOf(r),
      title: r.title,
      href: `/requirements/${r.id}`,
      status: r.status,
      meta: [r.project?.name, r.proposer?.name ? `${r.proposer.name} 提出` : "", md(r.createdAt)].filter(Boolean).join(" · "),
    })),
  };

  return { todo, bugs, pool };
}
