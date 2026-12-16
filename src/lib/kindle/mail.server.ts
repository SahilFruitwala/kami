/**
 * Delivery through Resend. Off unless both variables are set; readers can
 * still download the EPUB.
 */

type Env = Record<string, string | undefined>;

export type KindleMailConfig = { apiKey: string; from: string };

export function kindleMailConfig(env: Env = process.env): KindleMailConfig | null {
  const apiKey = env.RESEND_API_KEY?.trim();
  const from = env.KINDLE_FROM_EMAIL?.trim();
  return apiKey && from ? { apiKey, from } : null;
}

export async function mailEpub(
  config: KindleMailConfig,
  message: { to: string; title: string; filename: string; epub: Uint8Array },
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  const res = await fetchImpl("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      authorization: `Bearer ${config.apiKey}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      from: config.from,
      to: [message.to],
      subject: message.title.replace(/\s+/g, " ").trim() || "Article",
      text: "Sent from Kami.",
      attachments: [
        {
          filename: message.filename,
          content: Buffer.from(message.epub).toString("base64"),
          content_type: "application/epub+zip",
        },
      ],
    }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new Error(`Resend answered ${res.status}: ${detail.slice(0, 500)}`);
  }
}
