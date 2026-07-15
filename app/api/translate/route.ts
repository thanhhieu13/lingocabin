const LANGUAGE_LABELS: Record<string, string> = {
  vi: "Vietnamese",
  "zh-TW": "Traditional Chinese used in Taiwan",
};

type TranslateBody = {
  text?: unknown;
  source?: unknown;
  target?: unknown;
};

async function translateWithGroq(text: string, source: string, target: string, apiKey: string) {
  const response = await fetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: process.env.GROQ_TRANSLATION_MODEL || "llama-3.1-8b-instant",
      messages: [
        {
          role: "system",
          content: `Translate spoken meeting content from ${LANGUAGE_LABELS[source]} to ${LANGUAGE_LABELS[target]}. Preserve every sentence, name, number, date, decision, and professional tone. Use Traditional Chinese characters when the target is Chinese. Do not summarize or explain. Return one valid JSON object with exactly these string fields: {"translation":"...","pronunciation":"..."}. The pronunciation must be Hanyu Pinyin with tone marks for the Chinese text: romanize the original when the source is Chinese, or romanize the translation when the target is Chinese. Never romanize Vietnamese. Do not use Markdown.`,
        },
        { role: "user", content: text },
      ],
      temperature: 0.1,
      max_completion_tokens: 650,
      response_format: { type: "json_object" },
    }),
    signal: AbortSignal.timeout(12_000),
  });
  const result = (await response.json().catch(() => ({}))) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const content = result.choices?.[0]?.message?.content?.trim();
  if (!response.ok || !content) throw new Error("groq_translation_failed");
  let parsed: { translation?: unknown; pronunciation?: unknown };
  try {
    parsed = JSON.parse(content) as { translation?: unknown; pronunciation?: unknown };
  } catch {
    throw new Error("groq_translation_invalid_json");
  }
  if (typeof parsed.translation !== "string" || !parsed.translation.trim()) {
    throw new Error("groq_translation_empty");
  }
  return {
    translation: parsed.translation.trim(),
    pronunciation:
      typeof parsed.pronunciation === "string" ? parsed.pronunciation.trim() : "",
  };
}

async function translateWithFallback(text: string, source: string, target: string) {
  const endpoint = new URL("https://api.mymemory.translated.net/get");
  endpoint.searchParams.set("q", text);
  endpoint.searchParams.set("langpair", `${source}|${target}`);
  const response = await fetch(endpoint, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(10_000),
  });
  const result = (await response.json()) as { responseData?: { translatedText?: unknown } };
  const translation = result.responseData?.translatedText;
  if (!response.ok || typeof translation !== "string" || !translation.trim()) {
    throw new Error("fallback_translation_failed");
  }
  return { translation: translation.trim(), pronunciation: "" };
}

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
  if (!text || text.length > 3_000 || !LANGUAGE_LABELS[source] || !LANGUAGE_LABELS[target]) {
    return Response.json({ error: "invalid_request" }, { status: 400 });
  }
  if (source === target) return Response.json({ translation: text, pronunciation: "" });

  try {
    const apiKey = process.env.GROQ_API_KEY;
    const result = apiKey
      ? await translateWithGroq(text, source, target, apiKey)
      : await translateWithFallback(text, source, target);
    return Response.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return Response.json({ error: "translation_unavailable" }, { status: 502 });
  }
}
