import { redirect } from "next/navigation";
import { PoolView, type PoolSearch } from "@/components/views/PoolView";

/**
 * 跨项目的需求结果页。11-26 起去掉了公共需求池入口（需求池只在各项目里）：
 * 直接打开 /requirements（不带任何条件）跳到项目列表；带条件的链接（全局搜索 ?q=、产品 ?product= / ?productNode=、
 * 进展总览 ?stage=）仍在这里显示结果。选了具体项目（含旧链接 ?project=）跳到该项目需求池；旧的 ?mine=1 跳到「我的待办」。
 */
export default async function RequirementsPoolPage(props: { searchParams: Promise<PoolSearch & { mine?: string }> }) {
  const searchParams = await props.searchParams;
  const { project, mine, ...rest } = searchParams;
  const qs = () => {
    const sp = new URLSearchParams(Object.entries(rest).filter(([, v]) => v) as [string, string][]);
    const s = sp.toString();
    return s ? `?${s}` : "";
  };
  if (mine === "1") redirect(`/my/requirements${qs()}`);
  if (!project && !Object.values(rest).some(Boolean)) redirect("/projects");
  if (project && project !== "__none__") redirect(`/projects/${encodeURIComponent(project)}/requirements${qs()}`);
  return <PoolView searchParams={{ ...rest, project }} />;
}
