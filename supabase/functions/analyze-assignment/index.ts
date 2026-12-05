const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const encPath = (p: string) => p.split("/").map(encodeURIComponent).join("/");

async function readOwnedFile(req: Request, path: string, bucket: string) {
  const base = Deno.env.get("SUPABASE_URL")!;
  const key = req.headers.get("apikey") || Deno.env.get("SUPABASE_ANON_KEY") || Deno.env.get("SUPABASE_PUBLISHABLE_KEY") || "";
  const response = await fetch(`${base}/storage/v1/object/${bucket}/${encPath(path)}`, {
    headers: { apikey: key, Authorization: req.headers.get("Authorization") || "" },
  });
  if (!response.ok) throw new Error("Не удалось открыть прикреплённый файл.");
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.byteLength > 8 * 1024 * 1024) throw new Error("Файл превышает ограничение 8 МБ.");
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  const type = response.headers.get("Content-Type") || "application/octet-stream";
  return { dataUrl: `data:${type};base64,${btoa(binary)}`, type };
}

function outputText(data: any) {
  return data.output_text || data.output?.flatMap((item: any) => item.content || []).find((item: any) => item.type === "output_text")?.text || "";
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Метод не поддерживается." }, 405);
  const apiKey = Deno.env.get("OPENAI_API_KEY");
  if (!apiKey) return json({ error: "ИИ пока не подключён. Можно продолжить по локальному плану." }, 503);
  try {
    const body = await req.json();
    const notes = String(body.notes || "").slice(0, 6000);
    const name = String(body.file_name || "задание").slice(0, 180);
    const content: any[] = [];
    if (body.file_path) {
      const file = await readOwnedFile(req, String(body.file_path), "assignments");
      if (file.type.startsWith("image/")) content.push({ type: "input_image", image_url: file.dataUrl, detail: "high" });
      else content.push({ type: "input_file", filename: name, file_data: file.dataUrl, ...(file.type === "application/pdf" ? { detail: "high" } : {}) });
    }
    if (notes) content.push({ type: "input_text", text: `Пояснение студента: ${notes}` });
    if (!content.length) return json({ error: "Прикрепи файл или добавь пояснение." }, 400);
    content.push({ type: "input_text", text: "Разбери учебное задание. Не выполняй его. Выдели предмет, формулировку требований, примерную длительность и реалистичные этапы. Дедлайн укажи только если он явно написан и однозначен; иначе null. Проекты и макеты раздели минимум на 3 этапа в разные дни. Составь короткий summary на русском." });
    const schema = {
      type: "object", additionalProperties: false,
      properties: {
        title: { type: "string" }, subject: { type: "string" }, requirements: { type: "string" },
        deadline: { type: ["string", "null"], description: "Явная дата в формате YYYY-MM-DD или null." },
        estimated_minutes: { type: "integer" }, priority: { type: "string", enum: ["low", "normal", "high"] },
        difficulty: { type: "string", enum: ["Лёгкое", "Среднее", "Сложное"] }, summary: { type: "string" },
        steps: { type: "array", items: { type: "object", additionalProperties: false, properties: { title: { type: "string" }, estimated_minutes: { type: "integer" } }, required: ["title", "estimated_minutes"] } },
      }, required: ["title", "subject", "requirements", "deadline", "estimated_minutes", "priority", "difficulty", "summary", "steps"],
    };
    const response = await fetch("https://api.openai.com/v1/responses", {
      method: "POST", headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ model: Deno.env.get("OPENAI_MODEL") || "gpt-6-luna", store: false, input: [{ role: "user", content }], text: { format: { type: "json_schema", name: "tempo_assignment", strict: true, schema } } }),
    });
    const result = await response.json();
    if (!response.ok) return json({ error: result.error?.message || "ИИ не смог разобрать файл." }, 502);
    const parsed = JSON.parse(outputText(result));
    return json({ result: parsed, mode: "ai" });
  } catch (error) {
    return json({ error: error instanceof Error ? error.message : "Ошибка разбора задания." }, 400);
  }
});
