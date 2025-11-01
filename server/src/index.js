// server/src/index.js
import express from "express";
import cors from "cors";
import dotenv from "dotenv";

import itemsRouter from "./routes/items.js";
import authRouter from "./routes/auth.js";
import { auth } from "./utils/auth.js";

// 🔹 AI review utils
import { runCodeReview, applyPatch, reviewSnippet } from "./utils/ai-review.js";

dotenv.config();

const app = express();
const PORT = process.env.PORT || 4000;

app.use(cors());
app.use(express.json());

// --- routes existente ---
app.use("/api/auth", authRouter);
app.use("/api/items", auth, itemsRouter);

app.get("/api/health", (_req, res) => res.json({ ok: true }));

// Health pentru LLM/Ollama
app.get("/api/llm/health", async (_req, res) => {
  try {
    // ping minimal: nu facem call complet la model
    const r = await fetch((process.env.OLLAMA_URL || "http://localhost:11434") + "/api/tags");
    res.json({ ok: r.ok });
  } catch {
    res.status(503).json({ ok: false });
  }
});

app.get("/api/llm/diag", async (_req, res) => {
  const base = (process.env.OLLAMA_URL || "http://127.0.0.1:11434").replace(/\/+$/,"");
  const url = base + "/api/generate";

  const controller = new AbortController();
  const t = setTimeout(() => controller.abort(), 8000);

  try {
    const body = {
      model: process.env.OLLAMA_MODEL || "llama3:8b",
      prompt: "{\"hello\":\"world\"}",
      stream: false,
      format: "json"
    };
    const r = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: controller.signal
    });
    const text = await r.text();
    res.status(r.ok ? 200 : r.status).json({
      ok: r.ok,
      url,
      status: r.status,
      bodyPreview: text.slice(0, 200)
    });
  } catch (e) {
    res.status(500).json({ ok: false, url, error: String(e) });
  } finally {
    clearTimeout(t);
  }
});


// --- rutele pentru AI Review ---
app.get("/api/review", async (_req, res) => {
  try {
    const data = await runCodeReview();
    console.log("[/api/review]", "source=", data?._source, "findings=", data?.findings?.length ?? 0);
    res.json(data);
  } catch (e) {
    res.status(500).json({ error: String(e) });
  }
});

app.post("/api/review-snippet", async (req, res) => {
  try {
    const { filename, code } = req.body || {};
    if (!code || !code.trim()) {
      return res.status(400).json({ error: "Missing 'code' in body" });
    }
    const data = await reviewSnippet({ filename: filename || "snippet.txt", code });
    console.log("[/api/review-snippet]", "source=", data?._source, "findings=", data?.findings?.length ?? 0);
    res.json(data);
  } catch (e) {
    res.status(500).json({ error: String(e) });
  }
});


app.post("/api/apply", (req, res) => {
  try {
    const diff = req.body?.diff || "";
    const result = applyPatch(diff);
    res.json(result);
  } catch (e) {
    res.status(500).json({ error: String(e) });
  }
});



async function start() {
  try {
    app.listen(PORT, () => console.log("API up on", PORT));
  } catch (err) {
    console.error("Failed to start server:", err);
    process.exit(1);
  }
}
start();
