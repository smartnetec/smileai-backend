import express from "express";
import cors from "cors";

const app = express();
app.use(cors({ origin: "*" }));
app.use(express.json({ limit: "20mb" }));

const HF_BASE = "https://platform.higgsfield.ai";
const AUTH = `Key ${process.env.HF_API_KEY}`;

const PROMPTS = {
  protesis_total: `Dental treatment simulation. Keep this exact person's face, hair, skin tone, eyes, earrings, clothing and background EXACTLY identical. Change ONLY the mouth: add a beautiful complete full denture prosthesis with natural white teeth (shade A2), perfectly fitted, warm confident smile. Photorealistic dental clinic result.`,
  protesis_removible: `Dental treatment simulation. Keep this exact person's face, hair, skin tone, eyes and background EXACTLY identical. Change ONLY the smile: add a natural partial removable dental prosthesis replacing missing teeth, perfectly matching existing teeth in color and shape. Photorealistic dental clinic result.`,
  diseno_sonrisa: `Dental treatment simulation. Keep this exact person's face, hair, skin tone, eyes and background EXACTLY identical. Change ONLY the teeth: replace with stunning Hollywood smile design, perfect porcelain veneers, brilliantly white (shade A1), perfectly shaped symmetrical teeth. Photorealistic dental clinic result.`,
  blanqueamiento: `Dental treatment simulation. Keep this exact person's face, hair, skin tone, eyes, teeth shape and background EXACTLY identical. Change ONLY the color of the teeth: whiten dramatically to brilliant white (shade A1), at least 8 shades whiter. Photorealistic professional whitening result.`,
  implante: `Dental treatment simulation. Keep this exact person's face, hair, skin tone, eyes and background EXACTLY identical. Change ONLY the smile: add natural-looking dental implant crown(s) replacing missing tooth/teeth, matching surrounding teeth in color and shape. Photorealistic dental clinic result.`,
  ortodoncia: `Dental treatment simulation. Keep this exact person's face, hair, skin tone, eyes and background EXACTLY identical. Change ONLY the teeth alignment: perfectly straight, evenly spaced, corrected bite, natural white color. Photorealistic orthodontic result.`,
};

async function hfPost(path, body) {
  const r = await fetch(`${HF_BASE}${path}`, {
    method: "POST",
    headers: { Authorization: AUTH, "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify(body),
  });
  const text = await r.text();
  if (!r.ok) throw new Error(`HF ${path} [${r.status}]: ${text.slice(0, 300)}`);
  return JSON.parse(text);
}

async function hfGet(path) {
  const r = await fetch(`${HF_BASE}${path}`, {
    headers: { Authorization: AUTH, Accept: "application/json" },
  });
  const text = await r.text();
  if (!r.ok) throw new Error(`HF GET ${path} [${r.status}]: ${text.slice(0, 300)}`);
  return JSON.parse(text);
}

app.get("/health", (_, res) => res.json({ ok: true, ts: new Date().toISOString() }));

app.post("/api/simulate", async (req, res) => {
  const { imageBase64, mimeType = "image/jpeg", treatmentId } = req.body;
  if (!imageBase64 || !treatmentId) return res.status(400).json({ error: "Faltan campos requeridos" });
  if (!process.env.HF_API_KEY) return res.status(500).json({ error: "HF_API_KEY no configurado" });

  console.log(`→ /api/simulate treatment=${treatmentId}`);

  try {
    // 1. Obtener URL de subida
    const { public_url, upload_url } = await hfPost("/files/generate-upload-url", { content_type: mimeType });
    console.log("  upload_url obtenida");

    // 2. Subir imagen
    const buf = Buffer.from(imageBase64, "base64");
    const putRes = await fetch(upload_url, {
      method: "PUT",
      headers: { "Content-Type": mimeType },
      body: buf,
    });
    if (!putRes.ok) throw new Error(`Upload falló: ${putRes.status}`);
    console.log(`  imagen subida (${buf.length} bytes)`);

    // 3. Generar simulación
    const prompt = PROMPTS[treatmentId] || PROMPTS.diseno_sonrisa;
    const slugs = ["gpt_image_2", "openai/gpt-image-2/text-to-image"];
    let genData;

    for (const slug of slugs) {
      try {
        genData = await hfPost(`/${slug}`, {
          prompt,
          image_urls: [public_url],
          aspect_ratio: "3:4",
          quality: "high",
          resolution: "2k",
        });
        console.log(`  modelo: /${slug}`);
        break;
      } catch (e) {
        if (!e.message.includes("[404]")) throw e;
      }
    }

    const { request_id } = genData;
    if (!request_id) throw new Error("Sin request_id");
    console.log(`  job: ${request_id}`);

    // 4. Esperar resultado
    for (let i = 0; i < 60; i++) {
      await new Promise((r) => setTimeout(r, 2500));
      const status = await hfGet(`/requests/${request_id}/status`);
      console.log(`  poll ${i + 1}: ${status.status}`);
      if (status.status === "completed") {
        const url = status.images?.[0]?.url;
        console.log(`  ✓ ${url}`);
        return res.json({ ok: true, url });
      }
      if (["failed", "nsfw"].includes(status.status)) throw new Error(`Generación ${status.status}`);
    }
    throw new Error("Timeout — generación tomó más de 2.5 min");

  } catch (err) {
    console.error("✗", err.message);
    res.status(500).json({ ok: false, error: err.message });
  }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`SmileAI backend :${PORT}`));
