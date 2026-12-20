"use client";

import { useState } from "react";
import type { ScanReport, SocialStatus } from "@/lib/types";
import { compact, dateIt, duration, Thumb } from "./ui";

const PLATFORM_LABEL: Record<string, string> = {
  youtube: "YouTube",
  tiktok: "TikTok",
};

function numberOrDash(value: number): string {
  return value > 0 ? compact(value) : "n.d.";
}

export default function ReportView({
  report,
  status,
  onNeedsConnections,
  eyebrow = "Report della scansione",
}: {
  report: ScanReport;
  status: SocialStatus | null;
  onNeedsConnections: () => void;
  eyebrow?: string;
}) {
  const [aiText, setAiText] = useState<string | null>(null);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);

  const configured = status?.ai.gemini.configured ?? false;
  const maxKeyword = report.keywords[0]?.count ?? 1;
  const topDays = [...report.bestDays].sort((a, b) => b.avgViews - a.avgViews).slice(0, 3);

  async function analyze() {
    setAiLoading(true);
    setAiError(null);
    try {
      const res = await fetch("/api/ai/report", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          niche: report.niche,
          keywords: report.keywords,
          tags: report.tags.map((tag) => tag.word),
          videos: report.videos.map((video) => ({
            title: video.title,
            platform: video.platform,
            views: video.views,
            likes: video.likes,
          })),
          sources: report.sources.map((source) => ({
            platform: source.platform,
            count: source.count,
          })),
          notes: report.notes,
          totalVideos: report.totalVideos,
          medianViews: report.medianViews,
        }),
      });
      const data = (await res.json()) as { text?: string; error?: string };
      if (!res.ok || !data.text) throw new Error(data.error ?? "Analisi non riuscita.");
      setAiText(data.text);
    } catch (caught) {
      setAiError(caught instanceof Error ? caught.message : "Analisi non riuscita.");
    } finally {
      setAiLoading(false);
    }
  }

  return (
    <div className="stack">
      <section className="card report-top">
        <div>
          <span className="eyebrow">{eyebrow}</span>
          <h1>{report.niche}</h1>
          <p className="muted small">
            {report.totalVideos} video · {dateIt(report.createdAt)}
            {report.period ? ` · dal ${dateIt(report.period.from)} al ${dateIt(report.period.to)}` : ""}
          </p>
        </div>
        <div className="source-chips">
          {report.sources.map((source, index) => (
            <span className="source-chip" key={`${source.platform}-${index}`}>
              <span className={`plat plat-${source.platform}`}>
                {source.platform === "youtube" ? "YT" : "TT"}
              </span>
              {source.label}
              <strong>{source.count}</strong>
            </span>
          ))}
        </div>
      </section>

      <section className="kpis">
        <div className="kpi">
          <span className="kpi-label">Video analizzati</span>
          <strong>{report.totalVideos}</strong>
          <span className="kpi-foot">
            {report.sources.length} {report.sources.length === 1 ? "fonte" : "fonti"}
          </span>
        </div>
        <div className="kpi">
          <span className="kpi-label">Viste mediane</span>
          <strong>{numberOrDash(report.medianViews)}</strong>
          <span className="kpi-foot">solo video con viste</span>
        </div>
        <div className="kpi">
          <span className="kpi-label">Engagement</span>
          <strong>{(report.engagementRate * 100).toFixed(1)}%</strong>
          <span className="kpi-foot">like + commenti</span>
        </div>
        <div className="kpi">
          <span className="kpi-label">Formato breve</span>
          <strong>{Math.round(report.shortsShare * 100)}%</strong>
          <span className="kpi-foot">
            {report.avgDurationSec > 0 ? `durata media ${duration(report.avgDurationSec)}` : "durata non disponibile"}
          </span>
        </div>
      </section>

      <div className="scan-grid">
        <section className="card">
          <header className="card-head">
            <div>
              <h2>Video più virali</h2>
              <p className="muted">Ordinati per viste. Se le viste non ci sono, uso i like.</p>
            </div>
          </header>

          {report.videos.length === 0 ? (
            <p className="muted small">Nessun video trovato. Prova un’altra nicchia o un canale.</p>
          ) : (
            <ol className="video-list">
              {report.videos.map((video, index) => (
                <li key={`${video.platform}-${video.id}`} className="video-row">
                  <span className={`rank ${index < 3 ? "rank-top" : ""}`}>{index + 1}</span>
                  <Thumb src={video.thumbnail} title={video.title} className="thumb-row" />
                  <div className="video-info">
                    <a
                      href={video.url}
                      target="_blank"
                      rel="noreferrer"
                      className="video-title"
                    >
                      {video.title}
                    </a>
                    <div className="video-meta">
                      <span className={`plat plat-${video.platform}`}>
                        {PLATFORM_LABEL[video.platform]}
                      </span>
                      <span>{dateIt(video.publishedAt)}</span>
                      {video.durationSec > 0 && <span>{duration(video.durationSec)}</span>}
                      {video.author && <span>{video.author}</span>}
                    </div>
                  </div>
                  <div className="video-views">
                    <strong>
                      {video.views > 0 ? compact(video.views) : compact(video.likes)}
                    </strong>
                    <span>{video.views > 0 ? "viste" : "like"}</span>
                  </div>
                </li>
              ))}
            </ol>
          )}
        </section>

        <aside className="side">
          <section className="card">
            <header className="card-head">
              <h2>Parole chiave più usate</h2>
            </header>
            {report.keywords.length === 0 ? (
              <p className="muted small">Dati insufficienti.</p>
            ) : (
              <div className="kw-list">
                {report.keywords.map((keyword) => (
                  <div className="kw-row" key={keyword.word}>
                    <span>{keyword.word}</span>
                    <em>{keyword.count}</em>
                    <div className="kw-bar">
                      <span style={{ width: `${Math.round((keyword.count / maxKeyword) * 100)}%` }} />
                    </div>
                  </div>
                ))}
              </div>
            )}

            {report.tags.length > 0 && (
              <>
                <h3 className="subhead">Tag più usati</h3>
                <div className="chips">
                  {report.tags.map((tag) => (
                    <span className="chip chip-dim" key={tag.word}>
                      #{tag.word}
                      <em>{tag.count}</em>
                    </span>
                  ))}
                </div>
              </>
            )}
          </section>

          {topDays.length > 0 && (
            <section className="card">
              <header className="card-head">
                <h2>Giorni più forti</h2>
              </header>
              <ul className="mini-list">
                {topDays.map((day) => (
                  <li key={day.day}>
                    <span>{day.day}</span>
                    <strong>{compact(day.avgViews)}</strong>
                  </li>
                ))}
              </ul>
              {report.bestHours.length > 0 && (
                <p className="muted tiny">
                  Orari migliori:{" "}
                  {report.bestHours.map((hour) => `${hour.hour}:00`).join(", ")}
                </p>
              )}
            </section>
          )}

          <section className="card">
            <header className="card-head">
              <h2>Cosa ho fatto</h2>
            </header>
            <ul className="source-list">
              {report.sources.map((source, index) => (
                <li key={`${source.platform}-${index}`}>
                  <strong>{PLATFORM_LABEL[source.platform]}</strong>
                  <span>{source.label}</span>
                  <em>{source.count} video</em>
                  {source.note && <small>{source.note}</small>}
                </li>
              ))}
            </ul>
            {report.notes.length > 0 && (
              <ul className="note-list">
                {report.notes.map((note) => (
                  <li key={note}>{note}</li>
                ))}
              </ul>
            )}
          </section>

          <section className="card ai-box">
            <span className="eyebrow">Lettura AI</span>
            <h2>Cosa fare con questi dati</h2>

            {aiText ? (
              <p className="ai-text">{aiText}</p>
            ) : (
              <p className="muted small">
                Cinque punti su formato, angoli e parole da riusare. Solo dai dati del report.
              </p>
            )}

            {aiError && <div className="notice notice-error">{aiError}</div>}

            {configured ? (
              <button
                className="btn btn-primary btn-wide"
                onClick={() => void analyze()}
                disabled={aiLoading}
              >
                {aiLoading ? "Leggo…" : "Analizza con Gemini"}
              </button>
            ) : (
              <button className="btn btn-ghost btn-wide" onClick={onNeedsConnections}>
                Collega la chiave Gemini
              </button>
            )}
          </section>
        </aside>
      </div>
    </div>
  );
}
