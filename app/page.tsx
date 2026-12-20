"use client";

import { useEffect, useState } from "react";
import ClipStudio from "@/components/ClipStudio";
import Connections from "@/components/Connections";
import Publish from "@/components/Publish";
import Scanner from "@/components/Scanner";
import type { ScanReport, SocialStatus } from "@/lib/types";

const REPORT_KEY = "jarvis.scan.v1";

type Tab = "scan" | "clip" | "publish" | "connections";

const REASONS: Record<string, string> = {
  setup: "Manca la configurazione. Apri le istruzioni in Collegamenti.",
  denied: "Hai annullato l’accesso.",
  state: "La sessione è scaduta. Riprova.",
  missing: "Il servizio non ha inviato il permesso. Riprova.",
  error: "Collegamento non riuscito. Riprova.",
};

export default function Page() {
  const [tab, setTab] = useState<Tab>("scan");
  const [status, setStatus] = useState<SocialStatus | null>(null);
  const [report, setReport] = useState<ScanReport | null>(null);
  const [notice, setNotice] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(REPORT_KEY);
      if (saved) setReport(JSON.parse(saved) as ScanReport);
    } catch {
      // dati non validi: si parte vuoti
    }

    const params = new URLSearchParams(window.location.search);
    if (params.get("tab") === "collegamenti") setTab("connections");
    if (params.get("tab") === "clip") setTab("clip");

    const social = params.get("social");
    const result = params.get("result");
    if (social && result) {
      const name = social === "youtube" ? "YouTube" : "TikTok";
      if (result === "connected") {
        setNotice({ kind: "ok", text: `${name} collegato.` });
      } else {
        setNotice({ kind: "error", text: `${name}: ${REASONS[result] ?? "collegamento non riuscito."}` });
      }
    }
    if (params.toString()) {
      window.history.replaceState({}, "", window.location.pathname);
    }
    setReady(true);
  }, []);

  useEffect(() => {
    fetch("/api/social/status", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: SocialStatus | null) => setStatus(data))
      .catch(() => setStatus(null));
  }, []);

  function saveReport(next: ScanReport | null) {
    setReport(next);
    try {
      if (next) window.localStorage.setItem(REPORT_KEY, JSON.stringify(next));
      else window.localStorage.removeItem(REPORT_KEY);
    } catch {
      // spazio non disponibile
    }
  }

  async function refreshStatus() {
    try {
      const res = await fetch("/api/social/status", { cache: "no-store" });
      if (res.ok) setStatus((await res.json()) as SocialStatus);
    } catch {
      // riprova al prossimo giro
    }
  }

  return (
    <div className="app">
      <header className="topbar">
        <div className="topbar-inner">
          <div className="brand">
            <span className="logo" aria-hidden="true">
              ▶
            </span>
            <div>
              <strong>JARVIS YT</strong>
              <span>scansione della nicchia</span>
            </div>
          </div>

          <nav className="tabs" aria-label="Sezioni">
            <button
              type="button"
              className={tab === "scan" ? "tab on" : "tab"}
              onClick={() => setTab("scan")}
            >
              <em>01</em> Scansione
            </button>
            <button
              type="button"
              className={tab === "clip" ? "tab on" : "tab"}
              onClick={() => setTab("clip")}
            >
              <em>02</em> Edit
            </button>
            <button
              type="button"
              className={tab === "publish" ? "tab on" : "tab"}
              onClick={() => setTab("publish")}
            >
              <em>03</em> Pubblica
            </button>
            <button
              type="button"
              className={tab === "connections" ? "tab on" : "tab"}
              onClick={() => setTab("connections")}
            >
              <em>04</em> Collegamenti
            </button>
          </nav>
        </div>
      </header>

      <main className="shell">
        {notice && (
          <div className={`notice ${notice.kind === "error" ? "notice-error" : "notice-ok"}`}>
            {notice.text}
          </div>
        )}

        {!ready ? (
          <div className="card placeholder">
            <div className="spinner" />
          </div>
        ) : tab === "scan" ? (
          <Scanner
            status={status}
            report={report}
            onReport={saveReport}
            onNeedsConnections={() => setTab("connections")}
          />
        ) : tab === "clip" ? (
          <ClipStudio status={status} />
        ) : tab === "publish" ? (
          <Publish status={status} onNeedsConnections={() => setTab("connections")} />
        ) : (
          <Connections status={status} onRefresh={refreshStatus} />
        )}
      </main>

      <footer className="footer">
        <span>JARVIS YT</span>
        <span className="muted tiny">
          Le chiavi restano sul tuo computer. Il report resta nel browser.
        </span>
      </footer>
    </div>
  );
}
