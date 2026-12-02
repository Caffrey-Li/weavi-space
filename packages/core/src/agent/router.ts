/**
 * 小围 Agent 轻量意图识别与动态工具裁剪（纯函数，前后端共用，零额外模型调用开销）：
 * 1. classifyIntent：按目标语句归类主意图（doc_gen / write_ops / read_query / general）和涉及领域；
 * 2. selectToolsForIntent：按意图从全量工具表中裁剪出精简子集，减少 Input Token 消耗与误调用；
 * 3. shouldUseAgentMode：统一入口自动分流——当用户未强制关闭动手模式且输入明显需要查工具/写数据/生成文档时，自动进入 Agent 动手模式。
 */
export type AgentIntentKind = "doc_gen" | "write_ops" | "read_query" | "general";
export type AgentDomain = "requirements" | "bugs" | "tasks" | "docs" | "releases" | "org" | "memory" | "skills";

export type IntentResult = {
  kind: AgentIntentKind;
  domains: AgentDomain[];
};

const DOC_GEN_RE = /(生成|编写|撰写|起草|输出|写一份|出一份|做一个).{0,10}(prd|需求文档|产品文档|测试用例|用例|测试报告|原型|方案文档|设计文档)/i;
const WRITE_VERB_RE = /(新建|创建|添加|加上|提一个|建一个|修改|更新|改为|改成|标记为|设为|调整|指派|分配|评论|留言|挂载|关联|记住|帮我记|保存记忆|记一下)/;
const READ_VERB_RE = /(查询|查看|查一下|查下|列出|搜索|搜一下|搜下|检索|找一下|找出|统计|汇总|梳理|分析|进展|进度|周报|待办|待我处理|有哪些|有多少|看看|看下|读一下|读取|代码|分支|迭代|成员|部门|组织架构)/;
const MEMORY_WRITE_RE = /(记住|帮我记|以后都|下次记得|保存.{0,4}记忆|记为偏好|记为规则)/;

const DOMAIN_RULES: { domain: AgentDomain; re: RegExp }[] = [
  { domain: "requirements", re: /(需求|排期|优先级|需求池|资料|prd|验收|评审)/i },
  { domain: "bugs", re: /(bug|缺陷|故障|报错|问题单|严重级别)/i },
  { domain: "tasks", re: /(任务|工时|待办|待我处理|迭代|scrum|sprint|开发|测试任务|前端|后端)/i },
  { domain: "docs", re: /(文档|知识库|空间|目录|页面|手册|规范|方案|设计稿|prd|用例|原型|正文|章节)/i },
  { domain: "releases", re: /(发版|版本|发布|上线|产品|周报|进展|进度)/i },
  { domain: "org", re: /(成员|同事|负责人|组织|部门|谁负责|找人|邮箱)/i },
  { domain: "memory", re: /(记忆|偏好|习惯|纠偏|工作说明|记住)/i },
  { domain: "skills", re: /(skill|个人能力|prd|测试用例|原型图|测试报告)/i },
];

const ALWAYS_TOOLS = new Set(["list_projects", "search_memory", "get_memory", "update_plan", "delegate_research"]);

const DOMAIN_READ_TOOLS: Record<AgentDomain, string[]> = {
  requirements: ["list_requirements", "get_requirement", "list_requirement_tasks", "list_requirement_artifacts", "get_requirement_code", "get_project_progress"],
  bugs: ["list_bugs", "get_bug"],
  tasks: ["get_my_inbox", "list_my_tasks", "list_requirement_tasks", "list_iterations", "list_requirements"],
  docs: ["list_doc_spaces", "search_docs", "list_doc_pages", "get_doc_page"],
  releases: ["list_releases", "list_products", "get_project_progress", "list_reports", "list_requirements", "list_bugs"],
  org: ["list_members", "list_orgs"],
  memory: ["search_memory", "get_memory"],
  skills: ["list_skills", "get_skill_file", "list_doc_spaces", "search_docs", "get_doc_page"],
};

const DOMAIN_WRITE_TOOLS: Record<AgentDomain, string[]> = {
  requirements: ["create_requirement", "update_requirement", "update_requirement_status", "comment_requirement", "add_requirement_artifact"],
  bugs: ["create_bug", "update_bug_status"],
  tasks: ["create_task", "update_task"],
  docs: ["run_skill", "update_doc_page"],
  releases: [],
  org: [],
  memory: ["save_memory"],
  skills: ["run_skill", "update_doc_page"],
};

/** 轻量意图分类 */
export function classifyIntent(goal: string, opts?: { fromRule?: boolean }): IntentResult {
  const text = String(goal || "").trim();
  const domains = DOMAIN_RULES.filter((d) => d.re.test(text)).map((d) => d.domain);

  // 自动化规则目标往往跨领域且结构复杂，走 general 保留全量工具避免漏调
  if (opts?.fromRule || !text) return { kind: "general", domains };

  if (DOC_GEN_RE.test(text)) {
    return { kind: "doc_gen", domains: Array.from(new Set<AgentDomain>([...domains, "skills", "docs", "requirements"])) };
  }
  if (MEMORY_WRITE_RE.test(text)) {
    return { kind: "write_ops", domains: Array.from(new Set<AgentDomain>([...domains, "memory"])) };
  }
  if (WRITE_VERB_RE.test(text)) {
    return { kind: "write_ops", domains };
  }
  if (READ_VERB_RE.test(text) && domains.length > 0) {
    return { kind: "read_query", domains };
  }
  return { kind: "general", domains };
}

/**
 * 按意图从全量工具清单中裁剪出精简工具子集：
 * - general 或领域不明的 write_ops 保留全量（保底不漏工具）；
 * - read_query 仅保留对应领域的只读工具 + 基础工具，既省 Token 又避免误触发写操作；
 * - doc_gen 聚焦技能/文档/需求相关工具；
 * - 若过滤后为空，自动回退全量。
 */
export function selectToolsForIntent<T extends { name: string; level?: string }>(allTools: T[], intent: IntentResult): T[] {
  if (!allTools.length || intent.kind === "general") return allTools;

  const allow = new Set<string>(ALWAYS_TOOLS);

  if (intent.kind === "doc_gen") {
    for (const d of ["skills", "docs", "requirements"] as AgentDomain[]) {
      for (const n of DOMAIN_READ_TOOLS[d]) allow.add(n);
    }
    allow.add("run_skill");
    const picked = allTools.filter((t) => allow.has(t.name));
    return picked.length ? picked : allTools;
  }

  if (intent.kind === "read_query") {
    if (!intent.domains.length) return allTools.filter((t) => t.level === "read");
    for (const d of intent.domains) {
      for (const n of DOMAIN_READ_TOOLS[d]) allow.add(n);
    }
    const picked = allTools.filter((t) => allow.has(t.name));
    return picked.length ? picked : allTools;
  }

  // write_ops：如果识别出明确领域，只挂载对应领域的读写工具 + 成员查询（便于指派负责人）
  if (intent.kind === "write_ops" && intent.domains.length > 0) {
    allow.add("list_members");
    for (const d of intent.domains) {
      for (const n of DOMAIN_READ_TOOLS[d]) allow.add(n);
      for (const n of DOMAIN_WRITE_TOOLS[d]) allow.add(n);
    }
    const picked = allTools.filter((t) => allow.has(t.name));
    return picked.length ? picked : allTools;
  }

  return allTools;
}

/**
 * 统一入口自动模式判断（前端 AiChat 用）：
 * 当用户没有选择本地文件夹（local）时，识别出需要工具执行的明确指令（文档生成、写操作、待办/代码/文档深查、记忆沉淀）返回 true，自动路由到动手模式。
 */
export function shouldUseAgentMode(message: string, scopeKind: string): boolean {
  if (scopeKind === "local" || scopeKind === "none") return false;
  const text = String(message || "").trim();
  if (!text) return false;
  const intent = classifyIntent(text);
  if (intent.kind === "doc_gen" || intent.kind === "write_ops") return true;
  // 需要查文档、待办、代码、任务、组织成员、周报、迭代等实时接口的查询也自动走动手模式
  if (intent.kind === "read_query" && intent.domains.some((d) => ["docs", "tasks", "org", "memory", "skills"].includes(d))) return true;
  return false;
}
