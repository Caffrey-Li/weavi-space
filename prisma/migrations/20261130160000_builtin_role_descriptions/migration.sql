-- 11-30：内置角色的说明和近期功能对齐（只改还是旧默认文字的，管理员改过的不动）
UPDATE "roles" SET "description" = '企业（二级组织）负责人：管理本企业的账号、项目、研发流程与发版，能看保密、绝密文档' WHERE "key" = 'manager' AND "description" IN ('企业（二级组织）负责人：管理本企业的账号、项目与发版', '部门 / 团队负责人：管理项目、成员与发版');
UPDATE "roles" SET "description" = '日常协作：处理需求、任务、评审、Bug 与文档，可接入本机 Agent' WHERE "key" = 'member' AND "description" = '日常协作：处理需求、Bug 与文档';
UPDATE "roles" SET "description" = '只读查看参与的项目和进展总览' WHERE "key" = 'guest' AND "description" = '只读查看参与的项目';
