import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { enterpriseAdminOf } from "@pm-collab/core/shared/enterprise-admin";
import { WorkHeader } from "@/components/layout/WorkHeader";
import { AiImageForm } from "@/components/settings/AiImageForm";

export const dynamic = "force-dynamic";

/** 系统设置 · AI 生图（Figma 41）：OpenAI 兼容的图片生成接口，API Key 加密保存 */
export default async function AiImagePage() {
  const session = await getSession();
  if (!session) redirect("/api/auth/logout?next=/login");
  if (session.globalRole !== "admin" && !(await enterpriseAdminOf(session.id))) redirect("/system/general");
  return (
    <div className="nv-page-flush">
      <WorkHeader crumbs={[{ label: "AI 生图", icon: "sparkles" }]} />
      <div className="nv-page-body">
        <div className="nv-set nv-ftab">
          <header className="nv-set-title">
            <h1>AI 生图</h1>
            <p>配置后，项目编辑时可用「AI 生成」背景图和图标，按张计费。</p>
          </header>
          <AiImageForm />
        </div>
      </div>
    </div>
  );
}
