/**
 * 客户端轻量自动分流判断（供浏览器端 AiChat.tsx 使用，不含任何服务端核心提示词或编排算法）。
 * 服务端核心意图识别、工具裁剪与 Agent 循环全部位于 packages/core/src/agent/（生产构建编译为 V8 字节码黑箱）。
 */
const DOC_GEN_RE = /(生成|编写|撰写|起草|输出|写一份|出一份|做一个).{0,10}(prd|需求文档|产品文档|测试用例|用例|测试报告|原型|方案文档|设计文档)/i;
const WRITE_VERB_RE = /(新建|创建|添加|加上|提一个|建一个|修改|更新|改为|改成|标记为|设为|调整|指派|分配|评论|留言|挂载|关联|记住|帮我记|保存记忆|记一下)/;
const DEEP_READ_RE = /(查询|查看|查一下|查下|列出|搜索|搜一下|搜下|检索|找一下|找出|统计|汇总|梳理|分析|看看|看下|读一下|读取)/;
const DEEP_DOMAIN_RE = /(文档|知识库|空间|目录|页面|任务|工时|待办|待我处理|迭代|代码|分支|成员|部门|组织架构|记忆|偏好|skill|个人能力)/i;

export function shouldUseAgentMode(message: string, scopeKind: string): boolean {
  // 12-01：用户选了「不关联数据」时尊重选择，不自动转成读写工作区的动手模式
  if (scopeKind === "local" || scopeKind === "none") return false;
  const text = String(message || "").trim();
  if (!text) return false;
  if (DOC_GEN_RE.test(text) || WRITE_VERB_RE.test(text)) return true;
  if (DEEP_READ_RE.test(text) && DEEP_DOMAIN_RE.test(text)) return true;
  return false;
}
