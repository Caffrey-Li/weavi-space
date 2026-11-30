import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { settingsGET } from "@pm-collab/core/ai/credentials";
import { enterpriseAdminOf } from "@pm-collab/core/shared/enterprise-admin";
import { WorkHeader } from "@/components/layout/WorkHeader";
import { ModelManagement } from "@/components/settings/ModelManagement";

export const dynamic = "force-dynamic";

/**
 * 系统 · 企业模型（11-29 从「设置 · 个人 · 模型管理」拆出）：企业模型卡片、复制到其他企业；只给系统超管和企业超管。
 * 11-29（八）成员 token 定额、小围动手预算拆到 /system/quotas。
 */
export default async function EnterpriseModelsPage(props: { searchParams: Promise<{ enterprise?: string; tab?: string }> }) {
  const session = await getSession();
  if (!session) redirect("/api/auth/logout?next=/login");
  if (session.globalRole !== "admin" && !(await enterpriseAdminOf(session.id))) redirect("/settings/models");
  const { enterprise, tab } = await props.searchParams;
  // 旧链接 ?tab=quota / budget：跳到「系统 · 成员定额」
  if (tab && /^(quotas?|budget|agent-budget)$/.test(tab)) redirect(`/system/quotas${enterprise ? `?enterprise=${encodeURIComponent(enterprise)}` : ""}`);
  const r = await settingsGET(session, enterprise ?? null, { members: false });
  return (
    <div className="nv-page-flush">
      <WorkHeader crumbs={[{ label: "企业模型", icon: "sparkles" }]} />
      <div className="nv-page-body">
        <ModelManagement scope="enterprise" initial={r.body as Parameters<typeof ModelManagement>[0]["initial"]} />
      </div>
    </div>
  );
}
