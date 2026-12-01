/**
 * 11-30「一键写入」脚本：GET /api/agent-setup 原样返回（公开、不含任何密钥），本机执行
 *   curl -fsSL <系统地址>/api/agent-setup | node - <agent> <MCP 地址> <令牌>
 * 把 weavi-space 合并进对应 Agent 的配置文件：只改这一项，其他 MCP 不动；原文件先备份为 .bak；
 * 文件带注释解析不了就不改、提示手动粘贴；重复执行（比如换令牌后）只会覆盖这一项。令牌只经命令行参数传入，不经过网络。
 */
export const AGENT_SETUP_SCRIPT = String.raw`#!/usr/bin/env node
// 小围空间 · 本机 Agent 一键写入 MCP 配置（weavi-space）
const fs = require("fs"), os = require("os"), path = require("path");
const [kind, url, token] = process.argv.slice(2);
const NAME = "weavi-space";
const H = os.homedir();
const appData = process.env.APPDATA || path.join(H, "AppData", "Roaming");
if (!kind || !/^https?:\/\//.test(url || "") || !token) {
  console.error("用法：node - <agent> <MCP 地址> <令牌>（请到 设置 › 本机 Agent 复制完整命令）");
  process.exit(1);
}
const auth = { Authorization: "Bearer " + token };
const bridge = { command: process.platform === "win32" ? "npx.cmd" : "npx", args: ["-y", "mcp-remote", url].concat(url.startsWith("http://") ? ["--allow-http"] : [], ["--header", "Authorization:Bearer " + token]) };
// 第一个文件没有就新建；后面的只在已存在时一起写（同一个 Agent 的其他配置位置）
const JSON_TARGETS = {
  cursor: { files: [path.join(H, ".cursor", "mcp.json")], entry: { url, headers: auth } },
  windsurf: { files: [path.join(H, ".codeium", "windsurf", "mcp_config.json")], entry: { serverUrl: url, headers: auth } },
  antigravity: { files: [path.join(H, ".gemini", "antigravity", "mcp_config.json")], entry: { serverUrl: url, headers: auth } },
  gemini_cli: { files: [path.join(H, ".gemini", "settings.json")], entry: { httpUrl: url, headers: auth } },
  codebuddy: { files: [path.join(H, ".codebuddy", ".mcp.json"), path.join(H, ".codebuddy", "mcp.json"), path.join(H, ".workbuddy", "mcp.json")], entry: { type: "http", url, headers: auth } },
  claude_desktop: {
    files: [process.platform === "win32" ? path.join(appData, "Claude", "claude_desktop_config.json") : process.platform === "darwin" ? path.join(H, "Library", "Application Support", "Claude", "claude_desktop_config.json") : path.join(H, ".config", "Claude", "claude_desktop_config.json")],
    entry: bridge,
  },
};
let failed = false;
function writeJson(f, entry) {
  let c = {};
  if (fs.existsSync(f)) {
    const t = fs.readFileSync(f, "utf8");
    try { c = t.trim() ? JSON.parse(t) : {}; } catch (e) { console.error("没有改动 " + f + "：文件里可能有注释，请改用「配置文件」写法手动粘贴"); failed = true; return; }
    fs.copyFileSync(f, f + ".bak");
  } else fs.mkdirSync(path.dirname(f), { recursive: true });
  if (!c.mcpServers || typeof c.mcpServers !== "object") c.mcpServers = {};
  c.mcpServers[NAME] = entry;
  fs.writeFileSync(f, JSON.stringify(c, null, 2) + "\n");
  console.log("✔ 已写入 " + f);
}
function writeCodex() {
  const f = path.join(H, ".codex", "config.toml");
  let t = fs.existsSync(f) ? fs.readFileSync(f, "utf8") : "";
  if (t) fs.copyFileSync(f, f + ".bak"); else fs.mkdirSync(path.dirname(f), { recursive: true });
  const head = "[mcp_servers." + NAME + "]";
  const out = []; let skip = false;
  for (const l of t.split("\n")) { const h = l.trim(); if (h.startsWith("[")) skip = h === head || h.startsWith("[mcp_servers." + NAME + "."); if (!skip) out.push(l); }
  t = out.join("\n").replace(/\s+$/, "");
  t += (t ? "\n\n" : "") + head + "\nurl = " + JSON.stringify(url) + "\nhttp_headers = { \"Authorization\" = " + JSON.stringify("Bearer " + token) + " }\n";
  fs.writeFileSync(f, t);
  console.log("✔ 已写入 " + f);
}
if (kind === "codex") writeCodex();
else if (JSON_TARGETS[kind]) JSON_TARGETS[kind].files.forEach((f, i) => { if (i === 0 || fs.existsSync(f)) writeJson(f, JSON_TARGETS[kind].entry); });
else { console.error("不认识的 Agent：" + kind); process.exit(1); }
if (failed) process.exit(1);
console.log("完成：重启 Agent 后会自动连上小围空间，设置页随之显示「已连通」。");
`;
