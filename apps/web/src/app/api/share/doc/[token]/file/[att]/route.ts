import { NextResponse } from "next/server";
import { sharedDocFile } from "@pm-collab/core/share/doc";

export const dynamic = "force-dynamic";

/** 文档分享页的配图（不需要登录）：只给被分享页面正文里出现的位图，链接失效后一起失效 */
export async function GET(_req: Request, ctx: { params: Promise<{ token: string; att: string }> }) {
  const { token, att } = await ctx.params;
  const f = await sharedDocFile(token, att);
  if (!f) return NextResponse.json({ error: "图片不存在" }, { status: 404 });
  return new NextResponse(new Uint8Array(f.data), {
    status: 200,
    headers: {
      "Content-Type": f.mime,
      "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(f.name)}`,
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
      // 链接可能被作废，不做长期缓存
      "Cache-Control": "private, max-age=300",
      "Referrer-Policy": "no-referrer",
    },
  });
}
