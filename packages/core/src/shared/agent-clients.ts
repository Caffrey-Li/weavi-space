/**
 * 本机 Agent 接入（T28）：各家 Agent 的 MCP 配置写法。纯函数，前后端共用。
 * 写法按各家公开文档整理；是否真的可用以「测试连接」为准（Agent 用测试码调一次 weavi_connection_test 才算连通）。
 * 只支持本地命令方式的 Agent 用 mcp-remote 把 HTTP 转成命令（需要电脑上有 Node.js）。
 * 11-29：能一键安装的给安装链接（Cursor、VS Code），能用命令的给一条命令（Claude Code 默认 --scope user，Codex / Gemini 用原生 HTTP 写法），其余给配置文件。
 * 11-30：只认配置文件的（Windsurf、Antigravity、Claude 桌面版、CodeBuddy / WorkBuddy，以及 Cursor 一键链接打不开时）加「一键写入」命令。
 */
export const SERVER_NAME = "weavi-space";
export const TEST_TOOL = "weavi_connection_test";

/** 一种配置方法：命令 / 配置文件 / 一键安装链接 */
export type AgentMethod = {
  title: string;
  /** 配置写在哪里 / 怎么执行 */
  where: string;
  /** 代码块语言（复制时不影响）；link = 一键安装按钮 */
  lang: "json" | "toml" | "bash" | "link";
  build: (mcpUrl: string, token: string) => string;
};

export type AgentPreset = {
  key: string;
  label: string;
  /** 一句话：这个 Agent 用哪种方式接入 */
  brief: string;
  /** 一键安装（打开 Agent 自己的安装确认框）；没有就不显示按钮 */
  install?: AgentMethod;
  /** 推荐写法（第一种）和其他写法 */
  methods: AgentMethod[];
  /** 补充步骤 */
  tips: string[];
  /** 旧字段：第一种写法的位置 / 语言 / 内容（兼容旧调用） */
  where: string;
  lang: "json" | "toml" | "bash";
  build: (mcpUrl: string, token: string) => string;
};

const json = (v: unknown) => JSON.stringify(v, null, 2);
const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
/** 各家 JSON 配置：mcpServers.weavi-space = { [地址字段]: 地址, headers } */
const httpEntry = (key: string, extra: Record<string, unknown> = {}, root = "mcpServers") => (url: string, token: string) =>
  json({ [root]: { [SERVER_NAME]: { ...extra, [key]: url, headers: auth(token) } } });
const bridgeArgs = (url: string, token: string) => ["-y", "mcp-remote", url, ...(url.startsWith("http://") ? ["--allow-http"] : []), "--header", `Authorization:Bearer ${token}`];
const bridgeEntry = (url: string, token: string) => json({ mcpServers: { [SERVER_NAME]: { command: "npx", args: bridgeArgs(url, token) } } });
const b64 = (s: string) => btoa(String.fromCharCode(...new TextEncoder().encode(s)));

/**
 * 11-30「一键写入」：一条命令，从本系统下载公开的写入脚本（/api/agent-setup，不含密钥），令牌只作为本机命令行参数，
 * 把 weavi-space 合并进 Agent 的配置文件（其他 MCP 不动，原文件备份为 .bak，重复执行只覆盖这一项）。需要 Node.js。
 */
const setupCmd = (kind: string) => (url: string, token: string) => `curl -fsSL ${url.replace(/\/api\/mcp$/, "")}/api/agent-setup | node - ${kind} ${url} ${token}`;
const writeMethod = (kind: string, where: string): AgentMethod => ({
  title: "一键写入（推荐）",
  where: `在终端执行一次（需要 Node.js），自动写进 ${where}；已有的其他 MCP 不受影响，原文件备份为 .bak，重复执行只更新这一项`,
  lang: "bash",
  build: setupCmd(kind),
});

type PresetInput = Omit<AgentPreset, "where" | "lang" | "build">;
const preset = (p: PresetInput): AgentPreset => {
  const first = p.methods[0];
  return { ...p, where: first.where, lang: first.lang === "link" ? "bash" : first.lang, build: first.build };
};

export const AGENT_PRESETS: AgentPreset[] = [
  preset({
    key: "claude_code",
    label: "Claude Code",
    brief: "终端执行一条命令",
    methods: [
      {
        title: "命令（推荐）",
        where: "在终端执行一次；--scope user 表示在你电脑上所有目录都能用",
        lang: "bash",
        build: (url, token) => `claude mcp add --transport http --scope user ${SERVER_NAME} ${url} --header "Authorization: Bearer ${token}"`,
      },
      {
        title: "配置文件",
        where: "项目根目录的 .mcp.json（只对这个项目生效）",
        lang: "json",
        build: httpEntry("url", { type: "http" }),
      },
    ],
    tips: ["执行后用 claude mcp list 确认 weavi-space 显示 ✔ Connected", "已经在运行的 Claude Code 要退出重开"],
  }),
  preset({
    key: "cursor",
    label: "Cursor",
    brief: "一键添加，或写进 mcp.json",
    install: {
      title: "一键添加到 Cursor",
      where: "会打开 Cursor 的安装确认，点「Install」即可",
      lang: "link",
      build: (url, token) => `cursor://anysphere.cursor-deeplink/mcp/install?name=${SERVER_NAME}&config=${encodeURIComponent(b64(JSON.stringify({ url, headers: auth(token) })))}`,
    },
    methods: [
      writeMethod("cursor", "~/.cursor/mcp.json"),
      {
        title: "配置文件",
        where: "~/.cursor/mcp.json（没有就新建；已有 mcpServers 时只把 weavi-space 这一项加进去）",
        lang: "json",
        build: httpEntry("url"),
      },
    ],
    tips: ["到 Cursor 设置 › MCP / Tools & Integrations 确认 weavi-space 是绿色", "没反应时检查 Cursor 是否已登录、版本是否太旧"],
  }),
  preset({
    key: "vscode",
    label: "VS Code · Copilot",
    brief: "一键添加，或终端执行一条命令",
    install: {
      title: "一键添加到 VS Code",
      where: "会打开 VS Code 的 MCP 安装页，点「Install」即可",
      lang: "link",
      build: (url, token) => `vscode:mcp/install?${encodeURIComponent(JSON.stringify({ name: SERVER_NAME, type: "http", url, headers: auth(token) }))}`,
    },
    methods: [
      {
        title: "命令",
        where: "在终端执行一次（需要已安装 code 命令）",
        lang: "bash",
        build: (url, token) => `code --add-mcp '${JSON.stringify({ name: SERVER_NAME, type: "http", url, headers: auth(token) })}'`,
      },
      {
        title: "配置文件",
        where: "项目里的 .vscode/mcp.json",
        lang: "json",
        build: httpEntry("url", { type: "http" }, "servers"),
      },
    ],
    tips: ["在 Copilot Chat 选「Agent」模式，点工具图标能看到 weavi-space 的工具"],
  }),
  preset({
    key: "codex",
    label: "Codex",
    brief: "终端执行一条命令（写进 config.toml）",
    methods: [
      {
        title: "命令（推荐）",
        where: "在终端执行一次（需要 Node.js），写进 ~/.codex/config.toml；重复执行（比如换令牌后）只更新这一段，原文件备份为 .bak",
        lang: "bash",
        build: setupCmd("codex"),
      },
      {
        title: "配置文件",
        where: "~/.codex/config.toml（手动粘贴到文件末尾）",
        lang: "toml",
        build: (url, token) => `[mcp_servers.${SERVER_NAME}]\nurl = "${url}"\nhttp_headers = { "Authorization" = "Bearer ${token}" }`,
      },
    ],
    tips: ["重开 Codex，输入 /mcp 能看到 weavi-space", "提示不认识 url 时先升级：npm i -g @openai/codex@latest"],
  }),
  preset({
    key: "gemini_cli",
    label: "Gemini CLI",
    brief: "终端执行一条命令",
    methods: [
      {
        title: "命令（推荐）",
        where: "在终端执行一次",
        lang: "bash",
        build: (url, token) => `gemini mcp add --scope user --transport http ${SERVER_NAME} ${url} --header "Authorization: Bearer ${token}"`,
      },
      {
        title: "配置文件",
        where: "~/.gemini/settings.json（已有 mcpServers 时只加 weavi-space 这一项）",
        lang: "json",
        build: httpEntry("httpUrl"),
      },
    ],
    tips: ["重开 Gemini CLI，输入 /mcp 能看到 weavi-space"],
  }),
  preset({
    key: "windsurf",
    label: "Windsurf",
    brief: "终端执行一条命令，或写进 mcp_config.json",
    methods: [
      writeMethod("windsurf", "~/.codeium/windsurf/mcp_config.json"),
      {
        title: "配置文件",
        where: "Windsurf 设置 › Cascade › MCP Servers › View raw config（~/.codeium/windsurf/mcp_config.json）",
        lang: "json",
        build: httpEntry("serverUrl"),
      },
    ],
    tips: ["保存后点 Refresh，weavi-space 下面能看到工具列表就是读到了"],
  }),
  preset({
    key: "claude_desktop",
    label: "Claude 桌面版",
    brief: "终端执行一条命令（需要 Node.js）",
    methods: [
      writeMethod("claude_desktop", "Claude 桌面版的 claude_desktop_config.json（通过 mcp-remote 转接）"),
      {
        title: "配置文件",
        where: "Claude 桌面版 设置 › 开发者 › 编辑配置（claude_desktop_config.json），通过 mcp-remote 转接",
        lang: "json",
        build: bridgeEntry,
      },
    ],
    tips: ["保存后完全退出 Claude 桌面版再打开", "「设置 › 连接器」的自定义连接器只能连公网 https 地址，本机或内网地址请用这里的写法"],
  }),
  preset({
    key: "antigravity",
    label: "Antigravity",
    brief: "终端执行一条命令，或写进 mcp_config.json",
    methods: [
      writeMethod("antigravity", "~/.gemini/antigravity/mcp_config.json"),
      {
        title: "配置文件",
        where: "Antigravity 右上角 … › MCP Servers › Manage MCP Servers › View raw config（mcp_config.json）",
        lang: "json",
        build: httpEntry("serverUrl"),
      },
    ],
    tips: ["保存后点 Refresh，weavi-space 下面能看到工具列表就是读到了"],
  }),
  preset({
    key: "codebuddy",
    label: "CodeBuddy / WorkBuddy",
    brief: "终端执行一条命令，或写进 .mcp.json",
    methods: [
      writeMethod("codebuddy", "~/.codebuddy/.mcp.json（WorkBuddy 的 ~/.workbuddy/mcp.json 已存在时一起写）"),
      {
        title: "配置文件",
        where: "~/.codebuddy/.mcp.json（或项目根目录的 .mcp.json）",
        lang: "json",
        build: httpEntry("url", { type: "http" }),
      },
    ],
    tips: ["保存后重启，/mcp 里能看到 weavi-space"],
  }),
  preset({
    key: "deepseek_harness",
    label: "DeepSeek Harness",
    brief: "命令方式（需要 Node.js）",
    methods: [
      {
        title: "配置文件",
        where: "DeepSeek Harness 的 MCP 配置（命令方式，通过 mcp-remote 转接）",
        lang: "json",
        build: bridgeEntry,
      },
    ],
    tips: ["配置文件位置以 DeepSeek Harness 文档为准；不确定时用下面的测试确认"],
  }),
  preset({
    key: "generic_http",
    label: "其他 Agent",
    brief: "填地址 + 请求头",
    methods: [
      {
        title: "通用写法（远程 MCP / Streamable HTTP）",
        where: "支持远程 MCP 的 Agent：在它的 MCP 设置里填上面的「MCP 地址」和「请求头」，或粘贴这段",
        lang: "json",
        build: httpEntry("url"),
      },
      {
        title: "命令桥接（只支持本地命令的 Agent）",
        where: "只支持本地命令（stdio）的 Agent：用 mcp-remote 转接（需要电脑上有 Node.js；Windows 上 command 写 npx.cmd）",
        lang: "json",
        build: bridgeEntry,
      },
    ],
    tips: ["地址字段各家叫法不同（url / serverUrl / httpUrl），意思一样：MCP 地址 + Authorization 请求头"],
  }),
];

/** 旧连接里存的 Agent 类型 → 现在的 */
const LEGACY_KIND: Record<string, string> = { generic_bridge: "generic_http" };

export function presetOf(key: string) {
  const k = LEGACY_KIND[key] || key;
  return AGENT_PRESETS.find((p) => p.key === k) || null;
}

/** 系统地址 → MCP 地址；只接受 http / https，去掉路径 */
export function normalizeBaseUrl(raw: string): string | null {
  let u: URL;
  try {
    u = new URL(String(raw || "").trim());
  } catch {
    return null;
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;
  if (u.username || u.password) return null;
  return u.origin;
}

export function mcpUrlOf(baseUrl: string) {
  return `${baseUrl.replace(/\/+$/, "")}/api/mcp`;
}

export function testPrompt(code: string) {
  return `调用 ${SERVER_NAME} 的 ${TEST_TOOL} 工具，code 填 ${code}`;
}

export type ConnState = "verified" | "testing" | "failed" | "untested" | "token_invalid";
export const CONN_STATE_LABEL: Record<ConnState, string> = { verified: "已连通", testing: "测试中", failed: "连不上", untested: "未测试", token_invalid: "令牌失效" };

/**
 * 连接状态。11-30：已连通优先于「测试中」：点「测试连接」不会把已经连上的 Agent 打回「测试中 / 连不上」；
 * Agent 每次握手（重启后会自动握手）都会刷新 verifiedAt，所以「连不上」只出现在从没连上过、或测试之后再也没有收到任何调用的情况。
 */
export function connState(c: { verifiedAt: Date | string | null; lastTestAt: Date | string | null; testCode: string | null; testExpiresAt: Date | string | null }, tokenOk: boolean, now = new Date()): ConnState {
  if (!tokenOk) return "token_invalid";
  if (c.verifiedAt && (!c.lastTestAt || new Date(c.verifiedAt).getTime() >= new Date(c.lastTestAt).getTime())) return "verified";
  if (c.testCode && c.testExpiresAt && new Date(c.testExpiresAt).getTime() > now.getTime()) return "testing";
  if (c.lastTestAt) return "failed";
  return "untested";
}
