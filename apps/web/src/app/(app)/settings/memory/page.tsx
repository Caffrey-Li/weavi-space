import { WorkHeader } from "@/components/layout/WorkHeader";
import { AgentMemories } from "@/components/settings/AgentMemories";

export const dynamic = "force-dynamic";

/** 设置 · AI 能力 · 小围记忆：维护个人 / 项目 / 企业分层工作说明与长期记忆 */
export default function AgentMemoryPage() {
  return (
    <div className="nv-page-flush">
      <WorkHeader crumbs={[{ label: "小围记忆", icon: "book" }]} />
      <div className="nv-page-body">
        <AgentMemories />
      </div>
    </div>
  );
}
