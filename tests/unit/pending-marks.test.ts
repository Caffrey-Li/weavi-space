import { describe, expect, it, vi } from "vitest";
vi.mock("@pm-collab/core/skills/enterprise", () => ({ enterpriseOfUser: vi.fn(async () => ""), enterpriseSkills: vi.fn(async () => []), enterpriseOverride: vi.fn(async () => null) }));
import { markPending, mdToHtml, pendingMarks, unresolved } from "../../packages/core/src/delivery/blocks";
import { rememberDocument, withDocuments } from "../../packages/core/src/agent/loop";

describe("11-26 待确认标记", () => {
  it("正文里的【待确认 Q1】转成黄色状态标签，代码块里的不动", () => {
    const html = mdToHtml("二维码有效期 5 分钟【待确认 Q1】，过期刷新[待确认]。\n\n```\n【待确认 Q9】\n```\n\n## 待确认问题\n\n- Q1：有效期多久？（关联：3.2）\n");
    expect(html).toContain('<span class="doc-status" data-tone="warning">待确认 Q1</span>');
    expect(html).toContain('<span class="doc-status" data-tone="warning">待确认</span>');
    expect(html).toContain("【待确认 Q9】");
    expect(pendingMarks(html)).toEqual(["Q1", "待确认"]);
    expect(unresolved(html)).toMatchObject({ questions: ["Q1：有效期多久？（关联：3.2）"], count: 2 });
  });
  it("没有待确认时计数为 0；「无」不算问题", () => {
    const html = mdToHtml("正文\n\n## 待确认问题\n\n无\n");
    expect(unresolved(html).count).toBe(0);
    expect(markPending("q 待确认 不是标记")).toBe("q 待确认 不是标记");
  });
});

describe("11-26 动手模式生成文档", () => {
  it("实时写进文档的结果：回复后面只附链接和待确认问题，不贴正文", () => {
    rememberDocument("t1", "run_skill", true, { streamed: true, href: "/docs/s/pages/p", title: "PRD · 扫码登录", questions: ["Q1：要不要支持 Safari"] });
    const out = withDocuments("t1", "已生成 PRD。");
    expect(out).toContain("[PRD · 扫码登录](/docs/s/pages/p)");
    expect(out).toContain("1. Q1：要不要支持 Safari");
  });
  it("同步返回全文的旧结果照旧附正文", () => {
    rememberDocument("t2", "run_skill", true, { text: "# 文档\n\n内容很长" });
    expect(withDocuments("t2", "好了")).toContain("内容很长");
  });
});
