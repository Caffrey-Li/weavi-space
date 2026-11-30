import { REQ_STATUS } from "./constants";
import { LOCKED_REQ_STATUSES, parseHiddenStatuses } from "./req-stages-shared";

const STAGE_OF_KEY: Record<string, string> = Object.fromEntries(REQ_STATUS.map((s) => [s.key, s.stage]));

/**
 * T41 研发流程配置（前后端共用，不能引 prisma）。
 * 状态 key 固定（自动流转、交付、评审都按 key 判断），可配置的是：停用哪些状态、状态显示名称、是否必须评审。
 * 三层：系统「阶段管理」（全系统底线）→ 企业默认 → 项目覆盖（企业允许时）。停用只能逐层收紧，下层不能重新启用上层停用的状态。
 * 没有任何配置 = 默认流程：沿用系统阶段设置、不强制评审，和改造前完全一样。
 */

export type FlowMode = "kanban" | "scrum" | "phase";
export const FLOW_MODES: { key: FlowMode; label: string; desc: string }[] = [
  { key: "kanban", label: "看板", desc: "需求在看板上按状态持续流动，做完的随发版上线；可以给「开发中」「测试中」设在制品上限" },
  { key: "scrum", label: "Scrum 迭代", desc: "项目多一个「迭代」标签，按时间盒把需求排进迭代；可设迭代周期、看板是否只看当前迭代、迭代结束时未完成的去哪" },
  { key: "phase", label: "阶段式", desc: "按 需求 → 开发 → 测试 → 上线 的里程碑推进，项目概览显示各里程碑进度；可要求不跳阶段、全部需求一起进入下一阶段" },
];

/**
 * 11-29 各研发模式自己的设置（只在企业级配置，项目按自己生效的模式取对应那一组）：
 * - 看板：在制品上限（项目内某状态最多多少条需求，0 = 不限）；
 * - Scrum：迭代周期（新建迭代默认几周）、看板默认只看进行中的迭代、迭代结束时未完成的需求挪到下一期还是放回待规划；
 * - 阶段式：不能跳阶段（需求 → 测试这类跨段推进要先经过中间阶段）、整体推进（项目里其他需求都完成上一阶段，才能有需求进入下一阶段）。
 */
export const WIP_STATUSES = ["dev_in_progress", "test_in_progress"] as const;
export const WIP_MAX = 999;
export type ModeOptions = {
  kanban: { wip: Partial<Record<(typeof WIP_STATUSES)[number], number>> };
  scrum: { weeks: number; boardCurrentOnly: boolean; carryOver: "next" | "backlog" };
  phase: { noSkip: boolean; wholeProject: boolean };
};
export const DEFAULT_MODE_OPTIONS: ModeOptions = {
  kanban: { wip: {} },
  scrum: { weeks: 2, boardCurrentOnly: true, carryOver: "next" },
  phase: { noSkip: false, wholeProject: false },
};

export function parseModeOptions(raw: unknown): ModeOptions {
  let v: unknown = raw;
  if (typeof raw === "string") {
    try {
      v = JSON.parse(raw || "{}");
    } catch {
      v = {};
    }
  }
  const o = (v && typeof v === "object" ? v : {}) as Record<string, Record<string, unknown> | undefined>;
  const k = o.kanban || {}, s = o.scrum || {}, p = o.phase || {};
  const wipIn = (k.wip && typeof k.wip === "object" ? k.wip : {}) as Record<string, unknown>;
  const wip: ModeOptions["kanban"]["wip"] = {};
  for (const st of WIP_STATUSES) {
    const n = Math.floor(Number(wipIn[st]));
    if (Number.isFinite(n) && n > 0) wip[st] = Math.min(n, WIP_MAX);
  }
  const weeks = Math.floor(Number(s.weeks));
  return {
    kanban: { wip },
    scrum: {
      weeks: weeks >= 1 && weeks <= 4 ? weeks : DEFAULT_MODE_OPTIONS.scrum.weeks,
      boardCurrentOnly: s.boardCurrentOnly !== false,
      carryOver: s.carryOver === "backlog" ? "backlog" : "next",
    },
    phase: { noSkip: p.noSkip === true, wholeProject: p.wholeProject === true },
  };
}

/** 一句话说明某模式现在的设置（项目流程弹窗等只读处用） */
export function modeSummary(mode: FlowMode, o: ModeOptions, labels?: Record<string, string>): string {
  if (mode === "kanban") {
    const w = WIP_STATUSES.filter((s) => o.kanban.wip[s]).map((s) => `「${flowStatusLabel(s, labels)}」最多 ${o.kanban.wip[s]} 条`);
    return w.length ? `在制品上限：${w.join("，")}` : "不限在制品数量";
  }
  if (mode === "scrum") return `迭代默认 ${o.scrum.weeks} 周；看板${o.scrum.boardCurrentOnly ? "默认只看进行中的迭代" : "默认看全部需求"}；迭代结束时未完成的${o.scrum.carryOver === "backlog" ? "放回待规划" : "挪到下一期"}`;
  const rules = [o.phase.noSkip ? "不能跳阶段" : "", o.phase.wholeProject ? "全部需求完成上一阶段才能进入下一阶段" : ""].filter(Boolean);
  return `项目概览显示里程碑进度${rules.length ? `；${rules.join("，")}` : ""}`;
}

const STAGE_ORDER = ["req", "dev", "test", "online"];
const STAGE_NAME: Record<string, string> = { req: "需求", dev: "开发", test: "测试", online: "上线" };

/** 阶段式「不能跳阶段」：往前跨过整段时返回被跳过的阶段名，否则 null（往回走、取消不管） */
export function skippedStage(from: string, to: string): string | null {
  const a = STAGE_ORDER.indexOf(STAGE_OF_KEY[from] || ""), b = STAGE_ORDER.indexOf(STAGE_OF_KEY[to] || "");
  if (a < 0 || b < 0 || b - a < 2) return null;
  return STAGE_NAME[STAGE_ORDER[a + 1]];
}

/** 阶段式「整体推进」：进入某一段前，项目里其他需求至少要到哪个状态（完成上一段） */
export function wholeProjectFloor(from: string, to: string): { stage: string; floor: string } | null {
  const a = STAGE_ORDER.indexOf(STAGE_OF_KEY[from] || ""), b = STAGE_ORDER.indexOf(STAGE_OF_KEY[to] || "");
  if (a < 0 || b <= a || b === 0) return null;
  const floor = { dev: "req_done", test: "dev_done", online: "test_done" }[STAGE_ORDER[b]];
  return floor ? { stage: STAGE_NAME[STAGE_ORDER[b - 1]], floor } : null;
}

/**
 * T43 关卡：改状态时检查（看板拖动、状态菜单、开放接口、自动推进）。key = 「进入哪一段:检查什么」。
 * 企业勾选的项目不能去掉；企业允许时项目可以再加。
 */
export const GATE_DEFS = [
  { key: "design:prd", stage: "design", label: "PRD 已确认" },
  { key: "dev:prd", stage: "dev", label: "PRD 已确认" },
  { key: "dev:ui", stage: "dev", label: "有 UI 设计稿" },
  { key: "dev:prototype", stage: "dev", label: "有原型" },
  { key: "dev:designTasks", stage: "dev", label: "设计任务全部完成" },
  { key: "test:devTasks", stage: "test", label: "开发任务全部完成" },
  { key: "test:merged", stage: "test", label: "代码已合并（项目绑定了代码仓库时）" },
  { key: "test:cases", stage: "test", label: "测试用例已确认" },
  { key: "online:testPassed", stage: "online", label: "最近一轮测试全部通过" },
  { key: "online:report", stage: "online", label: "有测试报告" },
  { key: "online:noBlockers", stage: "online", label: "没有未解决的致命 / 严重 Bug" },
] as const;
export type GateKey = (typeof GATE_DEFS)[number]["key"];
export const GATE_STAGES: { key: string; label: string }[] = [
  { key: "design", label: "进入设计" },
  { key: "dev", label: "进入开发" },
  { key: "test", label: "进入测试" },
  { key: "online", label: "上线" },
];
const GATE_KEYS = GATE_DEFS.map((g) => g.key as string);

export function parseGates(raw: unknown): GateKey[] {
  let v: unknown = raw;
  if (typeof raw === "string") {
    try {
      v = JSON.parse(raw);
    } catch {
      v = [];
    }
  }
  if (!Array.isArray(v)) return [];
  return GATE_KEYS.filter((k) => (v as unknown[]).map(String).includes(k)) as GateKey[];
}

export const isFlowMode = (v: unknown): v is FlowMode => v === "kanban" || v === "scrum" || v === "phase";

export type EnterpriseFlow = {
  hidden: string[];
  labels: Record<string, string>;
  reviewRequired: boolean;
  allowProjectStages: boolean;
  allowProjectReview: boolean;
  mode: FlowMode;
  designStage: boolean;
  gates: GateKey[];
  allowProjectMode: boolean;
  allowProjectGates: boolean;
  /** T54 默认评审岗位 */
  reviewerRoles: string[];
  /** 11-29 各研发模式自己的设置 */
  modeOptions: ModeOptions;
};
export type ProjectFlow = { hidden: string[]; reviewRequired: boolean | null; mode?: FlowMode | null; designStage?: boolean | null; gates?: GateKey[]; reviewerIds?: string[] };
export type EffectiveFlow = {
  hidden: string[];
  labels: Record<string, string>;
  reviewRequired: boolean;
  /** 评审要求来自哪一层 */
  reviewSource: "default" | "enterprise" | "project";
  mode: FlowMode;
  designStage: boolean;
  gates: GateKey[];
  /** 生效模式（及其他模式）的设置，来自企业 */
  modeOptions: ModeOptions;
};

export const DEFAULT_ENTERPRISE_FLOW: EnterpriseFlow = {
  hidden: [],
  labels: {},
  reviewRequired: false,
  allowProjectStages: true,
  allowProjectReview: true,
  mode: "kanban",
  designStage: false,
  gates: [],
  allowProjectMode: true,
  allowProjectGates: true,
  reviewerRoles: [],
  modeOptions: DEFAULT_MODE_OPTIONS,
};

/** T54 评审人配置（JSON 字符串数组）：去重、只留短 id，最多 30 个 */
export function parseIdList(raw: unknown): string[] {
  let v = raw;
  if (typeof v === "string") {
    try {
      v = JSON.parse(v || "[]");
    } catch {
      return [];
    }
  }
  return Array.isArray(v) ? Array.from(new Set(v.map(String).filter((x) => /^[\w-]{1,40}$/.test(x)))).slice(0, 30) : [];
}

const KEYS = REQ_STATUS.map((s) => s.key as string);
const DEFAULT_LABEL: Record<string, string> = Object.fromEntries(REQ_STATUS.map((s) => [s.key, s.label]));
export const FLOW_LABEL_MAX = 12;

/** 存储值 → 显示名称：只留存在的 key，去空白、限长，和默认名相同的去掉；名称不能重复 */
export function parseLabels(raw: unknown): Record<string, string> {
  let v: unknown = raw;
  if (typeof raw === "string") {
    try {
      v = JSON.parse(raw);
    } catch {
      v = {};
    }
  }
  if (!v || typeof v !== "object" || Array.isArray(v)) return {};
  const out: Record<string, string> = {};
  for (const k of KEYS) {
    const s = String((v as Record<string, unknown>)[k] ?? "").replace(/\s+/g, " ").trim().slice(0, FLOW_LABEL_MAX);
    if (s && s !== DEFAULT_LABEL[k]) out[k] = s;
  }
  return out;
}

/** 名称冲突（两个状态显示成同一个名字）时返回提示，否则 null */
export function labelConflict(labels: Record<string, string>): string | null {
  const seen = new Map<string, string>();
  for (const k of KEYS) {
    const name = labels[k] || DEFAULT_LABEL[k];
    const prev = seen.get(name);
    if (prev) return `「${name}」同时用于两个状态，请换一个名称`;
    seen.set(name, k);
  }
  return null;
}

export function flowStatusLabel(key: string, labels?: Record<string, string> | null) {
  return labels?.[key] || DEFAULT_LABEL[key] || key;
}

const union = (...lists: (readonly string[] | undefined | null)[]) => parseHiddenStatuses(Array.from(new Set(lists.flatMap((l) => l || []))));

/**
 * 合成生效的流程。
 * @param ent 企业配置；null = 项目不属于任何企业（只有系统管理员可见），这时项目覆盖不受限制
 */
export function resolveFlow(systemHidden: readonly string[], ent: EnterpriseFlow | null, proj: ProjectFlow | null): EffectiveFlow {
  const allowStages = ent ? ent.allowProjectStages : true;
  const allowReview = ent ? ent.allowProjectReview : true;
  const allowMode = ent ? ent.allowProjectMode : true;
  const allowGates = ent ? ent.allowProjectGates : true;
  // T43：研发模式、设计环节按 项目（企业允许时）→ 企业 → 默认（看板、不启用设计环节）
  const mode: FlowMode = (allowMode && proj?.mode) || ent?.mode || "kanban";
  const designStage = allowMode && proj?.designStage != null ? proj.designStage : Boolean(ent?.designStage);
  // 设计环节没启用时「设计中」视为停用；启用了但系统 / 企业 / 项目停用了它，仍按停用
  let hidden = union(systemHidden, ent?.hidden, allowStages ? proj?.hidden : null, designStage ? null : ["req_design"]);
  if (!designStage) hidden = Array.from(new Set([...hidden, "req_design"]));
  const gates = parseGates([...(ent?.gates || []), ...(allowGates ? proj?.gates || [] : [])]);
  const base = { hidden, labels: ent?.labels || {}, mode, designStage: designStage && !hidden.includes("req_design"), gates, modeOptions: ent?.modeOptions || DEFAULT_MODE_OPTIONS };
  if (proj && proj.reviewRequired !== null && allowReview) return { ...base, reviewRequired: proj.reviewRequired, reviewSource: "project" };
  if (ent?.reviewRequired) return { ...base, reviewRequired: true, reviewSource: "enterprise" };
  return { ...base, reviewRequired: false, reviewSource: ent ? "enterprise" : "default" };
}

const STAGE_OF: Record<string, string> = Object.fromEntries(REQ_STATUS.map((s) => [s.key, s.stage]));

/** 这次改状态是否要过评审关：从需求阶段进入开发 / 测试 / 上线；启用设计环节时进入「设计中」也要（T43） */
export function crossesReviewGate(from: string, to: string) {
  if (to === "req_design" && from !== "req_design" && STAGE_OF[from] === "req") return true;
  return STAGE_OF[from] === "req" && !["req", "cancelled"].includes(STAGE_OF[to] || "");
}

/** 这次改状态要检查哪一段的关卡（T43）：进入设计 / 开发 / 测试 / 上线；往回走、取消不检查 */
export function gateStageFor(from: string, to: string): "design" | "dev" | "test" | "online" | null {
  const order = REQ_STATUS.map((s) => s.key as string);
  if (to === "cancelled" || order.indexOf(to) <= order.indexOf(from)) return null;
  if (to === "req_design") return "design";
  const a = STAGE_OF[from], b = STAGE_OF[to];
  if (b === "dev" && a === "req") return "dev";
  if (b === "test" && (a === "req" || a === "dev")) return "test";
  if (b === "online") return "online";
  return null;
}

export const REVIEW_GATE_MESSAGE = "本项目要求需求评审通过后才能进入开发，请先在需求详情发起需求评审";

/** 企业配置存储行 → 对象 */
type FlowRow = {
  hiddenStatuses: string;
  statusLabels: string;
  reviewRequired: boolean | null;
  allowProjectStages: boolean;
  allowProjectReview: boolean;
  mode?: string | null;
  designStage?: boolean | null;
  gates?: string;
  allowProjectMode?: boolean;
  allowProjectGates?: boolean;
  reviewerRoles?: string;
  modeOptions?: string;
};

export function enterpriseFlowFromRow(row: FlowRow | null): EnterpriseFlow {
  if (!row) return { ...DEFAULT_ENTERPRISE_FLOW };
  return {
    hidden: parseHiddenStatuses(row.hiddenStatuses),
    labels: parseLabels(row.statusLabels),
    reviewRequired: Boolean(row.reviewRequired),
    allowProjectStages: row.allowProjectStages,
    allowProjectReview: row.allowProjectReview,
    mode: isFlowMode(row.mode) ? row.mode : "kanban",
    designStage: Boolean(row.designStage),
    gates: parseGates(row.gates ?? "[]"),
    allowProjectMode: row.allowProjectMode ?? true,
    allowProjectGates: row.allowProjectGates ?? true,
    reviewerRoles: parseIdList(row.reviewerRoles ?? "[]"),
    modeOptions: parseModeOptions(row.modeOptions ?? "{}"),
  };
}

export function projectFlowFromRow(row: { hiddenStatuses: string; reviewRequired: boolean | null; mode?: string | null; designStage?: boolean | null; gates?: string; reviewerIds?: string } | null): ProjectFlow | null {
  if (!row) return null;
  return { hidden: parseHiddenStatuses(row.hiddenStatuses), reviewRequired: row.reviewRequired, mode: isFlowMode(row.mode) ? row.mode : null, designStage: row.designStage ?? null, gates: parseGates(row.gates ?? "[]"), reviewerIds: parseIdList(row.reviewerIds ?? "[]") };
}

export { LOCKED_REQ_STATUSES };
