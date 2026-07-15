export const runtime = "nodejs";
export const maxDuration = 60;

const LANGUAGE_CODES: Record<string, string> = {
  vi: "vi",
  "zh-TW": "zh",
  en: "en",
  ja: "ja",
  ko: "ko",
};

export async function GET() {
  return Response.json({ configured: Boolean(process.env.GROQ_API_KEY) });
}

export async function POST(request: Request) {
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) return Response.json({ error: "groq_not_configured" }, { status: 503 });

  let body: FormData;
  try {
    body = await request.formData();
  } catch {
    return Response.json({ error: "invalid_form_data" }, { status: 400 });
  }

  const audio = body.get("audio");
  const source = body.get("source");
  const prompt = body.get("prompt");
  if (!(audio instanceof File) || typeof source !== "string" || !LANGUAGE_CODES[source]) {
    return Response.json({ error: "invalid_request" }, { status: 400 });
  }
  if (audio.size < 44 || audio.size > 4_000_000) {
    return Response.json({ error: "invalid_audio_size" }, { status: 400 });
  }

  const upstreamBody = new FormData();
  upstreamBody.append("file", audio, "meeting-chunk.wav");
  upstreamBody.append("model", process.env.GROQ_STT_MODEL || "whisper-large-v3-turbo");
  upstreamBody.append("language", LANGUAGE_CODES[source]);
  upstreamBody.append("response_format", "verbose_json");
  upstreamBody.append("temperature", "0");
  if (typeof prompt === "string" && prompt.trim()) {
    upstreamBody.append("prompt", prompt.trim().slice(-700));
  }

  try {
    const response = await fetch("https://api.groq.com/openai/v1/audio/transcriptions", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}` },
      body: upstreamBody,
      signal: AbortSignal.timeout(50_000),
    });
    const result = (await response.json().catch(() => ({}))) as {
      text?: unknown;
      error?: { message?: unknown };
      segments?: Array<{ no_speech_prob?: number }>;
    };

    if (!response.ok) {
      return Response.json(
        { error: "groq_transcription_failed", message: result.error?.message ?? "Upstream error" },
        { status: response.status === 429 ? 429 : 502 },
      );
    }

    const text = typeof result.text === "string" ? result.text.trim() : "";
    const containsSpeech = !result.segments?.length || result.segments.some((segment) => (segment.no_speech_prob ?? 0) < 0.75);
    return Response.json(
      { text: containsSpeech ? text : "" },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch {
    return Response.json({ error: "groq_transcription_unavailable" }, { status: 502 });
  }
}
