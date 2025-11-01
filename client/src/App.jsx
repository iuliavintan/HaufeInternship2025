import { useMemo, useRef, useState, useEffect } from "react";
import "./App.css";

export default function App(){
  const [loading, setLoading] = useState(false);
  const [report, setReport] = useState(null);
  const [error, setError] = useState("");
  const [snippet, setSnippet] = useState("");
  const [filename, setFilename] = useState("snippet.js");

  // ---- Refs for editor + gutter (to keep line numbers perfectly in sync)
  const textareaRef = useRef(null);
  const gutterInnerRef = useRef(null);

  // Keep gutter scrolled in sync with the textarea
  function onEditorScroll(e){
    const st = e.currentTarget.scrollTop;
    if (gutterInnerRef.current){
      gutterInnerRef.current.style.transform = `translateY(${-st}px)`;
    }
  }

  // Recompute transform on font-size changes / resize
  useEffect(()=>{
    function handleResize(){
      if (textareaRef.current){
        const st = textareaRef.current.scrollTop;
        if (gutterInnerRef.current){
          gutterInnerRef.current.style.transform = `translateY(${-st}px)`;
        }
      }
    }
    window.addEventListener("resize", handleResize);
    return ()=> window.removeEventListener("resize", handleResize);
  },[]);

  async function runReview(){
    setLoading(true); setError("");
    try{
      const r = await fetch("/api/review");
      const j = await r.json();
      setReport(j);
    }catch(e){
      setError(String(e));
    }finally{
      setLoading(false);
    }
  }

  async function applyPatch(diff){
    try{
      const r = await fetch("/api/apply",{
        method:"POST",
        headers:{ "Content-Type":"application/json" },
        body: JSON.stringify({ diff })
      });
      const j = await r.json();
      if(!j.applied) alert("Patch failed:\n" + (j.stderr || ""));
      await runReview();
    }catch(e){
      alert(String(e)); 
    }
  }

  async function reviewSnippet(){
    setLoading(true); setError("");
    try{
      const base = import.meta.env.VITE_API_URL || ""; // poți seta VITE_API_URL=http://localhost:4000 în .env.local
      const url = base ? `${base}/api/review-snippet` : "/api/review-snippet";

      const r = await fetch(url, {
        method:"POST",
        headers:{ "Content-Type":"application/json" },
        body: JSON.stringify({ filename, code: snippet })
      });

      const text = await r.text();
      let j;
      try { j = JSON.parse(text); }
      catch {
        throw new Error(`Expected JSON, got: ${text?.slice(0,200) || "(empty body)"}`);
      }

      if (r.ok) setReport(j);
      else setError(j.error || `HTTP ${r.status}`);
    }catch(e){
      setError(String(e));
    }finally{
      setLoading(false);
    }
  }

  const findingsByLine = useMemo(()=>{
    const map = new Map();
    const arr = report?.findings || [];
    for (const f of arr){
      const line = Number(f.line || 1);
      if (!map.has(line)) map.set(line, []);
      map.get(line).push(f);
    }
    return map;
  }, [report]);

  const lineCount = Math.max(1, snippet.split("\n").length);
  const lines = useMemo(()=>Array.from({length: lineCount}, (_,i)=>i+1), [lineCount]);

  return (
    <div className="app">
      {/* Top bar */}
      <header className="topbar">
        <div className="brand">
          <div className="logo">⌁</div>
          <div>
            <h1 className="title">AI Code Review</h1>
            <p className="subtitle">quick code review, patches and recommendations</p>
          </div>
        </div>
      </header>

      {/* 3-column Layout: left actions, center editor, right findings */}
      <div className="layout container three">
        {/* Sidebar stânga */}
        <aside className="sidebar card">
          <h2 className="section-title">Acțiuni</h2>

          <button
            onClick={runReview}
            disabled={loading}
            className="btn btn-primary w-full center"
            aria-label="Rulează review pe fișierele staged"
          >
            {loading ? <>Se rulează<span className="dot" /></> : "Run Review (staged)"}
          </button>

          <div className="tips">
            <div className="tip-row"><span className="tip-index">1</span><span>Modify files</span></div>
            <div className="tip-row"><span className="tip-index">2</span><span>run <code className="inline">git add .</code></span></div>
            <div className="tip-row"><span className="tip-index">3</span><span>Click <em>Run Review</em></span></div>
          </div>

          <div className="divider" />

          <div className="small">
            Advice:
            <ul className="bullets">
              <li>keep defs small</li>
              <li>run review often</li>
              <li>apply patches incrementally</li>
            </ul>
          </div>
        </aside>

        {/* Conținut central: Editor + Quick Check */}
        <main className="content stack">
          <section className="card">
            <div className="row">
              <h2 className="section-title">Quick check (lipește codul)</h2>
              <div className="right">
                <label className="label">Filename</label>
                <input
                  value={filename}
                  onChange={e=>setFilename(e.target.value)}
                  className="input"
                  placeholder="snippet.js"
                />
              </div>
            </div>

            {/* Editor cu gutter sincronizat */}
            <div className="codewrap">
              <div className="gutter">
                <div ref={gutterInnerRef} className="gutter-inner">
                  {lines.map((lineNo) => {
                    const has = findingsByLine.get(lineNo);
                    const sev = has?.[0]?.severity || "low"; // low | medium | high
                    return (
                      <div key={lineNo} className={`gutline ${has ? "has" : ""}`}>
                        <span className="lineno">{lineNo}</span>
                        {has && (
                          <span
                            className={`dotmark ${sev}`}
                            title={has.map((h) => h.message).join("\n")}
                          />
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              <textarea
                ref={textareaRef}
                value={snippet}
                onChange={(e) => setSnippet(e.target.value)}
                onScroll={onEditorScroll}
                placeholder="// Paste code here..."
                className="editor"
                aria-label="Editor cod pentru quick check"
              />
            </div>

            <div className="mt-8">
              <button onClick={reviewSnippet} disabled={loading} className="btn btn-success">
                {loading ? "Se analizează…" : "Review Snippet"}
              </button>
            </div>

            {error && <div className="error" role="alert">{error}</div>}
          </section>
        </main>

        {/* Panoul din dreapta: Findings + Patches */}
        <aside className="rightpanel">
          <section className="card stack">
            <h3 className="section-title">Findings</h3>
            <div className="grid">
              {report?.findings?.length ? report.findings.map((f,i)=>(
                <div key={i} className="card">
                  <div className="row">
                    <span className="badge">{f.label || "info"}</span>
                    <span className={`badge severity ${f.severity==="high"?"high":f.severity==="medium"?"med":""}`}>
                      {f.severity || "low"}
                    </span>
                  </div>
                  <div className="fileline">{f.file || filename}:{f.line || "?"}</div>
                  <div className="message">{f.message}</div>
                </div>
              )) : <p className="empty">Nothing yet....</p>}
            </div>
          </section>

          {!!report?.patches?.length && (
            <section className="card stack">
              <h3 className="section-title">Suggested fixes</h3>
              {report.patches.map((p,idx)=>(
                <div key={idx} className="card">
                  <pre className="diff">{p.diff}</pre>
                  <button
                    onClick={()=>applyPatch(p.diff)}
                    className="btn btn-success mt-8"
                  >
                    Apply patch
                  </button>
                </div>
              ))}
            </section>
          )}
        </aside>
      </div>
    </div>
  );
}
