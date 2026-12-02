import { describe, expect, it } from "vitest";
import { modelStrengths } from "@pm-collab/core/shared/model-strengths";

describe("模型擅长能力（12-01）", () => {
  it("按模型家族给出擅长方向", () => {
    expect(modelStrengths("claude-sonnet-4-5")?.tags).toContain("界面设计");
    expect(modelStrengths("claude-opus-5-5")?.tags).toContain("代码编写");
    expect(modelStrengths("deepseek-reasoner")?.tags).toContain("复杂推理");
    expect(modelStrengths("qwen3-coder-plus")?.tags).toContain("代码编写");
    expect(modelStrengths("doubao-seedance-1-0-pro")?.tags).toEqual(["视频制作"]);
    expect(modelStrengths("gpt-image-1")?.tags).toContain("图片生成");
    expect(modelStrengths("gpt-4o-mini")?.tags).toContain("低成本");
    expect(modelStrengths("text-embedding-3-large")?.tags).toEqual(["向量检索"]);
  });
  it("认不出的模型返回 null", () => {
    expect(modelStrengths("my-private-model")).toBeNull();
    expect(modelStrengths("")).toBeNull();
  });
});
