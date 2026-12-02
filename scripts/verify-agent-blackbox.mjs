#!/usr/bin/env node
/**
 * 验证 Agent 黑箱字节码（packages/core/dist/agent-engine.jsc）：
 * 1. 确认 .jsc 可被当前 Node 运行时正常加载并执行核心逻辑；
 * 2. 确认 .jsc 二进制字节流中不包含敏感明文提示词与核心源码片段。
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const JSC_PATH = path.join(ROOT, "packages/core/dist/agent-engine.jsc");
const LOADER_PATH = path.join(ROOT, "packages/core/dist/agent-engine.cjs");

assert.ok(fs.existsSync(JSC_PATH), "缺少 packages/core/dist/agent-engine.jsc，请先运行 npm run build:agent-blackbox");
assert.ok(fs.existsSync(LOADER_PATH), "缺少 packages/core/dist/agent-engine.cjs");

// 1. 扫描二进制内容，确认不包含明文核心提示词或源码逻辑
const rawBuf = fs.readFileSync(JSC_PATH);
const utf8 = rawBuf.toString("utf8");
const forbiddenPlaintexts = [
  "你是「小围空间」（中文项目协同系统）里的 AI 助手「小围」",
  "你是「小围空间」的只读研究子代理",
  "【早期对话已自动压缩为交接摘要",
  "=== 分层上下文与记忆",
  "function runResearchSubagent",
  "function microCompact",
];
for (const snippet of forbiddenPlaintexts) {
  assert.ok(!utf8.includes(snippet), `黑箱字节码中不应出现明文片段：${snippet}`);
}

// 2. 实际加载并执行核心导出
const loaded = require(LOADER_PATH);
const engine = loaded.default || loaded;

// 验证 router
const intent = engine.router.classifyIntent("帮我生成一份登录模块的 PRD 需求文档");
assert.equal(intent.kind, "doc_gen");

// 验证 loop.toolLevel
assert.equal(engine.loop.toolLevel("search_docs"), "read");
assert.equal(engine.loop.toolLevel("delegate_research"), "read");
assert.equal(engine.loop.toolLevel("save_memory"), "write");

// 验证 context-manager.microCompact
const big = "内容".repeat(500);
const mc = engine["context-manager"].microCompact(
  [
    { role: "user", content: "q" },
    { role: "assistant", content: "", toolCalls: [{ id: "1", name: "list_bugs", args: {} }] },
    { role: "tool", toolCallId: "1", name: "list_bugs", content: big },
    { role: "assistant", content: "a" },
    { role: "user", content: "q2" },
  ],
  { thresholdChars: 300, keepRecent: 2 },
);
assert.equal(mc.folded, 1);

// 验证 memory.formatMemoryPrompt
const mp = engine.memory.formatMemoryPrompt({
  enterprise: [{ id: "m1", kind: "context", title: "规范", content: "P0 阻塞发布" }],
  project: [],
  user: [{ id: "m2", kind: "preference", title: "风格", content: "简洁回答" }],
});
assert.ok(mp.includes("P0 阻塞发布"));
assert.ok(mp.includes("[m2]"));

// 验证 events
let hit = 0;
const unsub = engine.events.subscribeTask("t-verify", () => {
  hit += 1;
});
engine.events.emitTaskUpdate("t-verify");
unsub();
engine.events.emitTaskUpdate("t-verify");
assert.equal(hit, 1);

console.log(`[agent-blackbox] 验证通过：.jsc (${(rawBuf.length / 1024).toFixed(1)} KB) 运行正常且无明文源码泄露。`);
