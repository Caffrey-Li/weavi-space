import Link from "next/link";
import { ChevronRight, FileText, LayoutGrid, ListChecks, Lock, Palette } from "lucide-react";
import { REQ_SECTION_KEYS, REQ_SECTION_LABEL, type ReqSection, type ReqSectionKey } from "@pm-collab/core/shared/req-sections-shared";

export const SECTION_ICON: Record<ReqSectionKey, React.ReactNode> = {
  doc: <FileText size={15} aria-hidden="true" />,
  prototype: <LayoutGrid size={15} aria-hidden="true" />,
  cases: <ListChecks size={15} aria-hidden="true" />,
  design: <Palette size={15} aria-hidden="true" />,
};

const EMPTY: Record<ReqSectionKey, string> = {
  doc: "转化或关联一篇文档",
  prototype: "上传原型或贴地址",
  cases: "按需求文档生成",
  design: "上传设计稿或贴地址",
};

/**
 * 11-29 原始需求下面的四类资料：需求文档 / 原型文件 / 测试用例 / 设计文件。
 * 每块显示当前版本和修订日期，点开进各自的编辑页；测试用例要先有需求文档。preview：新建页上先占位。
 */
export function RequirementSections({ sections, preview }: { sections?: ReqSection[]; preview?: boolean }) {
  return (
    <section className="nv-rsec" aria-labelledby="rq-rsec-title">
      <div className="nv-ra-head">
        <h2 id="rq-rsec-title">需求资料</h2>
        <span className="nv-flow-meta">{preview ? "创建后逐个编辑，记录版本号和修订日期；测试用例要先有需求文档" : "每类资料单独编辑，记录版本号和修订日期；测试用例要先有需求文档"}</span>
      </div>
      <ul className="nv-rsec-grid">
        {REQ_SECTION_KEYS.map((key) => {
          const s = sections?.find((x) => x.key === key) || null;
          const blocked = preview ? "创建需求后可用" : s?.blocked || null;
          const body = (
            <>
              <span className="nv-rsec-ic" data-kind={key}>
                {SECTION_ICON[key]}
              </span>
              <span className="nv-rsec-tx">
                <span className="nv-rsec-hd">
                  <b>{REQ_SECTION_LABEL[key]}</b>
                  {s?.current ? <span className="nv-rsec-ver">v{s.current.version}</span> : null}
                </span>
                {s?.current ? (
                  <small suppressHydrationWarning>
                    修订 {s.current.at.slice(0, 10)}
                    {s.current.by && s.current.by !== "—" ? ` · ${s.current.by}` : ""}
                    {s.count > 1 ? ` · 共 ${s.count} 版` : ""}
                  </small>
                ) : (
                  <small className={blocked ? "is-lock" : ""}>
                    {blocked ? (
                      <>
                        <Lock size={11} aria-hidden="true" />
                        {blocked}
                      </>
                    ) : (
                      `还没有 · ${EMPTY[key]}`
                    )}
                  </small>
                )}
                {s?.badge ? <em>{s.badge}</em> : null}
              </span>
              {!preview && s ? <ChevronRight size={15} className="nv-rsec-go" aria-hidden="true" /> : null}
            </>
          );
          return (
            <li key={key}>
              {preview || !s ? (
                <div className="nv-rsec-item is-off">{body}</div>
              ) : (
                <Link href={s.pageHref} className={`nv-rsec-item${s.current ? " has" : ""}${s.blocked && !s.current ? " is-off" : ""}`} title={`打开${REQ_SECTION_LABEL[key]}的编辑页`}>
                  {body}
                </Link>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
