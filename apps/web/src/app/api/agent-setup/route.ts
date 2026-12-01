import { AGENT_SETUP_SCRIPT } from "@pm-collab/core/agent-connect/setup-script";

export const dynamic = "force-static";

/** 11-30 本机 Agent「一键写入」脚本：公开、不含密钥（令牌由用户本机命令行传入） */
export function GET() {
  return new Response(AGENT_SETUP_SCRIPT, { headers: { "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "public, max-age=300" } });
}
