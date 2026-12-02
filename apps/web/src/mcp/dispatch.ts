import type { ApiTokenPrincipal } from "@pm-collab/core/api-tokens";
import { API_SCOPES } from "@pm-collab/core/api-tokens/scopes";
import type { SessionUser } from "@pm-collab/core/auth";
import { builtinSkillFile, builtinSkillIndex, listSkills, refreshSkillPacks, runSkill } from "@pm-collab/core/skills/service";
import { availableModels } from "@pm-collab/core/ai/credentials";
import { startSkillDoc } from "@pm-collab/core/skills/doc-gen";
import { currentAgentContext } from "@pm-collab/core/agent/context";
import { normalizePlan } from "@pm-collab/core/agent/context-manager";
import { emitTaskUpdate } from "@pm-collab/core/agent/events";
import { agentDocStep, finishDocStep, getAgentDeps } from "@pm-collab/core/agent/loop";
import { getMemoryForTool, saveMemoryForTool, searchMemoriesForTool } from "@pm-collab/core/agent/memory";
import { runResearchSubagent } from "@pm-collab/core/agent/subagent";
import { prisma } from "@/lib/prisma";
import { finishLocalRun, getLocalRun, listLocalRuns, reportLocalResult } from "@pm-collab/core/delivery/service";
import { v1Read, v1Write } from "@/lib/open-api-v1";
import { TOOLS, type V1Call } from "./tools";

/**
 * 执行一个工具：MCP（令牌身份，带 apiTokenScopes）和系统内 Agent（登录用户本人）共用。
 * 数据工具走开放接口 v1 的同一套处理，权限、数据范围、令牌 scope 都和这个人一致。
 */
export type ToolResult = { ok: boolean; data: unknown };

async function viaV1(user: SessionUser, spec: V1Call): Promise<ToolResult> {
  // 令牌身份自带 scope；系统内 Agent 用登录用户，等同一个拥有全部 scope 的令牌（写操作仍要账号本身有对应功能权限）
  const principal = { tokenId: "in-process", user: user.apiTokenScopes ? user : { ...user, apiTokenScopes: API_SCOPES } } as unknown as ApiTokenPrincipal;
  const path = spec.path.map(String);
  let res;
  if (spec.method === "GET") {
    const url = new URL(`http://localhost/api/v1/${path.map(encodeURIComponent).join("/")}`);
    for (const [k, v] of Object.entries(spec.query || {})) if (v !== undefined && v !== null && v !== "") url.searchParams.set(k, String(v));
    res = await v1Read(principal, path, url);
  } else res = await v1Write(principal, spec.method, path, spec.body ?? {});
  const data = await res.json().catch(() => ({}));
  return { ok: res.status < 400, data };
}

export async function callTool(user: SessionUser, name: string, args: Record<string, unknown>): Promise<ToolResult | null> {
  const tool = TOOLS.find((t) => t.name === name);
  if (!tool) return null;
  // 连通测试要知道令牌是哪张，只在 MCP 路由里处理
  if (name === "weavi_connection_test") return { ok: false, data: { error: "这个工具只能由本机 Agent 通过 MCP 调用" } };
  try {
    if (tool.v1) return await viaV1(user, tool.v1(args));
    if (name === "get_skill_file") {
      const skill = String(args.skill || "");
      await refreshSkillPacks();
      const index = builtinSkillIndex();
      if (!index[skill]) return { ok: false, data: { error: `没有这个内置 skill，可选：${Object.keys(index).join("、")}` } };
      const path = String(args.path || "SKILL.md");
      const body = builtinSkillFile(skill, path);
      if (body === null) return { ok: false, data: { error: `没有这个文件：${path}`, files: index[skill].files } };
      return { ok: true, data: path === "SKILL.md" ? `<!-- ${skill} v${index[skill].version}，全部文件：${index[skill].files.join("、")} -->\n${body}` : body };
    }
    if (name.startsWith("delivery_")) {
      const data =
        name === "delivery_list_test_runs" ? await listLocalRuns(user) : name === "delivery_get_test_run" ? await getLocalRun(user, args.runId) : name === "delivery_report_test_result" ? await reportLocalResult(user, args) : await finishLocalRun(user, args.runId);
      return { ok: true, data };
    }
    if (name === "list_skills") {
      const [skills, models] = await Promise.all([listSkills(user), availableModels(user)]);
      return { ok: true, data: { skills: skills.body, models: models.options.filter((o) => !o.disabled).map(({ credentialId, model, source }) => ({ credentialId, model, source })) } };
    }
    if (name === "search_memory") return await searchMemoriesForTool(user, args);
    if (name === "get_memory") return await getMemoryForTool(user, String(args.id || ""));
    if (name === "save_memory") {
      // 外部 MCP 令牌需具备至少一项写权限 scope，避免只读令牌污染小围长期记忆
      if (user.apiTokenScopes && !user.apiTokenScopes.some((s) => /\.(create|update|edit)$/.test(s))) {
        return { ok: false, data: { error: "当前令牌只有只读权限，不能写入小围记忆" } };
      }
      const ctx = currentAgentContext();
      return await saveMemoryForTool(user, args, ctx?.taskId);
    }
    if (name === "update_doc_page") {
      // 12-01：需求交付 / 文档页的动手模式改文档。外部 MCP 令牌要有「编辑文档」权限；权限、乐观锁、正文清洗都走文档发布同一套
      if (user.apiTokenScopes && !user.apiTokenScopes.includes("docs.edit")) return { ok: false, data: { error: "当前令牌没有「编辑文档」权限" } };
      const pageId = String(args.id || "").trim();
      const bodyHtml = typeof args.bodyHtml === "string" ? args.bodyHtml : "";
      if (!pageId || !bodyHtml.trim()) return { ok: false, data: { error: "请提供文档 id 和修改后的完整正文" } };
      if (bodyHtml.length > 2_000_000) return { ok: false, data: { error: "正文太长（上限 200 万字符）" } };
      const { POST: publishPage } = await import("@pm-collab/core/docs/page-publish");
      const title = typeof args.title === "string" && args.title.trim() ? args.title.trim().slice(0, 200) : undefined;
      const r = await publishPage(user, { id: pageId }, { url: "", body: { ...(title ? { title } : {}), body: bodyHtml } });
      if (!r || r instanceof Response) return { ok: false, data: { error: "修改失败" } };
      const status = r.init?.status ?? 200;
      return { ok: status < 400, data: r.body };
    }
    if (name === "update_plan") {
      const ctx = currentAgentContext();
      if (!ctx) return { ok: false, data: { error: "update_plan 只能在小围动手模式任务里使用" } };
      const plan = normalizePlan(args);
      if (!plan) return { ok: false, data: { error: "请提供至少一条有效的步骤（items: [{ title, status }]）" } };
      await prisma.agentTask.update({ where: { id: ctx.taskId }, data: { plan: plan as unknown as object } });
      emitTaskUpdate(ctx.taskId);
      return { ok: true, data: { plan, total: plan.items.length, done: plan.items.filter((i: { status: string }) => i.status === "done").length } };
    }
    if (name === "delegate_research") {
      const d = getAgentDeps();
      if (!d) return { ok: false, data: { error: "Agent 未初始化" } };
      return await runResearchSubagent({
        user,
        goal: String(args.goal || ""),
        focus: args.focus ? String(args.focus) : undefined,
        tools: d.tools,
        exec: d.exec,
      });
    }
    // 11-26：AI 对话（动手模式）里生成文档时，先建文档、正文实时写进文档（和需求交付生成 PRD 一致），对话里只给链接和待确认问题；
    // 没给空间就用对话关联的项目。MCP 外部调用没有这个上下文，仍同步返回全文。
    const ctx = currentAgentContext();
    if (ctx) {
      const task = await prisma.agentTask.findUnique({ where: { id: ctx.taskId }, select: { projectId: true } });
      const spaceId = String(args.spaceId || task?.projectId || "");
      if (spaceId) {
        const st = await startSkillDoc(user, { ...args, spaceId });
        if ("error" in st) return { ok: false, data: { error: st.error } };
        const stepId = await agentDocStep(ctx.taskId, { title: st.title, href: st.href, pageId: st.pageId });
        const r = await st.done;
        await finishDocStep(stepId, r.ok, st.title, r.ok && r.questions.length ? `，有 ${r.questions.length} 个待确认问题` : r.error ? `：${r.error}` : "");
        if (!r.ok) return { ok: false, data: { error: r.error || "生成失败", pageId: r.pageId, href: r.href } };
        return {
          ok: true,
          data: { streamed: true, pageId: r.pageId, spaceId: r.spaceId, title: r.title, href: r.href, chars: r.chars, truncated: r.truncated, questions: r.questions, note: "正文已经实时写进这篇文档，回复里不要复述或贴出文档内容，只用一两句话说明。" },
        };
      }
    }
    const r = await runSkill(user, args);
    return { ok: !(r.init && r.init.status >= 400), data: r.body };
  } catch (e) {
    return { ok: false, data: { error: (e as Error).message || "执行失败" } };
  }
}
