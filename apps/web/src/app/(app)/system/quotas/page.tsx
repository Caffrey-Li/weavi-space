import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { settingsGET } from "@pm-collab/core/ai/credentials";
import { enterpriseAdminOf } from "@pm-collab/core/shared/enterprise-admin";
import { WorkHeader } from "@/components/layout/WorkHeader";
import { MemberQuotas } from "@/components/settings/MemberQuotas";

export const dynamic = "force-dynamic";

/** 系统 · 成员定额（11-29 八，从企业模型页拆出）：企业默认 token 定额、成员单独 / 批量设置、小围动手预算；只给系统超管和企业超管 */
export default async function MemberQuotasPage(props: { searchParams: Promise<{ enterprise?: string }> }) {
  const session = await getSession();
  if (!session) redirect("/api/auth/logout?next=/login");
  if (session.globalRole !== "admin" && !(await enterpriseAdminOf(session.id))) redirect("/settings/models");
  const { enterprise } = await props.searchParams;
  const r = await settingsGET(session, enterprise ?? null);
  return (
    <div className="nv-page-flush">
      <WorkHeader crumbs={[{ label: "成员定额", icon: "sparkles" }]} />
      <div className="nv-page-body">
        <MemberQuotas initial={r.body as Parameters<typeof MemberQuotas>[0]["initial"]} />
      </div>
    </div>
  );
}
