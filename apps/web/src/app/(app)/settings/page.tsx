import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { ChangePasswordForm } from "@/components/settings/ChangePasswordForm";
import { LogoutButton } from "@/components/settings/LogoutButton";
import { ProfileForm } from "@/components/settings/ProfileForm";
import { WorkHeader } from "@/components/layout/WorkHeader";
import { loadAccountPage } from "@pm-collab/core/system/account-page-query";
import { bindStatus } from "@pm-collab/core/login/bind";
import { BindAccountForm } from "@/components/settings/BindAccountForm";
import { SettingGroup, SettingRow } from "@/components/ui/SettingRow";

/** 设置 · 账号：资料 → 登录账号 → 密码 → 退出登录，一行一项（11-28 参考 ChatGPT 设置；11-29 去掉所属项目） */
export default async function SettingsPage(props: { searchParams: Promise<{ force?: string }> }) {
  const searchParams = await props.searchParams;
  const user = await getSession();
  if (!user) redirect("/api/auth/logout?next=/login");
  const data = await loadAccountPage(user);
  const force = searchParams?.force === "1" || data.force;
  const { profile } = data;
  // 邀请码登录的账号要先绑邮箱或手机号，才能设置密码（演示账号不显示）
  const bind = user.isDemo ? null : await bindStatus(user.id);
  const needsBind = Boolean(bind?.needsBind);

  return (
    <div className="nv-page-flush">
      <WorkHeader crumbs={[{ label: force ? (needsBind ? "完成账号设置" : data.hasPassword ? "请修改密码" : "设置密码") : "账号管理", icon: "user" }]} />
      <div className="nv-page-body">
        <div className="nv-set">
          {force ? (
            <div role="alert" className="banner-warning nv-set-notice">
              {needsBind ? "欢迎加入！请先绑定邮箱或手机号，再设置登录密码，完成后即可开始使用。" : data.hasPassword ? "当前账号被要求修改密码，完成前无法访问其他页面。" : "欢迎加入！请先设置登录密码，完成后即可开始使用。"}
            </div>
          ) : (
            <>
              <SettingGroup title="资料" id="set-profile">
                <ProfileForm
                  name={profile.name}
                  avatarUrl={profile.avatarUrl}
                  account={profile.account}
                  jobRole={profile.jobRole}
                  globalRole={profile.globalRole}
                />
              </SettingGroup>

            </>
          )}

          {bind && (needsBind || !bind.email || !bind.phone) ? (
            <SettingGroup title="登录账号" id="set-bind">
              <BindAccountForm status={bind} />
            </SettingGroup>
          ) : null}

          {needsBind ? null : (
            <SettingGroup title={data.hasPassword ? "修改密码" : "设置密码"} id="set-pwd">
              <SettingRow hint={data.hasPassword ? "修改后，其他设备上的登录会失效" : "管理员看不到你的密码"} stack>
                <Suspense fallback={<p className="text-sm text-secondary">加载中…</p>}>
                  <ChangePasswordForm force={force} hasPassword={data.hasPassword} />
                </Suspense>
              </SettingRow>
            </SettingGroup>
          )}

          <SettingGroup>
            <SettingRow label="退出登录">
              <LogoutButton className="btn-secondary nv-head-btn" />
            </SettingRow>
          </SettingGroup>
        </div>
      </div>
    </div>
  );
}
