"use client";

import { useEffect, useState } from "react";
import { Thumb, dateIt, duration } from "./ui";

type MadeVideo = {
  key: string;
  status: "published" | "error" | "missing";
  jobId: string;
  clipIndex: number;
  title: string;
  videoId?: string;
  url?: string;
  privacy?: string;
  error?: string;
  at: string;
  anime?: string | null;
  episode?: number | null;
  caption?: string;
  hashtags?: string[];
  durationSec?: number | null;
  sourceTitle?: string | null;
  sourceUrl?: string | null;
};

function when(iso: string | null): string {
  if (!iso) return "non ancora fatto";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString("it-IT", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default function VideosMade() {
  const [entries, setEntries] = useState<MadeVideo[]>([]);
  const [lastRunAt, setLastRunAt] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/videos", { cache: "no-store" });
      const data = (await res.json()) as {
        entries?: MadeVideo[];
        lastRunAt?: string | null;
        error?: string;
      };
      if (!res.ok) throw new Error(data.error ?? "Elenco non disponibile.");
      setEntries(data.entries ?? []);
      setLastRunAt(data.lastRunAt ?? null);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Elenco non disponibile.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  return (
    <div className="stack">
      <section className="hero-scan">
        <span className="eyebrow">Video fatti e caricati</span>
        <h1>Gli edit creati dall&apos;agente.</h1>
        <p className="muted hero-lead">
          L&apos;agente sceglie un video della nicchia, crea gli edit in italiano e li pubblica in
          pubblico sul tuo canale. Qui trovi cosa ha caricato.
        </p>
        <p className="muted tiny">
          Ultimo giro: {when(lastRunAt)}
          {entries.length > 0 ? ` · ${entries.length} video` : ""}
        </p>
      </section>

      {error && <div className="notice notice-error">{error}</div>}

      {loading ? (
        <section className="card placeholder">
          <div className="spinner" />
          <h2>Leggo i video…</h2>
        </section>
      ) : entries.length === 0 ? (
        <section className="card placeholder">
          <h2>Ancora nessun video</h2>
          <p className="muted">
            L&apos;agente parte da solo ogni giorno. Appena carica un edit, lo trovi qui.
          </p>
        </section>
      ) : (
        <div className="stack">
          {entries.map((entry) => {
            const thumb = entry.videoId
              ? `https://i.ytimg.com/vi/${entry.videoId}/hqdefault.jpg`
              : null;
            const statusLabel =
              entry.status === "published"
                ? entry.privacy === "public"
                  ? "Pubblico"
                  : entry.privacy === "unlisted"
                    ? "Non elencato"
                    : "Privato"
                : entry.status === "missing"
                  ? "File mancante"
                  : "Non pubblicato";
            return (
              <article className="card video-made" key={entry.key}>
                <Thumb src={thumb} title={entry.title} />
                <div className="video-made-info">
                  <div className="video-made-top">
                    <strong className="video-made-title">{entry.title}</strong>
                    <span
                      className={`job-status ${entry.status === "published" ? "done" : "error"}`}
                    >
                      {statusLabel}
                    </span>
                  </div>
                  <span className="muted tiny">
                    {when(entry.at)}
                    {entry.anime ? ` · ${entry.anime}` : ""}
                    {entry.episode ? ` · Episodio ${entry.episode}` : ""}
                    {entry.durationSec ? ` · ${duration(entry.durationSec)}` : ""}
                  </span>
                  {entry.caption && (
                    <p className="muted small" style={{ margin: 0 }}>
                      {entry.caption}
                    </p>
                  )}
                  {entry.hashtags && entry.hashtags.length > 0 && (
                    <div className="chips">
                      {entry.hashtags.map((tag) => (
                        <span className="chip chip-dim" key={tag}>
                          #{tag.replace(/^#/, "")}
                        </span>
                      ))}
                    </div>
                  )}
                  {entry.error && <div className="notice notice-error">{entry.error}</div>}
                  <div className="video-made-actions">
                    {entry.url && (
                      <a
                        className="btn btn-small btn-primary"
                        href={entry.url}
                        target="_blank"
                        rel="noreferrer"
                      >
                        Apri su YouTube
                      </a>
                    )}
                    {entry.sourceUrl && (
                      <a
                        className="btn btn-small btn-ghost"
                        href={entry.sourceUrl}
                        target="_blank"
                        rel="noreferrer"
                      >
                        Video di partenza
                      </a>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
