import { describe, expect, it, vi } from "vitest";
import { classifyIntent, selectToolsForIntent, shouldUseAgentMode } from "@pm-collab/core/agent/router";
import { emitTaskUpdate, subscribeTask } from "@pm-collab/core/agent/events";

const ALL_TOOLS = [
  { name: "list_projects", level: "read" },
  { name: "list_requirements", level: "read" },
  { name: "get_requirement", level: "read" },
  { name: "create_requirement", level: "write" },
  { name: "list_bugs", level: "read" },
  { name: "create_bug", level: "write" },
  { name: "list_doc_spaces", level: "read" },
  { name: "search_docs", level: "read" },
  { name: "get_doc_page", level: "read" },
  { name: "list_members", level: "read" },
  { name: "list_skills", level: "read" },
  { name: "run_skill", level: "write" },
  { name: "update_doc_page", level: "write" },
  { name: "search_memory", level: "read" },
  { name: "get_memory", level: "read" },
  { name: "save_memory", level: "write" },
  { name: "update_plan", level: "read" },
];

describe("轻量意图识别与动态工具裁剪（router.ts）", () => {
  it("文档生成意图聚焦技能与文档工具，不挂载无关写工具", () => {
    const intent = classifyIntent("帮我生成一份登录模块的 PRD 需求文档");
    expect(intent.kind).toBe("doc_gen");
    const tools = selectToolsForIntent(ALL_TOOLS, intent).map((t) => t.name);
    expect(tools).toContain("run_skill");
    expect(tools).toContain("search_docs");
    expect(tools).not.toContain("create_bug");
  });

  it("只读查询意图仅挂载对应领域只读工具，绝不挂载写工具", () => {
    const intent = classifyIntent("帮我搜索知识库里关于部署规范的文档");
    expect(intent.kind).toBe("read_query");
    expect(intent.domains).toContain("docs");
    const tools = selectToolsForIntent(ALL_TOOLS, intent);
    expect(tools.map((t) => t.name)).toContain("search_docs");
    expect(tools.every((t) => t.level === "read")).toBe(true);
  });

  it("写操作意图按领域挂载对应读写工具并保留成员查询", () => {
    const intent = classifyIntent("新建一个紧急 Bug：支付接口 500 报错");
    expect(intent.kind).toBe("write_ops");
    expect(intent.domains).toContain("bugs");
    const names = selectToolsForIntent(ALL_TOOLS, intent).map((t) => t.name);
    expect(names).toContain("create_bug");
    expect(names).toContain("list_members");
    expect(names).not.toContain("create_requirement");
  });

  it("自动化规则或宽泛指令走 general 保留全量工具", () => {
    const ruleIntent = classifyIntent("处理新需求", { fromRule: true });
    expect(ruleIntent.kind).toBe("general");
    expect(selectToolsForIntent(ALL_TOOLS, ruleIntent)).toHaveLength(ALL_TOOLS.length);
  });

  it("shouldUseAgentMode 在非本地范围下自动识别动手意图，闲聊与本地文件夹不触发", () => {
    expect(shouldUseAgentMode("帮我新建一条需求：导出报表", "workspace")).toBe(true);
    expect(shouldUseAgentMode("记住我以后写周报不要列已取消需求", "workspace")).toBe(true);
    expect(shouldUseAgentMode("查一下知识库里的接口文档", "project")).toBe(true);
    expect(shouldUseAgentMode("你好，介绍一下你自己", "workspace")).toBe(false);
    expect(shouldUseAgentMode("帮我新建一条需求", "local")).toBe(false);
    expect(shouldUseAgentMode("帮我新建一条需求", "none")).toBe(false);
  });

  it("文档类意图带上改文档工具（12-01）", () => {
    const names = selectToolsForIntent(ALL_TOOLS, classifyIntent("把 PRD 里登录方式改成手机号验证码")).map((t) => t.name);
    expect(names).toContain("update_doc_page");
  });
});

describe("任务进度事件总线（events.ts）", () => {
  it("支持订阅、广播与退订清理", () => {
    const fn = vi.fn();
    const unsub = subscribeTask("task-1", fn);
    emitTaskUpdate("task-1");
    emitTaskUpdate("task-2");
    expect(fn).toHaveBeenCalledTimes(1);
    unsub();
    emitTaskUpdate("task-1");
    expect(fn).toHaveBeenCalledTimes(1);
  });
});
