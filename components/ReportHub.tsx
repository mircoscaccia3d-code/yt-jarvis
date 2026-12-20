"use client";

import { useCallback, useEffect, useState } from "react";
import type { ScanReport, SocialStatus } from "@/lib/types";
import ChannelsPanel from "./ChannelsPanel";
import ReportView from "./ReportView";
import Scanner from "./Scanner";
import { full } from "./ui";

type Mode = "me" | "others";

type MyChannel = {
  id: string;
  title: string;
  thumbnail: string | null;
  subscribers: number;
  views: number;
  videoCount: number;
  url: string;
};

export default function ReportHub({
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
  const [mode, setMode] = useState<Mode>("me");
  const [mine, setMine] = useState<{ channel: MyChannel; report: ScanReport } | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadMine = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/report/me", { cache: "no-store" });
      const data = (await res.json()) as {
        channel?: MyChannel;
        report?: ScanReport;
        error?: string;
      };
      if (!res.ok || !data.channel || !data.report) {
        throw new Error(data.error ?? "Report non riuscito.");
      }
      setMine({ channel: data.channel, report: data.report });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Report non riuscito.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (mode !== "me" || !status || mine || loading) return;
    if (!status.youtube.connected) return;
    void loadMine();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, status]);

  const connected = status?.youtube.connected ?? false;

  return (
    <div className="stack">
      <div className="clip-modes" role="tablist" aria-label="Tipo di report">
        <button
          type="button"
          role="tab"
          aria-selected={mode === "me"}
          className={mode === "me" ? "clip-mode on" : "clip-mode"}
          onClick={() => setMode("me")}
        >
          Il tuo canale
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === "others"}
          className={mode === "others" ? "clip-mode on" : "clip-mode"}
          onClick={() => setMode("others")}
        >
          Altri canali
        </button>
      </div>

      {mode === "me" ? (
        <>
          {!connected && !mine && !loading ? (
            <section className="card placeholder">
              <h2>Collega YouTube</h2>
              <p className="muted">
                Per vedere il report del tuo canale, collega il canale nella sezione Collegamenti.
              </p>
              <button className="btn btn-primary" onClick={onNeedsConnections}>
                Vai a Collegamenti
              </button>
            </section>
          ) : null}

          {loading && (
            <section className="card placeholder">
              <div className="spinner" />
              <h2>Leggo il tuo canale…</h2>
              <p className="muted">Scarico gli ultimi video e i loro numeri.</p>
            </section>
          )}

          {error && (
            <div className="notice notice-error">
              {error}{" "}
              <button type="button" className="link" onClick={() => void loadMine()}>
                Riprova
              </button>
            </div>
          )}

          {mine && !loading && (
            <>
              <section className="card my-channel">
                <div className="my-channel-avatar">
                  {mine.channel.thumbnail ? <img src={mine.channel.thumbnail} alt="" /> : null}
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <span className="eyebrow">Il tuo canale</span>
                  <h2 style={{ margin: "2px 0" }}>{mine.channel.title}</h2>
                  <p className="muted small">
                    {full(mine.channel.subscribers)} iscritti · {full(mine.channel.views)}{" "}
                    visualizzazioni · {full(mine.channel.videoCount)} video
                  </p>
                </div>
                <div className="video-made-actions">
                  <button
                    type="button"
                    className="btn btn-small btn-ghost"
                    onClick={() => void loadMine()}
                    disabled={loading}
                  >
                    Aggiorna
                  </button>
                  <a
                    className="btn btn-small btn-ghost"
                    href={mine.channel.url}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Apri su YouTube
                  </a>
                </div>
              </section>

              {mine.report.totalVideos === 0 ? (
                <div className="notice">Il canale non ha ancora video pubblici da analizzare.</div>
              ) : (
                <ReportView
                  key={`me-${mine.report.createdAt}`}
                  report={mine.report}
                  status={status}
                  onNeedsConnections={onNeedsConnections}
                  eyebrow="Report del tuo canale"
                />
              )}
            </>
          )}
        </>
      ) : (
        <>
          <Scanner
            status={status}
            report={report}
            onReport={onReport}
            onNeedsConnections={onNeedsConnections}
          />
          <ChannelsPanel />
        </>
      )}
    </div>
  );
}
