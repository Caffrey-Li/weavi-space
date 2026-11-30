import type { SessionUser } from "../auth";
import { can } from "../permissions";
import { flattenSpaces, loadSpaceTree } from "./doc-spaces-query";
import { typedDocs } from "./doc-stats-query";
import { secretWhereMulti } from "./secret";
export async function docsData(user: SessionUser) {
 const tree=await loadSpaceTree(user); const spaces=flattenSpaces(tree);
 const ids=spaces.map((s)=>s.spaceId);
 // 11-29 密级：看不到的保密 / 绝密文档不列出
 const [all,canCreate]=await Promise.all([typedDocs(ids,await secretWhereMulti(user,ids)),can(user,"project.edit")]);
 all.sort((a,b)=>b.updatedAt.getTime()-a.updatedAt.getTime());
 return {tree,spaces,ref:new Map(spaces.map((s)=>[s.spaceId,s])),all,canCreate};
}