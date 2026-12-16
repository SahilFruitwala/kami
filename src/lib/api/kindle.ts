import { http, seg } from "./client";

export type KindleView = {
  /** Email delivery is set up on this server. */
  enabled: boolean;
  /** The sender the reader must approve in their Amazon account. */
  from: string | null;
  /** The reader's saved Kindle address. */
  email: string | null;
};

export const kindleApi = {
  get: () => http.get<KindleView>("/api/kindle"),
  save: (email: string) => http.put<KindleView>("/api/kindle", { email }),
  send: (articleId: string) =>
    http.post<{ email: string }>(`/api/kindle/articles/${seg(articleId)}`),
  downloadUrl: (articleId: string) => `/api/kindle/articles/${seg(articleId)}`,
};
