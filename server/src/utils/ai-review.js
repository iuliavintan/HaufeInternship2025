// server/src/utils/ai-review.js
import fetch from "node-fetch";
import { execSync, spawnSync } from "node:child_process";
import { writeFile } from "node:fs/promises";

const OLLAMA_URL = "http://localhost:11434/api/generate";
const MODEL = "llama3:8b";

function getStagedDiff() {
  try {
    const out = execSync("git diff --cached --unified=3", { encoding: "utf8" });
    return out.trim();
  } catch {
    return "";
  }
}

function buildPrompt(diff, guidelines) {
  return `
You are a senior code reviewer. Review ONLY the staged changes (unified diff) below.
Return a JSON object with keys:
- findings: array of {id, severity, file, line, label, message}
- patches: array of {file?, diff}
DIFF:
${diff}
`;
}

async function callOllama(prompt) {
  const body = { model: MODEL, prompt, stream: false, options: { temperature: 0.2 } };
  const res = await fetch(OLLAMA_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });
  if (!res.ok) throw new Error("Ollama not ready or offline");
  const json = await res.json();
  return json.response || "{}";
}

function mockReview(diff) {
  const hasEval = diff.includes("eval(");
  return {
    findings: hasEval
      ? [
          {
            id: "SEC001",
            severity: "high",
            file: "unknown",
            line: 1,
            label: "security",
            message: "Avoid eval(); it can execute arbitrary code."
          }
        ]
      : [
          {
            id: "STYLE001",
            severity: "low",
            file: "unknown",
            line: 1,
            label: "style",
            message: "No issues detected (mock)."
          }
        ],
    patches: hasEval
      ? [
          {
            file: "unknown",
            diff: `--- a/example.js
+++ b/example.js
@@
-console.log(eval("2+2"))
+console.log(2+2) // replaced eval`
          }
        ]
      : []
  };
}

export async function runCodeReview(guidelines = "") {
  const diff = getStagedDiff();
  if (!diff) return { findings: [], patches: [], note: "No staged changes. Use git add ." };

  const prompt = buildPrompt(diff, guidelines);
  let raw;
  try {
    raw = await callOllama(prompt);
  } catch {
    console.warn("[AI REVIEW] Ollama not reachable — using mock data.");
    const mocked = mockReview(diff);
    await writeFile(".aicr-report.json", JSON.stringify(mocked, null, 2)).catch(() => {});
    return mocked;
  }

  let out;
  try {
    out = JSON.parse(raw);
  } catch {
    out = {
      findings: [
        {
          id: "LLM_PARSE",
          severity: "low",
          label: "doc",
          message: "Model returned non-JSON output."
        }
      ],
      patches: []
    };
  }

  await writeFile(".aicr-report.json", JSON.stringify(out, null, 2)).catch(() => {});
  return out;
}

export function applyPatch(unifiedDiff) {
  const p = spawnSync("git", ["apply", "-p0"], { input: unifiedDiff, encoding: "utf8" });
  return { applied: p.status === 0, stderr: p.stderr };
}
