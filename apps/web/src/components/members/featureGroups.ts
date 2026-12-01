/**
 * 角色权限矩阵的功能点分组和说明（角色权限页、按角色查看共用）。
 * 11-30：按近期上线的功能对齐说明（研发流程、任务 / 迭代、评审、需求资料、需求交付、GitLab、文档密级、本机 Agent…），
 * 补上漏掉的「查看保密 / 绝密文档」；FEATURES 里新增、这里还没分组的功能点会自动放进「其他」，不会再从页面上消失。
 */
export const FEATURE_GROUPS: { label: string; keys: string[] }[] = [
  { label: "管理", keys: ["users.manage", "project.edit", "members.manage"] },
  { label: "需求与研发", keys: ["requirements.create", "requirements.edit", "board.move", "products.manage"] },
  { label: "文档与资料", keys: ["docs.edit", "docs.secret", "docs.topsecret"] },
  { label: "交付与进展", keys: ["releases.manage", "bugs.edit", "bugs.delete", "leadership.view"] },
];

export const FEATURE_HINT: Record<string, string> = {
  "users.manage": "邀请和新建账号、调整角色和岗位、停用与重置登录；也包括本页、岗位和组织架构的配置",
  "project.edit": "新建项目、编辑项目信息、封面和资料；项目的研发流程（研发模式、设计环节、关卡）、绑定 GitLab 仓库、项目周报",
  "members.manage": "把人加入或移出项目，调整项目内岗位",
  "requirements.create": "新建需求和子需求；从文档「提取需求」、会议纪要和云文档导入需求、同步飞书排期表",
  "requirements.edit": "编辑需求内容、归属和负责人；拆任务、排迭代、发起和参与需求评审、上传需求资料（设计 / 原型 / 用例）、关联代码",
  "board.move": "在看板、需求池、任务里改需求状态（仍受研发流程和关卡约束）",
  "products.manage": "新建产品，维护功能结构、产品介绍、产品环境和架构图",
  "docs.edit": "新建、编辑、发布文档和画布；需求交付（生成 PRD、测试用例、发起测试）；本机 Agent 领取「在我的电脑执行」的测试也要这一项",
  "docs.secret": "查看密级为 L3 保密的文档（创建人始终能看）",
  "docs.topsecret": "查看密级为 L4 绝密的文档（创建人始终能看）",
  "releases.manage": "新建发版、设置固定发版节奏、紧急发版、冻结与上线；任务的发布环节",
  "bugs.edit": "提交、编辑 Bug 并改状态；把测试失败的用例转成 Bug",
  "bugs.delete": "把 Bug 移入回收站（含批量删除）和从回收站恢复",
  "leadership.view": "查看进展总览（关掉后侧栏不再显示这一项）",
};

/** 按分组排好，FEATURES 里没分组的放进「其他」 */
export function groupFeatures(features: { key: string }[]) {
  const known = new Set(FEATURE_GROUPS.flatMap((g) => g.keys));
  const groups = FEATURE_GROUPS.map((g) => ({ ...g, keys: g.keys.filter((k) => features.some((f) => f.key === k)) }));
  const rest = features.filter((f) => !known.has(f.key)).map((f) => f.key);
  if (rest.length) groups.push({ label: "其他", keys: rest });
  return groups.filter((g) => g.keys.length);
}
