import { z } from "zod";
import { request } from "@/api/client";
import { studioItemRevision, pageContent, pageEditOperation, pageEditState, type PageEditRequest, type PageWrite } from "@/contracts/studio";
const base = (id: string) => `/studio/items/${encodeURIComponent(id)}`;
export const getPage = (token: string, id: string) =>
  request(token, `${base(id)}/content`, pageContent);
export const getPageEdits = (token: string, id: string) =>
  request(token, `${base(id)}/edit-operations`, pageEditState);
export const changePageEdit = (token: string, id: string, input: PageEditRequest) =>
  request(token, `${base(id)}/edit-operations`, pageEditOperation, { method: "POST", body: JSON.stringify(input) });
export const writePage = (token: string, id: string, input: PageWrite) =>
  request(token, `${base(id)}/content`, pageContent, {
    method: "PUT", body: JSON.stringify(input),
  });
export const readPageRevision = (token: string, id: string, revision: string) =>
  request(token, `${base(id)}/revisions/${encodeURIComponent(revision)}`,
    z.object({ kind: z.preprocess((v) => (v === "doc" || v === "note" ? "page" : v), z.literal("page")), revision: studioItemRevision }));
