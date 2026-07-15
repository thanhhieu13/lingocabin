const ALLOWED_LANGUAGES = new Set(["vi", "zh-TW", "en", "ja", "ko"]);

type TranslateBody = {
  text?: unknown;
  source?: unknown;
  target?: unknown;
};

export async function POST(request: Request) {
  let body: TranslateBody;
  try {
    body = (await request.json()) as TranslateBody;
  } catch {
    return Response.json({ error: "invalid_json" }, { status: 400 });
  }

  const text = typeof body.text === "string" ? body.text.trim() : "";
  const source = typeof body.source === "string" ? body.source : "";
  const target = typeof body.target === "string" ? body.target : "";

  if (!text || text.length > 900 || !ALLOWED_LANGUAGES.has(source) || !ALLOWED_LANGUAGES.has(target)) {
    return Response.json({ error: "invalid_request" }, { status: 400 });
  }

  if (source === target) return Response.json({ translation: text });

  const endpoint = new URL("https://api.mymemory.translated.net/get");
  endpoint.searchParams.set("q", text);
  endpoint.searchParams.set("langpair", `${source}|${target}`);

  try {
    const response = await fetch(endpoint, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) throw new Error("upstream_error");

    const result = (await response.json()) as {
      responseData?: { translatedText?: unknown };
      responseStatus?: number | string;
    };
    const translation = result.responseData?.translatedText;
    if (typeof translation !== "string" || !translation.trim()) {
      throw new Error("empty_translation");
    }

    return Response.json(
      { translation: translation.trim() },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch {
    return Response.json({ error: "translation_unavailable" }, { status: 502 });
  }
}
