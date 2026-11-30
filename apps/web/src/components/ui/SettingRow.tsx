import type { ReactNode } from "react";

/** 11-28 设置页的一组设置项：小标题 + 一行一项（参考 ChatGPT 设置） */
export function SettingGroup({ title, action, children, id }: { title?: ReactNode; action?: ReactNode; children: ReactNode; id?: string }) {
  return (
    <section className="nv-srow-group" aria-labelledby={title && id ? id : undefined}>
      {title || action ? (
        <header>
          {title ? <h2 id={id}>{title}</h2> : <span />}
          {action}
        </header>
      ) : null}
      <div className="nv-srows">{children}</div>
    </section>
  );
}

/** 一行设置：左边标题（可带一行说明），右边控件；stack 时控件换到下一行（表单、列表） */
export function SettingRow({ label, hint, htmlFor, children, stack }: { label?: ReactNode; hint?: ReactNode; htmlFor?: string; children?: ReactNode; stack?: boolean }) {
  return (
    <div className={`nv-srow${stack ? " is-stack" : ""}`}>
      <div className="nv-srow-text">
        {!label ? null : htmlFor ? (
          <label className="nv-srow-label" htmlFor={htmlFor}>
            {label}
          </label>
        ) : (
          <span className="nv-srow-label">{label}</span>
        )}
        {hint ? <p className="nv-srow-hint">{hint}</p> : null}
      </div>
      {children != null ? <div className="nv-srow-ctl">{children}</div> : null}
    </div>
  );
}
