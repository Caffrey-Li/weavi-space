/* eslint-disable @next/next/no-img-element */
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, ArrowUpRight, Boxes, Globe, Lock, Settings2 } from "lucide-react";
import { getSession } from "@/lib/auth";
import { loadProductSite } from "@pm-collab/core/products/site-page-query";
import { buildProductTree, productStatus, productTone, type ProductTreeNode, type ProductNodeRow } from "@/lib/products";
import { ENV_NETWORKS, parseEnvs } from "@/lib/product-envs";
import { ProductGlyph, SoftProjectIcon } from "@/components/products/ProductGlyph";
import { Avatar } from "@/components/ui/Avatar";
import { BrandMark, BRAND_NAME } from "@/components/ui/BrandLogo";
import { fmtDate } from "@/lib/utils";
import "./product-site.css";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function generateMetadata(props: Params): Promise<Metadata> {
  const { id } = await props.params;
  const session = await getSession();
  const data = session ? await loadProductSite(session, id) : null;
  return { title: data ? `${data.product.name} · 产品介绍` : "产品介绍", robots: { index: false, follow: false } };
}

type Node = ProductTreeNode<ProductNodeRow>;

/** 一个顶层菜单下的所有功能模块（嵌套菜单拍平，模块名前带上中间菜单） */
function modulesOf(node: Node): { node: Node; trail: string }[] {
  if (node.type === "module") return [{ node, trail: "" }];
  const out: { node: Node; trail: string }[] = [];
  for (const c of node.children) {
    if (c.type === "module") out.push({ node: c, trail: "" });
    else if (c.type === "menu") for (const m of modulesOf(c)) out.push({ node: m.node, trail: m.trail ? `${c.name} › ${m.trail}` : c.name });
  }
  return out;
}

/**
 * 产品展示站：每个产品一页完整的介绍站，不带系统侧栏和页头。
 * 内容全部来自产品详情里维护的资料（产品介绍、功能结构、架构展示、产品环境、关联项目），这里只读。
 * 需要登录，看不到的产品按不存在处理。
 */
export default async function ProductSitePage(props: Params) {
  const { id } = await props.params;
  const session = await getSession();
  if (!session) notFound();
  const data = await loadProductSite(session, id);
  if (!data) notFound();
  const { product, projects, reqCount, canManage } = data;

  const tone = productTone(product.code, product.status);
  const st = productStatus(product.status);
  const tree = buildProductTree(product.nodes) as Node[];
  const count = (t: string) => product.nodes.filter((n) => n.type === t).length;
  const envs = parseEnvs(product.environments).filter((e) => e.urls.length);
  const introHtml = product.intro?.html?.trim() || "";
  const archs = product.architectures;

  const sections = [
    { id: "intro", label: "产品介绍", show: Boolean(introHtml || product.description) },
    { id: "features", label: "功能全景", show: tree.length > 0 },
    { id: "arch", label: "产品架构", show: archs.length > 0 },
    { id: "env", label: "访问地址", show: envs.length > 0 },
    { id: "projects", label: "相关项目", show: projects.length > 0 },
  ].filter((s) => s.show);

  return (
    <div className="pv-site" style={{ "--pv-tone": tone } as React.CSSProperties}>
      <header className="pv-nav">
        <div className="pv-wrap pv-nav-inner">
          <a href="#top" className="pv-nav-brand">
            <ProductGlyph code={product.code} status={product.status} size={28} />
            <span>{product.name}</span>
          </a>
          <nav className="pv-nav-links" aria-label="页面导航">
            {sections.map((s) => (
              <a key={s.id} href={`#${s.id}`}>
                {s.label}
              </a>
            ))}
          </nav>
          <div className="pv-nav-acts">
            <Link href="/products" className="pv-nav-back">
              <ArrowLeft size={14} aria-hidden="true" />
              全部产品
            </Link>
            {canManage ? (
              <Link href={`/products/${product.id}`} className="pv-btn is-ghost">
                <Settings2 size={14} aria-hidden="true" />
                编辑资料
              </Link>
            ) : null}
          </div>
        </div>
      </header>

      <section id="top" className="pv-hero">
        <div className="pv-hero-bg" aria-hidden="true" />
        <div className="pv-wrap pv-hero-inner">
          <div className="pv-hero-text">
            <div className="pv-hero-kicker">
              <span className="pv-code">{product.code}</span>
              <span className={`nv-tag ${st.tone || "is-neutral"}`}>
                <i />
                {st.label}
              </span>
            </div>
            <h1>{product.name}</h1>
            <p className="pv-hero-lead">{product.description || "这个产品还没有一句话简介。"}</p>
            <div className="pv-hero-cta">
              {sections[0] ? (
                <a href={`#${sections[0].id}`} className="pv-btn is-primary">
                  了解产品
                </a>
              ) : null}
              {envs[0]?.urls[0] ? (
                <a href={envs[0].urls[0].url} target="_blank" rel="noopener noreferrer" className="pv-btn is-ghost">
                  <Globe size={14} aria-hidden="true" />
                  打开{envs[0].name}环境
                  <ArrowUpRight size={14} aria-hidden="true" />
                </a>
              ) : null}
            </div>
            {product.owner ? (
              <p className="pv-hero-owner">
                <Avatar name={product.owner.name} src={product.owner.avatarUrl} size={22} />
                产品负责人 {product.owner.name}
              </p>
            ) : null}
          </div>
          <div className="pv-hero-visual" aria-hidden={archs[0] ? undefined : true}>
            {archs[0] ? (
              <img src={`/api/attachments/${archs[0].imageId}`} alt={archs[0].name} />
            ) : (
              <div className="pv-hero-glyph">
                <ProductGlyph code={product.code} status={product.status} size={120} />
              </div>
            )}
          </div>
        </div>
        <div className="pv-wrap">
          <dl className="pv-stats">
            <div>
              <dd>{count("menu")}</dd>
              <dt>菜单</dt>
            </div>
            <div>
              <dd>{count("module")}</dd>
              <dt>功能模块</dt>
            </div>
            <div>
              <dd>{count("feature")}</dd>
              <dt>功能点</dt>
            </div>
            <div>
              <dd>{reqCount}</dd>
              <dt>需求</dt>
            </div>
            <div>
              <dd>{projects.length}</dd>
              <dt>相关项目</dt>
            </div>
          </dl>
        </div>
      </section>

      {introHtml || product.description ? (
        <section id="intro" className="pv-section">
          <div className="pv-wrap pv-narrow">
            <p className="pv-eyebrow">产品介绍</p>
            <h2>{product.name}是什么</h2>
            {introHtml ? <div className="doc-content pv-prose" dangerouslySetInnerHTML={{ __html: introHtml }} /> : <p className="pv-prose">{product.description}</p>}
            {product.intro?.updatedAt ? <p className="pv-muted">介绍更新于 {fmtDate(product.intro.updatedAt)}</p> : null}
          </div>
        </section>
      ) : null}

      {tree.length ? (
        <section id="features" className="pv-section is-alt">
          <div className="pv-wrap">
            <p className="pv-eyebrow">功能全景</p>
            <h2>能做什么</h2>
            <div className="pv-feature-groups">
              {tree.map((top) => {
                const mods = modulesOf(top);
                return (
                  <article key={top.id} className="pv-fgroup">
                    <header>
                      <span className="pv-fgroup-icon" aria-hidden="true">
                        <Boxes size={18} />
                      </span>
                      <div>
                        <h3>{top.name}</h3>
                        {top.description ? <p>{top.description}</p> : null}
                      </div>
                    </header>
                    {mods.length ? (
                      <ul className="pv-modules">
                        {mods.map(({ node: m, trail }) => (
                          <li key={m.id}>
                            <p className="pv-module-name">
                              {trail ? <span className="pv-muted">{trail} › </span> : null}
                              {m.name}
                            </p>
                            {m.description ? <p className="pv-module-desc">{m.description}</p> : null}
                            {m.children.length ? (
                              <p className="pv-chips">
                                {m.children.map((f) => (
                                  <span key={f.id} title={f.description || undefined}>
                                    {f.name}
                                  </span>
                                ))}
                              </p>
                            ) : null}
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="pv-muted">还没有整理功能模块</p>
                    )}
                  </article>
                );
              })}
            </div>
          </div>
        </section>
      ) : null}

      {archs.length ? (
        <section id="arch" className="pv-section">
          <div className="pv-wrap">
            <p className="pv-eyebrow">产品架构</p>
            <h2>怎么搭起来的</h2>
            <div className="pv-arch-grid">
              {archs.map((a) => (
                <figure key={a.id} className="pv-arch">
                  <a href={`/api/attachments/${a.imageId}`} target="_blank" rel="noopener noreferrer">
                    <img src={`/api/attachments/${a.imageId}`} alt={a.name} loading="lazy" />
                  </a>
                  <figcaption>{a.name}</figcaption>
                </figure>
              ))}
            </div>
          </div>
        </section>
      ) : null}

      {envs.length ? (
        <section id="env" className="pv-section is-alt">
          <div className="pv-wrap">
            <p className="pv-eyebrow">访问地址</p>
            <h2>在哪里用</h2>
            <div className="pv-env-grid">
              {envs.map((e) => (
                <article key={e.name} className="pv-env">
                  <h3>{e.name}</h3>
                  <ul>
                    {e.urls.map((u, i) => {
                      const net = ENV_NETWORKS.find((x) => x.key === u.network);
                      return (
                        <li key={i}>
                          <a href={u.url} target="_blank" rel="noopener noreferrer">
                            <span className="pv-env-label">
                              {u.network === "internal" ? <Lock size={13} aria-hidden="true" /> : <Globe size={13} aria-hidden="true" />}
                              {u.label}
                              {net ? <span className={`nv-tag ${net.tone}`}>{net.label}</span> : null}
                            </span>
                            <span className="pv-env-url">{u.url}</span>
                            {u.note ? <span className="pv-muted">{u.note}</span> : null}
                          </a>
                        </li>
                      );
                    })}
                  </ul>
                </article>
              ))}
            </div>
          </div>
        </section>
      ) : null}

      {projects.length ? (
        <section id="projects" className="pv-section">
          <div className="pv-wrap">
            <p className="pv-eyebrow">相关项目</p>
            <h2>正在推进的项目</h2>
            <div className="pv-project-grid">
              {projects.map((pr) => (
                <Link key={pr.id} href={`/projects/${pr.id}`} className="pv-project">
                  <SoftProjectIcon name={pr.name} src={pr.iconUrl} size={32} />
                  <span className="min-w-0">
                    <span className="pv-project-name">{pr.name}</span>
                    <span className="pv-muted">{pr.description || pr.key}</span>
                  </span>
                  <ArrowUpRight size={14} aria-hidden="true" />
                </Link>
              ))}
            </div>
          </div>
        </section>
      ) : null}

      {sections.length === 0 ? (
        <section className="pv-section">
          <div className="pv-wrap pv-narrow pv-empty">
            <h2>展示站还是空的</h2>
            <p>在产品详情里填写产品介绍、功能结构、架构图和环境地址后，这里会自动生成介绍页面。</p>
            {canManage ? (
              <Link href={`/products/${product.id}`} className="pv-btn is-primary">
                去填写资料
              </Link>
            ) : null}
          </div>
        </section>
      ) : null}

      <footer className="pv-footer">
        <div className="pv-wrap pv-footer-inner">
          <span className="pv-footer-brand">
            <BrandMark size={20} />
            {BRAND_NAME} · 产品资料由 {product.owner?.name || "产品团队"} 维护
          </span>
          <span className="pv-muted">内部资料，仅登录后可见</span>
        </div>
      </footer>
    </div>
  );
}
