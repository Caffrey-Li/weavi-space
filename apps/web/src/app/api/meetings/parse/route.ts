import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { parseDraft } from "@pm-collab/core/meetings/service";

export const maxDuration = 600;

/** 新建需求页：录音 / 纪要文档（multipart file）或飞书妙记（JSON url）立即取文字并整理成原始需求，不保存 */
export async function POST(req: Request) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "未登录" }, { status: 401 });
  let r;
  if ((req.headers.get("content-type") || "").includes("application/json")) {
    const b = (await req.json().catch(() => ({}))) as { url?: string };
    r = await parseDraft(session, { url: String(b.url || "") });
  } else {
    const form = await req.formData().catch(() => null);
    const v = form?.get("file");
    const file = v && typeof v !== "string" ? { name: v.name, mime: (v.type || "").toLowerCase(), data: Buffer.from(await v.arrayBuffer()) } : null;
    r = await parseDraft(session, { file });
  }
  return NextResponse.json(r.body, r.init);
}
