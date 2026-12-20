"use client";

import { FormEvent, useState } from "react";
import type { ScanReport, SocialStatus } from "@/lib/types";
import ReportView from "./ReportView";

export default function Scanner({
  status,
  report,
  onReport,
  onNeedsConnections,
}: {
  status: SocialStatus | null;
  report: ScanReport | null;
  onReport: (report: ScanReport | null) => void;
  onNeedsConnections: () => void;
}) {
  const [niche, setNiche] = useState(report?.niche ?? "");
  const [references, setReferences] = useState("");
  const [tiktok, setTiktok] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const tiktokReady = status?.tiktok.connected ?? false;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!niche.trim()) {
      setError("Scrivi la nicchia da analizzare.");
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/scan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          niche: niche.trim(),
          references: references
            .split(/[\n,]+/)
            .map((item) => item.trim())
            .filter(Boolean),
          tiktok: tiktok && tiktokReady,
        }),
      });
      const data = (await res.json()) as { report?: ScanReport; error?: string };
      if (!res.ok || !data.report) throw new Error(data.error ?? "Scansione non riuscita.");
      onReport(data.report);
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Scansione non riuscita.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="stack">
      <section className="hero-scan">
        <span className="eyebrow">Scansione della nicchia</span>
        <h1>Dimmi la nicchia. Ti mostro cosa funziona.</h1>
        <p className="muted hero-lead">
          Leggo i video più visti su YouTube e i tuoi video su TikTok. Poi estraggo i video più
          virali e le parole chiave più usate.
        </p>

        <form className="scan-form" onSubmit={submit}>
          <label className="field">
            <span>La nicchia</span>
            <input
              value={niche}
              onChange={(event) => setNiche(event.target.value)}
              placeholder="Es: anime edit, finanza personale, ricette veloci"
              autoComplete="off"
            />
          </label>

          <label className="field">
            <span>Canali YouTube di riferimento (facoltativo)</span>
            <textarea
              value={references}
              onChange={(event) => setReferences(event.target.value)}
              rows={2}
              placeholder="@canale1, @canale2 — se vuoto cerco io nella nicchia"
            />
          </label>

          <div className="scan-options">
            <span className="scan-options-label">Fonti</span>
            <span className="source-toggle on">
              <span className="plat plat-youtube">YT</span> YouTube
            </span>
            {tiktokReady ? (
              <label className="source-toggle on">
                <input
                  type="checkbox"
                  checked={tiktok}
                  onChange={(event) => setTiktok(event.target.checked)}
                />
                <span className="plat plat-tiktok">TT</span> TikTok
              </label>
            ) : (
              <span className="source-toggle">
                <span className="plat plat-tiktok">TT</span> TikTok
                <button type="button" className="link" onClick={onNeedsConnections}>
                  collega
                </button>
              </span>
            )}
          </div>

          <button className="btn btn-primary btn-wide" disabled={loading}>
            {loading ? "Scansiono…" : "Scansiona la nicchia"}
          </button>
        </form>

        <p className="muted tiny">
          TikTok legge solo i tuoi contenuti. Per leggere quelli di altri account servono permessi
          che TikTok non dà gratis.
        </p>
      </section>

      {error && <div className="notice notice-error">{error}</div>}

      {loading && (
        <section className="card placeholder">
          <div className="spinner" />
          <h2>Leggo la nicchia…</h2>
          <p className="muted">Raccolgo video, titoli, tag e numeri. Poi preparo il report.</p>
        </section>
      )}

      {!loading && report && (
        <ReportView
          key={report.createdAt}
          report={report}
          status={status}
          onNeedsConnections={onNeedsConnections}
        />
      )}

      {!loading && !report && (
        <section className="features">
          <article className="card">
            <span className="feature-num">01</span>
            <h3>Video più virali</h3>
            <p className="muted">
              Ordino i contenuti per viste e like. Vedi subito cosa ha funzionato.
            </p>
          </article>
          <article className="card">
            <span className="feature-num">02</span>
            <h3>Parole chiave più usate</h3>
            <p className="muted">
              Estraggo le parole e i tag che tornano nei titoli e nelle descrizioni.
            </p>
          </article>
          <article className="card">
            <span className="feature-num">03</span>
            <h3>Lettura della nicchia</h3>
            <p className="muted">
              Gemini legge il report e ti dà cinque punti pratici.
            </p>
          </article>
        </section>
      )}
    </div>
  );
}
