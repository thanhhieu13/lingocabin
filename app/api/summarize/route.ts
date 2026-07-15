export const runtime = "nodejs";
export const maxDuration = 60;

type SummaryRequest = {
  transcript?: unknown;
  outputLanguage?: unknown;
};

const summarySchema = {
  type: "object",
  properties: {
    title: { type: "string" },
    overview: { type: "string" },
    keyPoints: { type: "array", items: { type: "string" } },
    decisions: { type: "array", items: { type: "string" } },
    actionItems: {
      type: "array",
      items: {
        type: "object",
        properties: {
          task: { type: "string" },
          owner: { type: "string" },
          deadline: { type: "string" },
        },
        required: ["task", "owner", "deadline"],
        additionalProperties: false,
      },
    },
    risks: { type: "array", items: { type: "string" } },
  },
  required: ["title", "overview", "keyPoints", "decisions", "actionItems", "risks"],
  additionalProperties: false,
};

export async function POST(request: Request) {
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) return Response.json({ error: "groq_not_configured" }, { status: 503 });

  let body: SummaryRequest;
  try {
    body = (await request.json()) as SummaryRequest;
  } catch {
    return Response.json({ error: "invalid_json" }, { status: 400 });
  }

  const transcript = typeof body.transcript === "string" ? body.transcript.trim() : "";
  if (!transcript || transcript.length > 120_000) {
    return Response.json({ error: "invalid_transcript" }, { status: 400 });
  }

  const outputLanguage = body.outputLanguage === "vi" ? "Tiếng Việt" : "Tiếng Việt";
  const systemPrompt = `Bạn là thư ký cuộc họp chuyên nghiệp. Hãy tổng hợp biên bản bằng ${outputLanguage}. Chỉ dùng thông tin có trong bản ghi; không suy diễn hoặc bịa thêm. Giữ nguyên tên riêng, con số, thời hạn và cam kết. Nếu không xác định được người phụ trách hoặc hạn chót, dùng \"Chưa xác định\". Tiêu đề ngắn gọn; overview 2-4 câu; liệt kê đủ các ý quan trọng, quyết định, việc cần làm và rủi ro còn mở.`;

  try {
    const response = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: process.env.GROQ_TEXT_MODEL || "openai/gpt-oss-20b",
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: `Bản ghi cuộc họp:\n\n${transcript}` },
        ],
        temperature: 0.2,
        max_completion_tokens: 3000,
        response_format: {
          type: "json_schema",
          json_schema: { name: "meeting_minutes", strict: true, schema: summarySchema },
        },
      }),
      signal: AbortSignal.timeout(55_000),
    });

    const result = (await response.json().catch(() => ({}))) as {
      choices?: Array<{ message?: { content?: string } }>;
      error?: { message?: string };
    };
    if (!response.ok) {
      return Response.json({ error: "groq_summary_failed", message: result.error?.message }, { status: 502 });
    }

    const content = result.choices?.[0]?.message?.content;
    if (!content) return Response.json({ error: "empty_summary" }, { status: 502 });
    return Response.json(JSON.parse(content), { headers: { "Cache-Control": "no-store" } });
  } catch {
    return Response.json({ error: "groq_summary_unavailable" }, { status: 502 });
  }
}
