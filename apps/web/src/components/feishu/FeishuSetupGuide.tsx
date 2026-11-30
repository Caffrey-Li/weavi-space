"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Check, Copy, ExternalLink } from "lucide-react";
import { Modal } from "@/components/ui/Modal";
import { useToast } from "@/components/ui/Toast";

/** 飞书开放平台 / 管理后台地址（外部跳转） */
export const FEISHU_CONSOLE = "https://open.feishu.cn/app";
export const FEISHU_ADMIN = "https://feishu.cn/admin";
/** 系统里填写飞书凭据的位置（系统级登录方式），带 edit=feishu 时直接打开飞书配置弹窗 */
export const FEISHU_SETTINGS = "/system/login?scope=&edit=feishu";

/** 服务端「没有配置飞书应用」的报错（feishu-api.ts / feishu-sync.ts） */
export function isFeishuSetupError(msg: unknown): boolean {
  return typeof msg === "string" && msg.includes("还没有配置飞书应用");
}

export type FeishuAppStatus = { ready: boolean; canConfigure: boolean };

/** 飞书应用是否可用（系统级）。读取失败按「可用」处理，交给接口报错兜底，不挡住操作。 */
export function useFeishuApp() {
  const [status, setStatus] = useState<FeishuAppStatus | null>(null);
  const refresh = useCallback(async () => {
    const r = await fetch("/api/feishu/app-status", { cache: "no-store" }).catch(() => null);
    const d = r && r.ok ? ((await r.json().catch(() => null)) as FeishuAppStatus | null) : null;
    const next = d ?? { ready: true, canConfigure: false };
    setStatus(next);
    return next;
  }, []);
  useEffect(() => {
    void refresh();
  }, [refresh]);
  return { status, refresh };
}

const SCOPES: { id: string; name: string; use: string }[] = [
  { id: "docx:document:readonly", name: "查看新版文档", use: "云文档" },
  { id: "wiki:wiki:readonly", name: "查看知识库", use: "云文档 · 知识库" },
  { id: "drive:drive:readonly", name: "查看云空间中所有文件", use: "云文档 · 文件夹" },
  { id: "docs:document.media:download", name: "下载云文档中的图片和附件", use: "云文档 · 图片" },
  { id: "sheets:spreadsheet", name: "查看、评论、编辑和管理电子表格", use: "云表格（只拉取可用只读）" },
  { id: "bitable:app", name: "查看、评论、编辑和管理多维表格", use: "云表格（只拉取可用只读）" },
  { id: "minutes:minutes:readonly", name: "查看妙记文件", use: "会议纪要 · 飞书妙记" },
  { id: "minutes:minutes.transcript:export", name: "导出妙记转写的文字内容", use: "会议纪要 · 妙记文字记录" },
  { id: "contact:user.base:readonly", name: "获取用户基本信息", use: "会议纪要 · 发言人姓名" },
];

/** 示意图外框：模拟飞书后台的浏览器窗口，左侧菜单高亮当前要点的那一项 */
function Shot({ url, nav, active, children, label }: { url: string; nav?: string[]; active?: number; children: React.ReactNode; label: string }) {
  return (
    <figure className="nv-fsg-shot" aria-label={`示意图：${label}`}>
      <div className="nv-fsg-shot-bar" aria-hidden="true">
        <i />
        <i />
        <i />
        <span>{url}</span>
      </div>
      <div className="nv-fsg-shot-body" aria-hidden="true">
        {nav ? (
          <ul className="nv-fsg-shot-nav">
            {nav.map((n, i) => (
              <li key={n} className={i === active ? "is-active" : undefined}>
                {n}
              </li>
            ))}
          </ul>
        ) : null}
        <div className="nv-fsg-shot-main">{children}</div>
      </div>
      <figcaption>示意图 · {label}</figcaption>
    </figure>
  );
}

const APP_NAV = ["凭证与基础信息", "添加应用能力", "权限管理", "安全设置", "事件与回调", "版本管理与发布"];

/** 小块：需要点的按钮 / 输入框，带橙色圈和序号 */
function Hit({ n, children, wide }: { n?: number; children: React.ReactNode; wide?: boolean }) {
  return (
    <span className={`nv-fsg-hit${wide ? " is-wide" : ""}`}>
      {n ? <b>{n}</b> : null}
      {children}
    </span>
  );
}

function CopyText({ text, label }: { text: string; label: string }) {
  const toast = useToast();
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="btn-secondary nv-fsg-copy"
      onClick={() => {
        void navigator.clipboard?.writeText(text);
        setDone(true);
        toast.success(`已复制${label}`);
        setTimeout(() => setDone(false), 1500);
      }}
    >
      {done ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
      复制{label}
    </button>
  );
}

type Step = { title: string; body: React.ReactNode; shot: React.ReactNode; link?: { href: string; label: string; internal?: boolean } };

function steps(callback: string, canConfigure: boolean): Step[] {
  return [
    {
      title: "创建企业自建应用",
      body: (
        <>
          <p>用企业管理员或有开发权限的飞书账号登录飞书开发者后台，点「创建企业自建应用」，填写应用名称（如「项目协同」）、描述，上传图标后创建。</p>
          <p className="nv-fsg-note">个人版飞书不能创建企业自建应用，需要企业 / 团队版。</p>
        </>
      ),
      shot: (
        <Shot url="open.feishu.cn/app" label="开发者后台首页">
          <div className="nv-fsg-row">
            <span className="nv-fsg-h">我的应用</span>
            <Hit n={1}>创建企业自建应用</Hit>
          </div>
          <div className="nv-fsg-card">
            <span className="nv-fsg-field">
              应用名称 <Hit wide>项目协同</Hit>
            </span>
            <span className="nv-fsg-field">
              应用描述 <em>项目协同、云文档同步</em>
            </span>
            <span className="nv-fsg-row is-end">
              <Hit n={2}>创建</Hit>
            </span>
          </div>
        </Shot>
      ),
      link: { href: FEISHU_CONSOLE, label: "打开飞书开发者后台" },
    },
    {
      title: "复制 App ID 和 App Secret",
      body: (
        <>
          <p>进入刚建好的应用，左侧点「凭证与基础信息」，复制「App ID」和「App Secret」，第 6 步要填到本系统。</p>
          <p className="nv-fsg-note">App Secret 相当于密码，只发给系统管理员，不要贴到群里或文档里。</p>
        </>
      ),
      shot: (
        <Shot url="open.feishu.cn/app/cli_xxx/baseinfo" nav={APP_NAV} active={0} label="凭证与基础信息">
          <span className="nv-fsg-h">应用凭证</span>
          <span className="nv-fsg-field">
            App ID <Hit n={1} wide>cli_a1b2c3d4e5f6 ⧉</Hit>
          </span>
          <span className="nv-fsg-field">
            App Secret <Hit n={2} wide>•••••••••••• ⧉</Hit>
          </span>
        </Shot>
      ),
      link: { href: FEISHU_CONSOLE, label: "打开飞书开发者后台" },
    },
    {
      title: "开通能力和权限",
      body: (
        <>
          <p>
            「添加应用能力」里添加<b>网页应用</b>（飞书登录用）和<b>机器人</b>（飞书私信通知用）。再到「权限管理」，搜索下面的权限逐个点「开通权限」；只用其中一项功能时可以只开对应的权限。
          </p>
          <table className="nv-fsg-scopes">
            <thead>
              <tr>
                <th>权限</th>
                <th>权限标识</th>
                <th>用于</th>
              </tr>
            </thead>
            <tbody>
              {SCOPES.map((s) => (
                <tr key={s.id}>
                  <td>{s.name}</td>
                  <td>
                    <code>{s.id}</code>
                  </td>
                  <td>{s.use}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <CopyText text={SCOPES.map((s) => s.id).join("\n")} label="权限标识" />
        </>
      ),
      shot: (
        <Shot url="open.feishu.cn/app/cli_xxx/auth" nav={APP_NAV} active={2} label="权限管理">
          <div className="nv-fsg-row">
            <span className="nv-fsg-search">🔍 docx:document:readonly</span>
          </div>
          <div className="nv-fsg-list">
            <span>
              查看新版文档 <Hit n={1}>开通权限</Hit>
            </span>
            <span>
              查看知识库 <em>已开通</em>
            </span>
            <span>
              查看云空间中所有文件 <em>已开通</em>
            </span>
          </div>
        </Shot>
      ),
      link: { href: FEISHU_CONSOLE, label: "打开飞书开发者后台" },
    },
    {
      title: "填写重定向 URL",
      body: (
        <>
          <p>左侧点「安全设置」，在「重定向 URL」里点「添加」，粘贴下面的地址后保存。飞书扫码登录要用到它。</p>
          <div className="nv-fsg-code">
            <code>{callback || "（打开本页后显示）"}</code>
            {callback ? <CopyText text={callback} label="地址" /> : null}
          </div>
        </>
      ),
      shot: (
        <Shot url="open.feishu.cn/app/cli_xxx/safe" nav={APP_NAV} active={3} label="安全设置">
          <span className="nv-fsg-h">重定向 URL</span>
          <div className="nv-fsg-row">
            <Hit n={1} wide>
              {callback ? callback.replace(/^https?:\/\//, "") : "your.site/api/auth/feishu/callback"}
            </Hit>
            <Hit n={2}>添加</Hit>
          </div>
        </Shot>
      ),
      link: { href: FEISHU_CONSOLE, label: "打开飞书开发者后台" },
    },
    {
      title: "发布版本并等待审核",
      body: (
        <>
          <p>左侧点「版本管理与发布」›「创建版本」，填写版本号和更新说明，「可用范围」选需要使用的部门或全员，保存后点「申请线上发布」。</p>
          <p>企业管理员在「飞书管理后台 › 工作台 › 应用审核」里通过后，权限才生效。以后再加权限，也要重新发一个版本。</p>
        </>
      ),
      shot: (
        <Shot url="open.feishu.cn/app/cli_xxx/version" nav={APP_NAV} active={5} label="版本管理与发布">
          <div className="nv-fsg-row">
            <span className="nv-fsg-h">版本列表</span>
            <Hit n={1}>创建版本</Hit>
          </div>
          <div className="nv-fsg-card">
            <span className="nv-fsg-field">
              版本号 <em>1.0.0</em>
            </span>
            <span className="nv-fsg-field">
              可用范围 <em>全部成员</em>
            </span>
            <span className="nv-fsg-row is-end">
              <Hit n={2}>申请线上发布</Hit>
            </span>
          </div>
        </Shot>
      ),
      link: { href: FEISHU_ADMIN, label: "打开飞书管理后台" },
    },
    {
      title: "回到本系统填写并开启",
      body: (
        <>
          <p>在本系统的「登录管理」页面（有多个配置范围时选「系统级」）找到「飞书」，点「配置」填入第 2 步的 App ID 和 App Secret 并保存，再点「开启」。开启后就能添加云表格、云文档了。</p>
          <p>添加具体的表格或文档前，还要在飞书里打开它，点右上角「···」›「更多」›「添加文档应用」，搜索本应用并给权限（只导入给「可阅读」，要回写表格给「可编辑」）。</p>
          {canConfigure ? null : <p className="nv-fsg-note">这一步需要系统管理员操作。你可以把这份指引发给管理员。</p>}
        </>
      ),
      shot: (
        <Shot url="本系统 › 登录管理" label="登录管理 · 飞书">
          <div className="nv-fsg-list">
            <span>
              账号密码 <em>始终开启</em>
            </span>
            <span>
              <b>飞书</b>
              <span className="nv-fsg-row">
                <Hit n={1}>配置</Hit>
                <Hit n={2}>开启</Hit>
              </span>
            </span>
            <span>
              企业微信 <em>未配置</em>
            </span>
          </div>
        </Shot>
      ),
      link: canConfigure ? { href: FEISHU_SETTINGS, label: "去登录管理填写", internal: true } : undefined,
    },
  ];
}

/**
 * 飞书应用配置指引（弹窗）：没配置飞书应用时，添加云表格 / 云文档、同步文档会弹出这里，
 * 分 6 步说明在飞书开放平台怎么建应用、开权限、发布，以及回到本系统哪里填写；每步带示意图和外部跳转按钮。
 */
export function FeishuSetupGuide({ open, onClose, canConfigure: canProp = false, reason }: { open: boolean; onClose: () => void; canConfigure?: boolean; reason?: string }) {
  const [step, setStep] = useState(0);
  const [origin, setOrigin] = useState("");
  // 打开时重新查一次：已配置好时（从「查看配置步骤」进来）不显示「还没有配置」的提示
  const [live, setLive] = useState<FeishuAppStatus | null>(null);
  useEffect(() => setOrigin(window.location.origin), []);
  useEffect(() => {
    if (!open) return;
    setStep(0);
    let alive = true;
    void fetch("/api/feishu/app-status", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: FeishuAppStatus | null) => alive && setLive(d));
    return () => {
      alive = false;
    };
  }, [open]);
  const canConfigure = live ? live.canConfigure : canProp;
  const lead = live?.ready ? "飞书应用已经配置好了，下面是配置步骤，供核对权限或重新配置时参考。" : `${reason || "同步飞书云表格、云文档要用企业自己的飞书应用读取内容。"}按下面 6 步配置一次，全系统都能用（约 10 分钟，第 5 步需要飞书企业管理员审核）。`;
  const list = steps(origin ? `${origin}/api/auth/feishu/callback` : "", canConfigure);
  const s = list[step];
  const last = step === list.length - 1;
  return (
    <Modal open={open} onClose={onClose} title={live?.ready ? "飞书应用配置步骤" : "先配置飞书应用"} panelClassName="nv-prod-modal nv-fsg-modal">
      <div className="nv-fsg">
        <p className="nv-fsg-lead">{lead}</p>
        <ol className="nv-fsg-steps" aria-label="配置步骤">
          {list.map((x, i) => (
            <li key={x.title}>
              <button type="button" aria-current={i === step ? "step" : undefined} className={i < step ? "is-done" : undefined} onClick={() => setStep(i)}>
                <b>{i < step ? <Check size={12} aria-hidden="true" /> : i + 1}</b>
                <span>{x.title}</span>
              </button>
            </li>
          ))}
        </ol>
        <section className="nv-fsg-detail" aria-live="polite" aria-label={`第 ${step + 1} 步：${s.title}`}>
          <div className="nv-fsg-text">
            <h3>
              第 {step + 1} 步 · {s.title}
            </h3>
            {s.body}
          </div>
          {s.shot}
        </section>
        <div className="nv-pform-foot nv-fsg-foot">
          {s.link ? (
            s.link.internal ? (
              <Link href={s.link.href} className="btn-secondary nv-head-btn" onClick={onClose}>
                {s.link.label}
              </Link>
            ) : (
              <a href={s.link.href} target="_blank" rel="noopener noreferrer" className="btn-secondary nv-head-btn">
                <ExternalLink size={14} aria-hidden="true" />
                {s.link.label}
              </a>
            )
          ) : null}
          <span className="nv-fsg-gap" />
          <button type="button" className="btn-secondary nv-head-btn" disabled={step === 0} onClick={() => setStep(step - 1)}>
            上一步
          </button>
          {last ? (
            canConfigure ? (
              <Link href={FEISHU_SETTINGS} className="btn-primary nv-head-btn" onClick={onClose}>
                去填写
              </Link>
            ) : (
              <button type="button" className="btn-primary nv-head-btn" onClick={onClose}>
                知道了
              </button>
            )
          ) : (
            <button type="button" className="btn-primary nv-head-btn" onClick={() => setStep(step + 1)}>
              下一步
            </button>
          )}
        </div>
      </div>
    </Modal>
  );
}
