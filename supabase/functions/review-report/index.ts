const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const encPath = (p: string) => p.split("/").map(encodeURIComponent).join("/");

async function readOwnedFile(req: Request, path: string) {
  const base = Deno.env.get("SUPABASE_URL")!;
  const key = req.headers.get("apikey") || Deno.env.get("SUPABASE_ANON_KEY") || Deno.env.get("SUPABASE_PUBLISHABLE_KEY") || "";
  const response = await fetch(`${base}/storage/v1/object/reports/${encPath(path)}`, { headers: { apikey: key, Authorization: req.headers.get("Authorization") || "" } });
  if (!response.ok) throw new Error("Не удалось открыть фотоотчёт.");
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.byteLength > 8 * 1024 * 1024) throw new Error("Фото превышает ограничение 8 МБ.");
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:${response.headers.get("Content-Type") || "image/jpeg"};base64,${btoa(binary)}`;
}
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Метод не поддерживается." }, 405);
  const apiKey = Deno.env.get("OPENAI_API_KEY");
  if (!apiKey) return json({ error: "ИИ-проверка пока не подключена." }, 503);
  try {
    const body = await req.json();
    const image = await readOwnedFile(req, String(body.file_path || ""));
    const schema = { type: "object", additionalProperties: false, properties: { completed: { type: "boolean" }, feedback: { type: "string" } }, required: ["completed", "feedback"] };
    const response = await fetch("https://api.openai.com/v1/responses", {
      method: "POST", headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: Deno.env.get("OPENAI_MODEL") || "gpt-6-luna", store: false,
        instructions: "Ты помощник школьного/студенческого планировщика. Оцени только наличие на фото разумного визуального подтверждения прогресса по указанному этапу. Не оценивай качество ответа и не выполняй учебную работу. Если фото нечёткое или связь с этапом не видна — completed false и попроси понятное фото. Не делай выводов о личности.",
        input: [{ role: "user", content: [
          { type: "input_text", text: `Задание: ${String(body.task_title || "").slice(0, 160)}. Этап: ${String(body.step_title || "").slice(0, 180)}. Комментарий: ${String(body.student_note || "").slice(0, 500)}` },
          { type: "input_image", image_url: image, detail: "high" },
        ] }], text: { format: { type: "json_schema", name: "tempo_report", strict: true, schema } },
      }),
    });
    const result = await response.json();
    if (!response.ok) return json({ error: result.error?.message || "Не удалось проверить фото." }, 502);
    const text = result.output_text || result.output?.flatMap((item: any) => item.content || []).find((item: any) => item.type === "output_text")?.text || "";
    return json({ result: JSON.parse(text), mode: "ai" });
  } catch (error) {
    return json({ error: error instanceof Error ? error.message : "Ошибка проверки отчёта." }, 400);
  }
});
