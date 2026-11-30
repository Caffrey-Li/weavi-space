"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Bell, X } from "lucide-react";

type N = { id: string; title: string; body: string | null; href: string | null; readAt: string | null; createdAt: string };

function ago(iso: string) {
  const m = Math.floor((Date.now() - new Date(iso).getTime()) / 60000);
  if (m < 1) return "刚刚";
  if (m < 60) return `${m} 分钟前`;
  if (m < 1440) return `${Math.floor(m / 60)} 小时前`;
  return `${Math.floor(m / 1440)} 天前`;
}

/** 11-29：右上角主动提示。记住「已经提示到哪个时间」，多个标签页只由先查到的那个弹，页面在后台时不弹、回到前台再补 */
const SEEN_KEY = "pm-notify-seen";
const POLL_MS = 30_000;
const TOAST_MS = 10_000;

async function mark(body: object) {
  await fetch("/api/notifications", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
}

/**
 * 顶栏铃铛：未读数（30 秒刷新）+ 最近 8 条（全部 / 未读，每条显示已读状态，可单条标为已读 / 未读）；
 * 新通知在右上角弹出提示（10 秒后自动收起，点开即标为已读）。全部在「消息通知」页
 */
export function NotificationBell() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<"all" | "unread">("all");
  const [unread, setUnread] = useState(0);
  const [items, setItems] = useState<N[] | null>(null);
  const [toasts, setToasts] = useState<N[]>([]);
  const ref = useRef<HTMLDivElement>(null);
  const loadList = useCallback(async (which: "all" | "unread") => {
    const r = await fetch(`/api/notifications?size=8${which === "unread" ? "&unread=1" : ""}`, { cache: "no-store" }).catch(() => null);
    if (!r?.ok) return;
    const d = await r.json();
    setUnread(d.unread || 0);
    setItems(d.items);
  }, []);

  const poll = useCallback(async () => {
    if (document.visibilityState !== "visible") return;
    let seen = "";
    try {
      seen = localStorage.getItem(SEEN_KEY) || "";
    } catch {}
    if (!seen || Number.isNaN(new Date(seen).getTime())) seen = new Date().toISOString();
    const r = await fetch(`/api/notifications?since=${encodeURIComponent(seen)}`, { cache: "no-store" }).catch(() => null);
    if (!r?.ok) return;
    const d = (await r.json()) as { items: N[]; unread: number; now: string };
    setUnread(d.unread || 0);
    // 等待期间别的标签页已经弹过的，这里不再弹
    let cur = seen;
    try {
      const now = localStorage.getItem(SEEN_KEY);
      if (now && now > cur) cur = now;
      localStorage.setItem(SEEN_KEY, d.now > cur ? d.now : cur);
    } catch {}
    const fresh = d.items.filter((n) => n.createdAt > cur);
    if (fresh.length) setToasts((t) => [...fresh.slice(0, 3).reverse(), ...t].filter((x, i, a) => a.findIndex((y) => y.id === x.id) === i).slice(0, 3));
  }, []);

  useEffect(() => {
    void poll();
    const t = setInterval(() => void poll(), POLL_MS);
    const onVis = () => document.visibilityState === "visible" && void poll();
    document.addEventListener("visibilitychange", onVis);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [poll]);

  // 提示自动收起
  useEffect(() => {
    if (!toasts.length) return;
    const t = setTimeout(() => setToasts((x) => x.slice(0, -1)), TOAST_MS);
    return () => clearTimeout(t);
  }, [toasts]);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);

  useEffect(() => {
    if (open) void loadList(tab);
  }, [open, tab, loadList]);

  async function readAll() {
    await mark({ all: true });
    void loadList(tab);
  }
  async function toggle(n: N) {
    await mark(n.readAt ? { ids: [n.id], unread: true } : { ids: [n.id] });
    void loadList(tab);
  }
  async function readOne(n: N) {
    if (!n.readAt) await mark({ ids: [n.id] });
    setOpen(false);
    setUnread((u) => Math.max(0, u - (n.readAt ? 0 : 1)));
  }
  async function openToast(n: N) {
    setToasts((t) => t.filter((x) => x.id !== n.id));
    await mark({ ids: [n.id] });
    setUnread((u) => Math.max(0, u - 1));
    router.push(n.href || "/notifications");
  }

  return (
    <div className="nv-help-wrap" ref={ref}>
      <button
        type="button"
        className="icon-button nv-help-btn nv-bell"
        aria-label={unread ? `消息通知，${unread} 条未读` : "消息通知"}
        title="消息通知"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <Bell size={16} />
        {unread ? <span className="nv-bell-dot">{unread > 99 ? "99+" : unread}</span> : null}
      </button>
      {open ? (
        <div className="nv-bell-pop" role="dialog" aria-label="消息通知">
          <div className="nv-bell-head">
            <b>消息通知</b>
            <div className="nv-bell-tabs" role="group" aria-label="筛选">
              <button type="button" aria-pressed={tab === "all"} onClick={() => setTab("all")}>
                全部
              </button>
              <button type="button" aria-pressed={tab === "unread"} onClick={() => setTab("unread")}>
                未读{unread ? ` ${unread > 99 ? "99+" : unread}` : ""}
              </button>
            </div>
            {unread ? (
              <button type="button" className="text-link" onClick={() => void readAll()}>
                全部已读
              </button>
            ) : null}
          </div>
          {items === null ? <p className="nv-bell-empty">正在读取…</p> : null}
          {items?.length === 0 ? <p className="nv-bell-empty">{tab === "unread" ? "没有未读通知。" : "还没有通知。"}</p> : null}
          <ul>
            {(items || []).map((n) => (
              <li key={n.id} className={n.readAt ? "is-read" : "is-unread"}>
                <Link href={n.href || "/notifications"} onClick={() => void readOne(n)}>
                  <span className="nv-bell-title">{n.title}</span>
                  {n.body ? <span className="nv-bell-body">{n.body}</span> : null}
                  <span className="nv-bell-time">
                    <span className={`nv-bell-state${n.readAt ? "" : " is-unread"}`}>{n.readAt ? "已读" : "未读"}</span>
                    {ago(n.createdAt)}
                  </span>
                </Link>
                <button type="button" className="nv-bell-toggle" onClick={() => void toggle(n)}>
                  {n.readAt ? "标为未读" : "标为已读"}
                </button>
              </li>
            ))}
          </ul>
          <Link href="/notifications" className="nv-bell-all" onClick={() => setOpen(false)}>
            查看全部
          </Link>
        </div>
      ) : null}
      {toasts.length && !open ? (
        <div className="nv-ntoasts" aria-live="polite">
          {toasts.map((n) => (
            <div key={n.id} className="nv-ntoast" role="status">
              <span className="nv-ntoast-icon" aria-hidden="true">
                <Bell size={14} />
              </span>
              <button type="button" className="nv-ntoast-main" onClick={() => void openToast(n)}>
                <span className="nv-ntoast-title">{n.title}</span>
                {n.body ? <span className="nv-ntoast-body">{n.body}</span> : null}
                <span className="nv-ntoast-time">{ago(n.createdAt)} · 点击查看</span>
              </button>
              <button type="button" className="nv-ntoast-x" aria-label="关闭提示" onClick={() => setToasts((t) => t.filter((x) => x.id !== n.id))}>
                <X size={14} />
              </button>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}
