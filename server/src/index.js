// server/src/index.js
import express from "express";
import cors from "cors";
import dotenv from "dotenv";
import mongoose from "mongoose";

import itemsRouter from "./routes/items.js";
import authRouter from "./routes/auth.js";
import { auth } from "./utils/auth.js";

// 🔹 AI review utils
import { runCodeReview, applyPatch } from "./utils/ai-review.js";

dotenv.config();

const app = express();
const PORT = process.env.PORT || 4000;

app.use(cors());
app.use(express.json());

// --- routes existente ---
app.use("/api/auth", authRouter);
// atenție: aveai dublat /api/items (cu și fără auth). păstrăm VARIANTA CU auth.
app.use("/api/items", auth, itemsRouter);

app.get("/api/health", (_req, res) => res.json({ ok: true }));

// --- rutele noi pentru AI Review ---
app.get("/api/review", async (_req, res) => {
  try {
    const data = await runCodeReview(); // citește git diff --cached, întreabă LLM/mode mock
    res.json(data);
  } catch (e) {
    res.status(500).json({ error: String(e) });
  }
});

app.post("/api/apply", (req, res) => {
  try {
    const diff = req.body?.diff || "";
    const result = applyPatch(diff); // git apply
    res.json(result);
  } catch (e) {
    res.status(500).json({ error: String(e) });
  }
});

// --- pornește serverul DOAR după ce te conectezi la DB ---
async function start() {
  try {
    if (process.env.MONGO_URI) {
      await mongoose.connect(process.env.MONGO_URI);
      console.log("Mongo connected");
    } else {
      console.warn("[WARN] MONGO_URI missing in .env — skip DB connect");
    }
    app.listen(PORT, () => console.log("API up on", PORT));
  } catch (err) {
    console.error("Failed to start server:", err);
    process.exit(1);
  }
}

start();
