// server/src/utils/ai-review.js
import { execSync, spawnSync } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { resolve } from "node:path";

// --- Config din .env (cu valori implicite sigure)
const OLLAMA_URL = (process.env.OLLAMA_URL || "http://127.0.0.1:11434").replace(/\/+$/,"");
const MODEL = process.env.OLLAMA_MODEL || "llama3:8b";
const OLLAMA_TIMEOUT_MS = Number(process.env.OLLAMA_TIMEOUT_MS || 90000); // 90s
const OLLAMA_NUM_PREDICT = Number(process.env.OLLAMA_NUM_PREDICT || 512);

let REPO_ROOT = null;

// --- Găsește rădăcina repo-ului git (ca să meargă din server/)
function getRepoRoot() {
  if (REPO_ROOT) return REPO_ROOT;
  try {
    REPO_ROOT = execSync("git rev-parse --show-toplevel", { encoding: "utf8" }).trim();
    console.log("[AI REVIEW] Git repo root =", REPO_ROOT);
    return REPO_ROOT;
  } catch (_) {}
  try {
    const parent = resolve(process.cwd(), "..");
    REPO_ROOT = execSync(`git -C "${parent}" rev-parse --show-toplevel`, { encoding: "utf8" }).trim();
    return REPO_ROOT;
  } catch (e) {
    console.warn("[AI REVIEW] Could not detect git repo root. Using process.cwd():", process.cwd());
    REPO_ROOT = process.cwd();
    return REPO_ROOT;
  }
}

// --- Citește diff-ul din staged
function getStagedDiff() {
  try {
    const cwd = getRepoRoot();
    const out = execSync("git diff --cached --unified=3", { encoding: "utf8", cwd });
    return out.trim();
  } catch (e) {
    console.error("[AI REVIEW] getStagedDiff error:", e.message);
    return "";
  }
}

// --- Prompt compact și strict
function buildPrompt(diff, guidelines = "") {
  return [
    'Return ONLY valid JSON with this exact shape:',
    '{"findings":[{"id":"string","severity":"low|medium|high","file":"string","line":number,"label":"string","message":"string"}],"patches":[{"file":"string","diff":"string"}]}',
    'No markdown, no prose.',
    '- If the diff is a synthetic new file (--- /dev/null, +++ b/<file>), "line" is the 1-based added line number.',
    guidelines ? `Guidelines:\n${guidelines}` : "",
    "Unified diff to review:\n" + diff
  ].join("\n");
}

// --- Extrage primul JSON obiect valid dintr-un text
function extractJSON(text) {
  const start = text.indexOf("{");
  if (start === -1) return null;
  let open = 0;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (c === "{") open++;
    if (c === "}") {
      open--;
      if (open === 0) {
        const chunk = text.slice(start, i + 1);
        try { return JSON.parse(chunk); } catch { /* ignore */ }
      }
    }
  }
  return null;
}

// --- Normalizează output-ul LLM
function normalize(out) {
  const severities = new Set(["low", "medium", "high"]);
  const safe = { findings: [], patches: [] };
  if (Array.isArray(out?.findings)) {
    safe.findings = out.findings.slice(0, 30).map((f, i) => ({
      id: String(f?.id || `F${i+1}`),
      severity: severities.has(String(f?.severity).toLowerCase()) ? String(f?.severity).toLowerCase() : "low",
      file: String(f?.file || "unknown"),
      line: Number.isFinite(f?.line) && f.line > 0 ? Number(f.line) : 1,
      label: String(f?.label || "info"),
      message: String(f?.message || "No message").slice(0, 1000)
    }));
  }
  if (Array.isArray(out?.patches)) {
    safe.patches = out.patches.map(p => ({
      file: String(p?.file || "unknown"),
      diff: String(p?.diff || "")
    })).filter(p => p.diff.includes("\n@@"));
  }
  return safe;
}

// --- Pentru dif-uri uriașe, taie cap/coadă (reduce latența)
function trimDiff(diff, maxChars = 120_000) {
  if (diff.length <= maxChars) return diff;
  const head = diff.slice(0, Math.floor(maxChars * 0.7));
  const tail = diff.slice(-Math.floor(maxChars * 0.25));
  return `${head}\n\n... [diff truncated for review; full diff too large] ...\n\n${tail}`;
}

// --- Apel robust către Ollama (JSON + timeout)
async function callOllama(prompt) {
  const started = Date.now();
  const controller = new AbortController();
  const t = setTimeout(() => controller.abort(), OLLAMA_TIMEOUT_MS);

  try {
    const body = {
      model: MODEL,
      prompt,
      stream: false,
      format: "json",
      options: { temperature: 0.0, num_predict: OLLAMA_NUM_PREDICT }
    };

    const res = await fetch(`${OLLAMA_URL}/api/generate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: controller.signal
    });

    if (!res.ok) throw new Error(`Ollama HTTP ${res.status}`);
    const json = await res.json();
    const resp = json?.response ?? "";
    if (!resp.trim()) throw new Error("Empty response from model");
    console.log(`[AI REVIEW] LLM OK in ${Date.now() - started}ms`);
    return resp; // string JSON
  } catch (e) {
    console.error(`[AI REVIEW] LLM FAIL after ${Date.now() - started}ms:`, e?.message || e);
    throw e;
  } finally {
    clearTimeout(t);
  }
}

// --- Mock minimal când LLM nu e disponibil
function mockReview(diff) {
  const hasEval = diff.includes("eval(");
  const findings = hasEval
    ? [{ id:"SEC001", severity:"high", file:"unknown", line:1, label:"security", message:"Avoid eval(); it can execute arbitrary code." }]
    : [{ id:"STYLE001", severity:"low", file:"unknown", line:1, label:"style", message:"No issues detected (mock)." }];

  const patches = hasEval ? [{
    file:"unknown",
    diff:`--- a/example.js
+++ b/example.js
@@
-console.log(eval("2+2"))
+console.log(2+2) // replaced eval`
  }] : [];

  return { findings, patches };
}

// --- Motorul de review pentru orice diff (staged/snippet)
export async function reviewByDiff(diff, guidelines = "") {
  const prompt = buildPrompt(trimDiff(diff), guidelines);
  try {
    const raw = await callOllama(prompt);

    let parsed;
    try { parsed = JSON.parse(raw); } catch { parsed = extractJSON(raw); }

    if (!parsed) {
      console.warn("[AI REVIEW] Non-JSON from model. Head:", raw.slice(0,150));
      return {
        _source: "parse-fallback",
        findings: [{ id:"LLM_PARSE", severity:"low", file:"unknown", line:1, label:"doc", message:"Model returned non-JSON output." }],
        patches: []
      };
    }

    const safe = normalize(parsed);
    const out = { _source: "llm", ...safe };

    if ((!out.findings?.length) && (!out.patches?.length)) {
      return {
        _source: "llm",
        findings: [{ id:"NO_FINDINGS", severity:"low", file:"unknown", line:1, label:"info", message:"No issues reported by the model." }],
        patches: []
      };
    }
    return out;
  } catch (e) {
    console.error("[AI REVIEW] Ollama error → using mock:", e?.message || e);
    const mocked = mockReview(diff);
    return { _source: "mock", ...mocked };
  }
}

// --- Dif sintetic corect pentru snippet (aliniere linii)
function makeSyntheticDiff(filename = "snippet.js", code = "") {
  const unix = String(code ?? "").replace(/\r\n/g, "\n");
  const lines = unix.split("\n");
  const n = lines.length;
  const added = lines.map(l => `+${l}`).join("\n");
  return `--- /dev/null
+++ b/${filename}
@@ -0,0 +1,${n} @@
${added}
`;
}

// --- API pentru snippet (clamp linii, escalate eval)
export async function reviewSnippet({ filename = "snippet.js", code = "", guidelines = "" }) {
  const diff = makeSyntheticDiff(filename, code);
  const out = await reviewByDiff(diff, guidelines);

  // clamp linii 1..N și completează file
  const n = String(code ?? "").replace(/\r\n/g, "\n").split("\n").length;
  out.findings = (out.findings || []).map(f => {
    const line = Math.min(Math.max(Number(f?.line || 1), 1), n);
    let sev = String(f?.severity || "low").toLowerCase();
    const msg = String(f?.message || "");
    const lbl = String(f?.label || "");
    if (/eval\s*\(/i.test(msg) || /eval\s*\(/i.test(lbl)) sev = "high";
    return { ...f, line, severity: sev, file: f?.file || filename, label: f?.label || "info" };
  });

  await writeFile(resolve(getRepoRoot(), ".aicr-report.json"), JSON.stringify(out, null, 2)).catch(() => {});
  return out;
}

// --- Review pe staged (o singură definiție!)
export async function runCodeReview(guidelines = "") {
  const diff = getStagedDiff();
  if (!diff) {
    return {
      _source: "none",
      findings: [],
      patches: [],
      note: "No staged changes. From repo root run: git add <files>"
    };
  }
  const out = await reviewByDiff(diff, guidelines);
  await writeFile(resolve(getRepoRoot(), ".aicr-report.json"), JSON.stringify(out, null, 2)).catch(() => {});
  return out;
}

// --- Aplică patch în staged
export function applyPatch(unifiedDiff) {
  const cwd = getRepoRoot();
  const p = spawnSync("git", ["apply", "--index", "-p0"], { input: unifiedDiff, encoding: "utf8", cwd });
  return { applied: p.status === 0, stderr: p.stderr, stdout: p.stdout };
}
