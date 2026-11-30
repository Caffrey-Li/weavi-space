import Link from "next/link";
import { parseEnvs } from "@/lib/product-envs";
import { Globe, Info, Settings2 } from "lucide-react";
import { canManageProducts, loadProductList } from "@pm-collab/core/products/list-page-query";
import { getSession } from "@/lib/auth";
import { WorkHeader } from "@/components/layout/WorkHeader";
import { Avatar } from "@/components/ui/Avatar";
import { NewProductButton } from "@/components/products/ProductForm";
import { ProductRowMenu } from "@/components/products/ProductActions";
import { ProductFilters } from "@/components/products/ProductFilters";
import { ProductGlyph, SoftProjectIcon } from "@/components/products/ProductGlyph";
import { PRODUCT_STATUS, productStatus, productTone } from "@/lib/products";
import { htmlToText } from "@pm-collab/core/shared/title-gen-shared";
import { fmtUpdated } from "@/lib/utils";

const VIEWS = { all: "全部产品", mine: "我负责的", joined: "我参与的", archived: "已归档" } as const;

type Search = { new?: string; view?: string; q?: string; owner?: string; status?: string };

/** 产品列表：功能区（搜索、负责人、状态、新建产品）+ 大卡片（封面 = 第一张架构图或代表色、简介、功能结构数、负责人、关联项目），点卡片在新标签打开该产品的展示站，「管理」进产品详情 */
export default async function ProductsPage(props: { searchParams: Promise<Search> }) {
  const searchParams = await props.searchParams;
  const session = await getSession();
  const canManage = await canManageProducts(session);
  const view: keyof typeof VIEWS = searchParams.view === "mine" || searchParams.view === "joined" || searchParams.view === "archived" ? searchParams.view : "all";
  const q = searchParams.q?.trim() || "";
  const status = PRODUCT_STATUS.some((s) => s.key === searchParams.status) ? searchParams.status! : "";
  const owner = searchParams.owner || "";
  const { products, allProducts, owners } = await loadProductList(session, { canManage, view, q, status, owner });
  const filtered = Boolean(q || status || owner);

  return (
    <div className="nv-page-flush nv-prod-page">
      <WorkHeader
        crumbs={[{ label: "产品", href: "/products", icon: "box" }, ...(view === "all" ? [] : [{ label: VIEWS[view] }])]}
        count={products.length}
        actions={
          <>
            <ProductFilters owners={owners} />
            {canManage ? <NewProductButton autoOpen={searchParams.new === "1"} products={allProducts} /> : null}
          </>
        }
      />
      <div className="nv-prod-scroll">
        {products.length === 0 ? (
          <div className="empty-state">
            <p className="empty-title">{filtered ? "没有符合条件的产品" : view === "archived" ? "没有已归档的产品" : view === "joined" ? "还没有参与的产品" : "还没有产品"}</p>
            <p>
              {canManage && view === "all" && !filtered
                ? "产品用来维护各个系统的名称和功能结构（菜单 › 功能模块 › 功能点），需求和 Bug 可以挂到具体的功能模块上。点右上角「新建产品」开始。"
                : "产品是需求、Bug 和发版的归属维度。"}
            </p>
            {filtered ? (
              <Link href={view === "all" ? "/products" : `/products?view=${view}`} className="btn-secondary nv-head-btn">
                清除筛选
              </Link>
            ) : null}
          </div>
        ) : (
          <div className="nv-prod-cards" aria-label="产品列表">
            {products.map((p) => {
              const n = (t: string) => p.nodes.filter((x) => x.type === t).length;
              const st = productStatus(p.status);
              const tone = productTone(p.code, p.status);
              const cover = p.architectures[0]?.imageId;
              const summary = (p.description || htmlToText(p.intro?.html || "")).replace(/\s+/g, " ").trim().slice(0, 120);
              return (
                <article key={p.id} className="nv-pcard" style={{ "--pc-tone": tone } as React.CSSProperties}>
                  <Link href={`/products/${p.id}/site`} target="_blank" className="nv-pcard-cover" aria-label={`打开「${p.name}」展示站`}>
                    {cover ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={`/api/attachments/${cover}`} alt="" loading="lazy" />
                    ) : (
                      <span className="nv-pcard-art" aria-hidden="true">
                        <ProductGlyph code={p.code} status={p.status} size={56} />
                        <span className="nv-pcard-art-code">{p.code}</span>
                      </span>
                    )}
                    <span className={`nv-tag nv-pcard-status ${st.tone || "is-neutral"}`}>
                      <i />
                      {st.label}
                    </span>
                  </Link>
                  <div className="nv-pcard-body">
                    <div className="nv-pcard-title">
                      <ProductGlyph code={p.code} status={p.status} size={24} />
                      <Link href={`/products/${p.id}/site`} target="_blank" className="nv-pcard-name">
                        {p.name}
                      </Link>
                      <span className="nv-prod-code">{p.code}</span>
                      <span className="nv-pcard-menu">
                        {canManage ? (
                          <ProductRowMenu
                            id={p.id}
                            name={p.name}
                            status={p.status}
                            linked={p._count.requirements}
                            initial={{ name: p.name, code: p.code, description: p.description || "", ownerId: p.ownerId || "", status: p.status, projectIds: p.projects.map((x) => x.id), environments: parseEnvs(p.environments) }}
                          />
                        ) : null}
                      </span>
                    </div>
                    <p className={summary ? "nv-pcard-desc" : "nv-pcard-desc is-empty"}>{summary || "还没有产品介绍"}</p>
                    <dl className="nv-pcard-stats">
                      <div><dt>菜单</dt><dd>{n("menu")}</dd></div>
                      <div><dt>模块</dt><dd>{n("module")}</dd></div>
                      <div><dt>功能点</dt><dd>{n("feature")}</dd></div>
                      <div><dt>需求</dt><dd>{p._count.requirements}</dd></div>
                    </dl>
                    <div className="nv-pcard-foot">
                      <span className="nv-pcard-owner">
                        {p.owner ? (
                          <>
                            <Avatar name={p.owner.name} src={p.owner.avatarUrl} size={20} />
                            {p.owner.name}
                          </>
                        ) : (
                          <span className="nv-prod-muted">未指定负责人</span>
                        )}
                      </span>
                      {p.projects.length ? (
                        <span className="nv-pcard-projects" title={p.projects.map((x) => x.name).join("、")}>
                          {p.projects.slice(0, 3).map((pr) => (
                            <SoftProjectIcon key={pr.id} name={pr.name} src={pr.iconUrl} />
                          ))}
                          <span className="nv-prod-sub">{p.projects.length} 个项目</span>
                        </span>
                      ) : null}
                      <span className="nv-pcard-time">{fmtUpdated(p.updatedAt)}</span>
                    </div>
                    <div className="nv-pcard-actions">
                      <Link href={`/products/${p.id}/site`} target="_blank" className="btn-primary nv-head-btn">
                        <Globe size={14} aria-hidden="true" />
                        访问展示站
                      </Link>
                      <Link href={`/products/${p.id}`} className="btn-secondary nv-head-btn">
                        <Settings2 size={14} aria-hidden="true" />
                        管理
                      </Link>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
        <p className="nv-prod-note">
          <Info size={14} aria-hidden="true" />
          产品是需求、Bug 和发版的归属维度。删除前需先解除关联项目；有历史需求的产品只能归档。
        </p>
      </div>
    </div>
  );
}
