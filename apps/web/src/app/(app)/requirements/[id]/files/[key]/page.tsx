import { notFound } from "next/navigation";
import { getSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { PageContext } from "@/components/layout/PageContext";
import { WorkHeader } from "@/components/layout/WorkHeader";
import { requirementSection, requirementSections } from "@pm-collab/core/requirements/sections";
import { requirementFlow } from "@pm-collab/core/requirements/flow";
import { isReqSectionKey } from "@pm-collab/core/shared/req-sections-shared";
import { reqCodeOf } from "@pm-collab/core/shared/codes";
import { RequirementSectionPage } from "@/components/requirements/RequirementSectionPage";
import { RequirementDocs } from "@/components/requirements/RequirementFlow";

/** 11-29 需求资料的编辑页：需求文档 / 原型文件 / 测试用例 / 设计文件，记录版本号和修订日期 */
export default async function RequirementSectionRoute(props: { params: Promise<{ id: string; key: string }> }) {
  const { id, key } = await props.params;
  if (!isReqSectionKey(key)) notFound();
  const session = await getSession();
  if (!session) notFound();
  const [one, all] = await Promise.all([requirementSection(session, id, key), requirementSections(session, id)]);
  if (!one || !all) notFound();
  const project = one.requirement.projectId ? await prisma.project.findUnique({ where: { id: one.requirement.projectId }, select: { id: true, name: true, iconUrl: true } }) : null;
  const code = reqCodeOf(one.requirement);
  const flow = key === "doc" && !one.doc ? await requirementFlow(session, id) : null;
  const poolHref = project ? `/projects/${project.id}/requirements` : "/requirements";
  return (
    <div className="nv-page-flush">
      <PageContext
        scope={project ? "project" : "global"}
        projectId={project?.id}
        crumbs={[...(project ? [{ label: project.name, href: `/projects/${project.id}` }] : []), { label: "需求池", href: poolHref }, { label: code, href: `/requirements/${id}` }, { label: one.section.label }]}
      />
      <WorkHeader
        crumbs={[
          ...(project ? [{ label: project.name, href: `/projects/${project.id}`, project: { name: project.name, iconUrl: project.iconUrl } }] : []),
          { label: "需求池", href: poolHref, icon: "inbox" as const },
          { label: code, href: `/requirements/${id}` },
          { label: one.section.label },
        ]}
      />
      <RequirementSectionPage
        data={{ requirement: { id, code, title: one.requirement.title, projectId: one.requirement.projectId }, section: one.section, versions: one.versions, preview: one.preview, tabs: all.sections, doc: one.doc, canEdit: one.canEdit, canEditDocs: one.canEditDocs }}
        docEmpty={flow ? <RequirementDocs id={id} flow={flow} canEdit={one.canEdit} /> : null}
      />
    </div>
  );
}
