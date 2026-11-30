import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { WorkHeader } from "@/components/layout/WorkHeader";
import { GitConnectionsPanel } from "@/components/git/GitConnectionsPanel";

export const dynamic = "force-dynamic";

/** 系统设置 · 代码仓库（T44，Figma 90A）：GitLab 连接（gitlab.com / 自建） */
export default async function GitSettingsPage() {
  const session = await getSession();
  if (!session) redirect("/api/auth/logout?next=/login");
  return (
    <div className="nv-page-flush">
      <WorkHeader crumbs={[{ label: "代码仓库", icon: "git" }]} />
      <div className="nv-page-body">
        <div className="nv-set">
          <header className="nv-set-title">
            <h1>代码仓库</h1>
            <p>连接 GitLab 后，在项目概览里绑定仓库；分支名、提交说明里写需求编号（R1042）或任务编号（T1562）即自动关联。</p>
          </header>
          <GitConnectionsPanel />
        </div>
      </div>
    </div>
  );
}
