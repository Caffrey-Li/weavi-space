/* eslint-disable @next/next/no-img-element */
import type { Metadata } from "next";
import Link from "next/link";
import { loadSharedDoc } from "@pm-collab/core/share/doc";
import { getSystemSettings } from "@pm-collab/core/shared/system-settings";
import { DocContent } from "@/components/docs/DocContent";
import { fmtDate } from "@/lib/utils";

export const dynamic = "force-dynamic";
// 链接里带令牌：不让搜索引擎收录，点外链时不带来源地址
export const metadata: Metadata = { title: "文档分享", robots: { index: false, follow: false }, referrer: "no-referrer" };

/** 11-29 文档只读分享页（不需要登录）：令牌无效、过期、作废、文档删除或归档都显示同一个提示 */
export default async function SharedDocPage(props: { params: Promise<{ token: string }>; searchParams: Promise<{ p?: string }> }) {
  const [{ token }, { p }] = await Promise.all([props.params, props.searchParams]);
  const [data, sys] = await Promise.all([loadSharedDoc(token, p || null), getSystemSettings()]);
  const brand = sys.name || "小围空间";
  if (!data) {
    return (
      <main className="wv-share-page">
        <div className="wv-share-gone">
          <h1>链接已失效</h1>
          <p>这个分享链接不存在、已过期或已被作废，请向分享给你的人要一个新链接。</p>
        </div>
      </main>
    );
  }
  const { root, page, children, project, expiresAt } = data;
  const base = `/share/doc/${token}`;
  return (
    <main className="wv-share-page wv-share-doc">
      <header className="wv-share-brand">
        <img src={sys.logo || "/brand/icon-64.png"} alt="" aria-hidden="true" />
        <span>
          {brand} · 文档分享{project ? ` · ${project}` : ""}
        </span>
        <em>只读{expiresAt ? ` · ${fmtDate(expiresAt)} 前有效` : ""}</em>
      </header>
      {children.length ? (
        <nav className="wv-share-doc-nav" aria-label="分享的文档">
          <Link href={base} aria-current={page.id === root.id ? "page" : undefined}>
            {root.title}
          </Link>
          {children.map((c) => (
            <Link key={c.id} href={`${base}?p=${encodeURIComponent(c.id)}`} aria-current={page.id === c.id ? "page" : undefined}>
              {c.title}
            </Link>
          ))}
        </nav>
      ) : null}
      <article className="wv-share-doc-body">
        <h1>{page.title}</h1>
        <p className="wv-share-doc-meta">
          第 {page.version} 版{page.publishedAt ? ` · ${fmtDate(page.publishedAt)} 发布` : ""}
        </p>
        <DocContent html={page.body} />
      </article>
      <footer className="wv-share-foot">由 {brand} 生成的只读页面，显示的是最新发布的版本</footer>
    </main>
  );
}
