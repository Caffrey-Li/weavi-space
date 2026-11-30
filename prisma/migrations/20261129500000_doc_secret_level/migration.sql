-- 11-29：文档密级（1 个人 / 2 组织 / 3 保密 / 4 绝密），已有文档默认组织级
ALTER TABLE "doc_pages" ADD COLUMN "secretLevel" INTEGER NOT NULL DEFAULT 2;
