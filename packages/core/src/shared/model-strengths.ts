/**
 * 12-01：模型擅长什么（给「我的模型 / 企业模型」和各处模型选择用）。
 * 按模型名匹配常见模型家族，给出 2–4 个擅长方向和一句话说明；认不出来的模型返回 null，界面上就不显示。
 * 只是选型参考：同一家族不同版本差别很大，以实际测试为准。规则按顺序匹配，先写更具体的。
 */
export type ModelStrength = { tags: string[]; summary: string };

type Rule = { re: RegExp; tags: string[]; summary: string };

const RULES: Rule[] = [
  // —— 视频 / 图片 / 语音 / 向量等专用模型 ——
  { re: /sora|veo|kling|可灵|seedance|hailuo|海螺|video-01|wan[-_.]?\d.*(t2v|i2v|video)|wanx.*video|hunyuan.*video|cogvideo|runway|pika|vidu|pixverse/i, tags: ["视频制作"], summary: "视频生成模型：按文字或图片生成短视频，适合宣传片、动效演示、分镜预览。" },
  { re: /gpt-image|dall-?e|imagen|seedream|flux|stable-diffusion|sdxl|midjourney|wanx|cogview|kolors|hunyuan.*image|recraft|ideogram|image-01|nano-banana|gemini.*image/i, tags: ["图片生成", "界面设计"], summary: "图片生成模型：出插画、海报、配图和界面视觉稿，不适合写文字内容。" },
  { re: /whisper|asr|paraformer|sensevoice|transcribe/i, tags: ["语音转文字"], summary: "语音识别模型：把会议录音、访谈转成文字。" },
  { re: /tts|speech|cosyvoice|voice|audio/i, tags: ["语音合成"], summary: "语音模型：把文字读出来或做语音对话。" },
  { re: /embed|bge|m3e|rerank/i, tags: ["向量检索"], summary: "向量 / 重排模型：做知识库检索和相似内容匹配，不能对话。" },

  // —— Anthropic ——
  { re: /claude.*(opus|mythos|fable)/i, tags: ["代码编写", "复杂推理", "长文写作", "智能体任务"], summary: "最强档：复杂代码、架构设计、长篇 PRD 和多步骤的小围动手任务；速度慢、价格高。" },
  { re: /claude.*sonnet/i, tags: ["代码编写", "界面设计", "智能体任务", "长文写作"], summary: "综合主力：写代码、出可交互 HTML 原型、PRD 和测试用例都稳，速度和成本适中。" },
  { re: /claude.*haiku/i, tags: ["快速响应", "低成本", "摘要整理"], summary: "轻快便宜：摘要、分类、改写和简单问答，复杂任务能力有限。" },

  // —— OpenAI ——
  { re: /codex/i, tags: ["代码编写", "智能体任务"], summary: "代码专用：读写代码、改 bug、做工程类任务。" },
  { re: /\bo[134](-mini|-pro)?\b|gpt-5.*(thinking|pro)/i, tags: ["复杂推理", "数学分析", "代码编写"], summary: "推理模型：先思考再回答，适合复杂分析、数据推算和难题；首字慢。" },
  { re: /gpt-5.*(mini|nano)|gpt-4o-mini|gpt-4\.1-(mini|nano)/i, tags: ["快速响应", "低成本", "摘要整理"], summary: "小模型：速度快、便宜，适合摘要、分类和批量简单任务。" },
  { re: /gpt-5|gpt-4\.1/i, tags: ["代码编写", "界面设计", "长文写作", "智能体任务"], summary: "综合能力强：代码、前端页面、写作和工具调用都好，上下文长。" },
  { re: /gpt-4o|chatgpt/i, tags: ["多模态理解", "日常对话", "长文写作"], summary: "通用多模态：看图、对话、写作都不错，复杂代码弱于新一代模型。" },

  // —— Google ——
  { re: /gemini.*(flash-lite|flash)/i, tags: ["快速响应", "长上下文", "多模态理解"], summary: "快而便宜，上下文超长：适合读大文档、长视频 / 截图理解和批量处理。" },
  { re: /gemini/i, tags: ["长上下文", "多模态理解", "代码编写", "界面设计"], summary: "上下文超长、看图看视频强，前端页面和代码能力好，适合读整套资料再输出。" },

  // —— 国内模型 ——
  { re: /deepseek.*(reason|r1)|deepseek-r/i, tags: ["复杂推理", "数学分析", "代码编写"], summary: "推理模型：先思考再回答，擅长逻辑分析和算法题；首字慢，长文排版一般。" },
  { re: /deepseek.*coder/i, tags: ["代码编写"], summary: "代码模型：补全、改写和解释代码。" },
  { re: /deepseek/i, tags: ["中文写作", "代码编写", "低成本"], summary: "性价比高：中文写作、代码和日常任务都可以，适合大量使用。" },
  { re: /qwen.*coder/i, tags: ["代码编写", "智能体任务"], summary: "代码专用：写代码、改 bug、生成前端页面。" },
  { re: /qwen.*(vl|omni|qvq)/i, tags: ["多模态理解", "截图识别"], summary: "看图模型：识别截图、设计稿、表格图片和票据。" },
  { re: /qwq|qwen.*(think|max)/i, tags: ["复杂推理", "中文写作", "长文写作"], summary: "通义旗舰：中文理解和长文写作好，复杂分析可靠。" },
  { re: /qwen.*(turbo|flash|mini)/i, tags: ["快速响应", "低成本"], summary: "轻量版：速度快、便宜，适合摘要、分类、简单问答。" },
  { re: /qwen/i, tags: ["中文写作", "代码编写", "日常对话"], summary: "通义千问：中文能力好，写作、代码和日常任务都能做。" },
  { re: /kimi|moonshot/i, tags: ["长上下文", "中文写作", "智能体任务"], summary: "长文档阅读和中文写作强，新版本工具调用和代码也不错。" },
  { re: /glm.*(4v|v-|vision)/i, tags: ["多模态理解", "截图识别"], summary: "看图模型：识别截图、界面和图表。" },
  { re: /glm|chatglm|zhipu/i, tags: ["中文写作", "代码编写", "智能体任务"], summary: "智谱 GLM：中文写作和代码能力均衡，新版本适合工具调用。" },
  { re: /doubao.*(vision|vl)/i, tags: ["多模态理解", "截图识别"], summary: "豆包视觉：识别截图、商品图和图表。" },
  { re: /doubao.*(thinking|seed-1\.6|pro)/i, tags: ["复杂推理", "中文写作", "代码编写"], summary: "豆包旗舰：中文写作和推理好，适合 PRD、分析报告。" },
  { re: /doubao.*(lite|flash)/i, tags: ["快速响应", "低成本"], summary: "豆包轻量版：便宜快速，适合摘要和简单问答。" },
  { re: /doubao/i, tags: ["中文写作", "日常对话"], summary: "豆包：中文对话和写作自然，适合日常文案。" },
  { re: /minimax|abab/i, tags: ["长上下文", "中文写作", "角色对话"], summary: "MiniMax：长文本和中文对话自然，适合文案与客服话术。" },
  { re: /hunyuan/i, tags: ["中文写作", "日常对话"], summary: "腾讯混元：中文写作和对话，适合日常文案。" },
  { re: /ernie|文心/i, tags: ["中文写作", "日常对话"], summary: "文心：中文写作和知识问答。" },
  { re: /spark|讯飞/i, tags: ["中文写作", "日常对话"], summary: "讯飞星火：中文对话和写作。" },
  { re: /step-?\d|stepfun/i, tags: ["多模态理解", "中文写作"], summary: "阶跃星辰：看图和中文写作。" },

  // —— 开源 / 其他 ——
  { re: /llama|mistral|mixtral|gemma|phi-?\d/i, tags: ["日常对话", "低成本"], summary: "开源模型：适合私有部署和简单任务，中文和复杂任务能力一般。" },
  { re: /grok/i, tags: ["复杂推理", "代码编写"], summary: "Grok：推理和代码能力较强。" },
];

export function modelStrengths(model: string): ModelStrength | null {
  const m = String(model || "").trim();
  if (!m) return null;
  const r = RULES.find((x) => x.re.test(m));
  return r ? { tags: r.tags, summary: r.summary } : null;
}

/** 浏览器里记住「是否显示模型擅长」：默认显示，关掉后存 "0" */
export const MODEL_STRENGTHS_KEY = "pm-model-strengths";
