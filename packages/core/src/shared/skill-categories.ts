/**
 * 11-29：能力（skill）按使用节点分类。个人能力页和企业 skill 管理用同一套分类：
 * 内置能力按 key 固定归类；企业新增的 skill 由管理员选分类（存 user_skills.category，没选 = other）。
 */
export type SkillCategory = { key: string; title: string; where: string; builtin: string[] };

export const SKILL_CATEGORIES: SkillCategory[] = [
  { key: "prd", title: "需求分析与 PRD", where: "用在文档页「需求交付」：需求分析、生成 PRD、检查 PRD、拆用户故事、出原型", builtin: ["req-analysis", "prd", "prd-review", "user-stories", "prototype"] },
  { key: "test", title: "测试", where: "用在需求交付的测试环节：测试用例、提测前的测试方案、每轮测试后的测试报告", builtin: ["test-cases", "test-plan", "test-report"] },
  { key: "docs", title: "文档空间", where: "结果写进文档空间时的排版", builtin: ["wiki-format"] },
  { key: "other", title: "其他", where: "不属于上面节点的通用能力：成员在个人能力里直接使用，或由本机 Agent 通过 MCP 调用", builtin: [] },
];

export const SKILL_CATEGORY_KEYS = SKILL_CATEGORIES.map((c) => c.key);

/** 内置能力 key（不带 builtin: 前缀）属于哪一类 */
export function categoryOfBuiltin(key: string) {
  return SKILL_CATEGORIES.find((c) => c.builtin.includes(key.replace(/^builtin:/, "")))?.key || "other";
}

/** 存库的分类值：不认识的一律算 other */
export function cleanCategory(v: unknown) {
  const k = String(v || "");
  return SKILL_CATEGORY_KEYS.includes(k) ? k : "other";
}
