/**
 * 11-29 需求的四类资料（需求文档 / 原型文件 / 测试用例 / 设计文件）：前后端共用的纯函数，客户端也引用，不要引 prisma。
 */

export const REQ_SECTION_KEYS = ["doc", "prototype", "cases", "design"] as const;
export type ReqSectionKey = (typeof REQ_SECTION_KEYS)[number];

export const REQ_SECTION_LABEL: Record<ReqSectionKey, string> = {
  doc: "需求文档",
  prototype: "原型文件",
  cases: "测试用例",
  design: "设计文件",
};

/** 原型文件、设计文件存在需求资料里（requirement_artifacts.kind） */
export const SECTION_ARTIFACT_KIND = { prototype: "prototype", design: "ui" } as const;

export function isReqSectionKey(v: unknown): v is ReqSectionKey {
  return typeof v === "string" && (REQ_SECTION_KEYS as readonly string[]).includes(v);
}

export type ReqSectionVersion = {
  id: string;
  version: number;
  /** 修订时间 ISO */
  at: string;
  by: string;
  title: string;
  note: string | null;
  /** 打开这一版 */
  href: string;
  /** 新标签页打开（外部地址、沙箱里的 HTML） */
  external: boolean;
  /** 能删（手动上传 / 挂的） */
  removable: boolean;
};

export type ReqSection = {
  key: ReqSectionKey;
  label: string;
  /** 当前版本；没有资料时为 null */
  current: ReqSectionVersion | null;
  /** 一共几版 */
  count: number;
  /** 文档类：打开文档（阅读页，可编辑、看历史）；没有时 null */
  openHref: string | null;
  /** 这一类资料自己的编辑页 */
  pageHref: string;
  /** 不能新建的原因（测试用例要先有需求文档） */
  blocked: string | null;
  /** 文档类的附加状态，如「PRD 已确认 v2」「草稿」 */
  badge: string | null;
};

/** 偏差天数：实际（或今天）比计划晚几天，正数 = 晚，负数 = 提前；缺日期返回 null */
export function slipDays(planned: string | null | undefined, actual: string | null | undefined, today?: string): number | null {
  if (!planned) return null;
  const end = actual || today;
  if (!end) return null;
  const a = Date.parse(`${planned.slice(0, 10)}T00:00:00Z`);
  const b = Date.parse(`${end.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(a) || Number.isNaN(b)) return null;
  const d = Math.round((b - a) / 86_400_000);
  // 没完成、还没到计划日：不算偏差
  if (!actual && d <= 0) return null;
  return d;
}

/** 偏差的显示文字和语气：按期 / 提前 N 天 / 延期 N 天 / 已超 N 天（没完成） */
export function slipText(days: number | null, finished: boolean): { text: string; tone: "ok" | "early" | "late" | "none" } {
  if (days === null) return { text: "—", tone: "none" };
  if (days === 0) return { text: "按期", tone: "ok" };
  if (days < 0) return { text: `提前 ${-days} 天`, tone: "early" };
  return { text: finished ? `延期 ${days} 天` : `已超 ${days} 天`, tone: "late" };
}

/** 编辑页上当前版本的预览 */
export type ReqSectionPreview =
  | { kind: "html"; html: string }
  | { kind: "cases"; total: number; items: { code: string; title: string; priority: string }[] }
  | { kind: "frame"; src: string }
  | { kind: "image"; src: string }
  | { kind: "link"; url: string }
  | null;
