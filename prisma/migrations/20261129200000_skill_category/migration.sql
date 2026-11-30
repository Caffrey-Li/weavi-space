-- 11-29：企业 skill 分类（prd / test / docs / other）
ALTER TABLE "user_skills" ADD COLUMN "category" TEXT NOT NULL DEFAULT '';
