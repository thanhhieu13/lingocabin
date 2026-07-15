const LANGUAGE_LABELS: Record<string, string> = {
  vi: "Vietnamese",
  "zh-TW": "Traditional Chinese used in Taiwan",
  en: "English",
  ja: "Japanese",
  ko: "Korean",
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
      model: process.env.GROQ_TEXT_MODEL || "openai/gpt-oss-20b",
      messages: [
        {
          role: "system",
          content: `Translate spoken meeting content from ${LANGUAGE_LABELS[source]} to ${LANGUAGE_LABELS[target]}. Return only the translated text. Preserve every sentence, name, number, date, decision, and professional tone. Do not summarize or add explanations.`,
        },
        { role: "user", content: text },
      ],
      temperature: 0.1,
      max_completion_tokens: 1200,
    }),
    signal: AbortSignal.timeout(25_000),
  });
  const result = (await response.json().catch(() => ({}))) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const translation = result.choices?.[0]?.message?.content?.trim();
  if (!response.ok || !translation) throw new Error("groq_translation_failed");
  return translation;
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
  return translation.trim();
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
  if (source === target) return Response.json({ translation: text });

  try {
    const apiKey = process.env.GROQ_API_KEY;
    const translation = apiKey
      ? await translateWithGroq(text, source, target, apiKey)
      : await translateWithFallback(text, source, target);
    return Response.json({ translation }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return Response.json({ error: "translation_unavailable" }, { status: 502 });
  }
}
