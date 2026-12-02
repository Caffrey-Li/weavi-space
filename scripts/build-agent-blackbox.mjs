#!/usr/bin/env node
/**
 * 小围 Agent 核心代码黑箱构建脚本（方案 B：esbuild 打包 + 强混淆 + bytenode V8 字节码 .jsc）：
 * - 默认模式（npm run build:agent-blackbox）：
 *   仅编译生成 packages/core/dist/agent-engine.jsc 与 4 行 loader（不改动本地 .ts 源码，方便开发与测试）；
 * - 封箱模式（npm run build:agent-blackbox -- --seal，用于 Docker / 私有化发布构建）：
 *   在生成 .jsc 后，将 packages/core/src/agent/*.ts 替换为极薄的运行时具名导出转发壳（彻底清除源码），
 *   使 Next.js 构建产物 .next/server/chunks/ 与运行镜像中均不包含任何 Agent 核心源码或 sourcemap。
 */
import fs from "node:fs";
import path from "node:path";
import { Module, createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const esbuild = require("esbuild");
const JavaScriptObfuscator = require("javascript-obfuscator");
const bytenode = require("bytenode");

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const AGENT_DIR = path.join(ROOT, "packages/core/src/agent");
const DIST_DIR = path.join(ROOT, "packages/core/dist");
const JSC_PATH = path.join(DIST_DIR, "agent-engine.jsc");
const LOADER_PATH = path.join(DIST_DIR, "agent-engine.cjs");

const MODULES = [
  "budget",
  "context",
  "context-manager",
  "events",
  "loop",
  "memory",
  "router",
  "rules",
  "service",
  "subagent",
];

const seal = process.argv.includes("--seal");
if (seal && process.env.ALLOW_SEAL_SOURCE !== "1") {
  console.error("[agent-blackbox] 拒绝执行 --seal：该模式会原地覆盖 packages/core/src/agent/*.ts 源码，仅限 Docker/CI 构建时设置 ALLOW_SEAL_SOURCE=1 后使用。");
  process.exit(1);
}

// 1. 生成内存入口：汇总 10 个核心模块，统一打包为单文件 CJS
const entryCode = [
  ...MODULES.map((m, i) => `import * as m${i} from "./${m}";`),
  `export default { ${MODULES.map((m, i) => `${JSON.stringify(m)}: m${i}`).join(", ")} };`,
].join("\n");

// 2. 通过 esbuild plugin 把 @pm-collab/db/prisma 桥接到全局单例 globalThis.prisma，避免双连接池
const prismaBridgePlugin = {
  name: "pm-collab-prisma-bridge",
  setup(build) {
    build.onResolve({ filter: /^@pm-collab\/db\/prisma$/ }, () => ({
      path: "pm-collab-prisma-bridge",
      namespace: "prisma-bridge",
    }));
    build.onLoad({ filter: /.*/, namespace: "prisma-bridge" }, () => ({
      contents: `
        const g = globalThis;
        const prisma = new Proxy({}, {
          get(_, prop) {
            // 12-01：必须用应用里那一个带软删除过滤 / 版本号扩展的实例；自己 new 一个会绕过回收站过滤，宁可报错
            const client = g.prisma;
            if (!client) throw new Error("数据库连接还没有初始化，请稍后重试");
            const v = client[prop];
            return typeof v === "function" ? v.bind(client) : v;
          }
        });
        module.exports = { prisma };
      `,
      loader: "js",
    }));
  },
};

console.log("[agent-blackbox] 1/3 使用 esbuild 打包核心 Agent 模块...");
const built = await esbuild.build({
  stdin: {
    contents: entryCode,
    resolveDir: AGENT_DIR,
    sourcefile: "agent-entry.ts",
    loader: "ts",
  },
  bundle: true,
  write: false,
  platform: "node",
  target: "node22",
  format: "cjs",
  minify: true,
  sourcemap: false,
  external: ["@prisma/client", "node:*"],
  plugins: [prismaBridgePlugin],
});

const bundledJs = built.outputFiles[0].text;

console.log("[agent-blackbox] 2/3 使用 javascript-obfuscator 进行强混淆（控制流平坦化 + RC4 字符串加密）...");
const obfuscatedJs = JavaScriptObfuscator.obfuscate(bundledJs, {
  compact: true,
  controlFlowFlattening: true,
  controlFlowFlatteningThreshold: 0.65,
  deadCodeInjection: false,
  identifierNamesGenerator: "hexadecimal",
  renameGlobals: false,
  selfDefending: false,
  splitStrings: true,
  splitStringsChunkLength: 8,
  stringArray: true,
  stringArrayCallsTransform: true,
  stringArrayEncoding: ["rc4"],
  stringArrayIndexShift: true,
  stringArrayRotate: true,
  stringArrayShuffle: true,
  stringArrayThreshold: 0.85,
  target: "node",
  transformObjectKeys: true,
  unicodeEscapeSequence: false,
}).getObfuscatedCode();

console.log("[agent-blackbox] 3/3 使用 bytenode 编译为 V8 字节码 (.jsc)...");
fs.mkdirSync(DIST_DIR, { recursive: true });
// 必须用 Module.wrap 包装 CJS 模块作用域，否则 require(".jsc") 时 module / require 未定义
const bytecode = bytenode.compileCode(Module.wrap(obfuscatedJs));
fs.writeFileSync(JSC_PATH, bytecode);
fs.writeFileSync(
  LOADER_PATH,
  `/* eslint-disable @typescript-eslint/no-require-imports */\n"use strict";\nrequire("bytenode");\nmodule.exports = require("./agent-engine.jsc");\n`,
);

console.log(`[agent-blackbox] 已生成黑箱字节码：${path.relative(ROOT, JSC_PATH)} (${(bytecode.length / 1024).toFixed(1)} KB, Node ${process.version})`);

// 封箱模式：将 packages/core/src/agent/*.ts 替换为极薄运行时转发壳（彻底清除 .ts 源码）
if (seal) {
  console.log("[agent-blackbox] --seal 模式：正在加载 .jsc 并用运行时转发壳替换源码...");
  const loaded = require(LOADER_PATH);
  const engine = loaded.default || loaded;

  // 写入共享动态加载器：不依赖 import.meta.url，先 existsSync 再 require（不吞真实报错），挂 globalThis 确保跨 chunk 单例
  const bridgePath = path.join(AGENT_DIR, "_blackbox.ts");
  fs.writeFileSync(
    bridgePath,
    `import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

type EngineMap = Record<string, Record<string, unknown>>;
const g = globalThis as unknown as { __weaviAgentEngine?: EngineMap };

export function loadBlackboxModule(name: string): Record<string, unknown> {
  if (!g.__weaviAgentEngine) {
    const segs = ["packages", "core", "dist", "agent-engine.cjs"];
    const cwd = process.cwd();
    const candidates = [
      path.join(/* turbopackIgnore: true */ cwd, ...segs),
      path.resolve(/* turbopackIgnore: true */ cwd, "..", "..", ...segs),
    ];
    const target = candidates.find((p) => fs.existsSync(p));
    if (!target) {
      throw new Error(\`Agent 黑箱引擎未找到（已检查：\${candidates.join(", ")}）\`);
    }
    const req = createRequire(path.join(/* turbopackIgnore: true */ cwd, "package.json"));
    const mod = req(/* turbopackIgnore: true */ target) as { default?: EngineMap } & EngineMap;
    g.__weaviAgentEngine = (mod.default || mod) as EngineMap;
  }
  return g.__weaviAgentEngine[name] || {};
}
`,
  );

  for (const modName of MODULES) {
    const srcPath = path.join(AGENT_DIR, `${modName}.ts`);
    const origSrc = fs.readFileSync(srcPath, "utf8");
    const typeNames = Array.from(new Set(Array.from(origSrc.matchAll(/^\s*export\s+(?:type|interface)\s+([A-Za-z_$][A-Za-z0-9_$]*)/gm), (m) => m[1])));
    const exportsObj = engine[modName] || {};
    const keys = Object.keys(exportsObj).filter((k) => k !== "__esModule" && k !== "default" && /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(k));
    const lines = [
      `// Sealed Agent Blackbox Stub (runtime loads V8 bytecode .jsc)`,
      `/* eslint-disable @typescript-eslint/no-explicit-any */`,
      `import { loadBlackboxModule } from "./_blackbox";`,
      `const _m = loadBlackboxModule(${JSON.stringify(modName)}) as Record<string, any>;`,
      ...typeNames.map((t) => `export type ${t} = any;`),
      ...keys.map((k) => `export const ${k}: any = _m[${JSON.stringify(k)}];`),
      "",
    ];
    fs.writeFileSync(srcPath, lines.join("\n"));
  }
  console.log(`[agent-blackbox] 已封箱 ${MODULES.length} 个模块，源码已从 packages/core/src/agent/ 移除。`);
}
