import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { settingsGET } from "@pm-collab/core/ai/credentials";
import { WorkHeader } from "@/components/layout/WorkHeader";
import { ModelManagement } from "@/components/settings/ModelManagement";

export const dynamic = "force-dynamic";

/** 设置 · AI 能力 · 我的模型：只有自己的模型；企业模型在 /system/models，成员定额、动手预算在 /system/quotas */
export default async function ModelsPage(props: { searchParams: Promise<{ enterprise?: string }> }) {
  const session = await getSession();
  if (!session) redirect("/api/auth/logout?next=/login");
  const { enterprise } = await props.searchParams;
  // 旧链接 /settings/models?enterprise=… 是企业模型，跳到「系统 · 企业模型」（没权限的人在那里会被送回本页）
  if (enterprise !== undefined) redirect(`/system/models?enterprise=${encodeURIComponent(enterprise)}`);
  const r = await settingsGET(session, null, { members: false });
  return (
    <div className="nv-page-flush">
      <WorkHeader crumbs={[{ label: "我的模型", icon: "sparkles" }]} />
      <div className="nv-page-body">
        <ModelManagement initial={r.body as Parameters<typeof ModelManagement>[0]["initial"]} />
      </div>
    </div>
  );
}
