"use client";

import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import type { ChannelCheck, ClipJob, WatchedChannel } from "@/lib/clip-types";
import { formatClock } from "@/lib/transcript";
import type { SocialStatus } from "@/lib/types";
import { compact, dateIt, duration, Thumb } from "./ui";

const STATUS_LABEL: Record<ClipJob["status"], string> = {
  queued: "In coda",
  downloading: "Scarico",
  transcribing: "Trascrivo",
  choosing: "Scelgo gli edit",
  cutting: "Monto",
  done: "Fatto",
  error: "Errore",
};

function isActive(status: ClipJob["status"]): boolean {
  return status !== "done" && status !== "error";
}

function when(iso: string | null): string {
  if (!iso) return "mai";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString("it-IT", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function fileSize(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
  return `${Math.max(1, Math.round(bytes / 1024 ** 2))} MB`;
}

function sourceLabel(anime: string | null, episode: number | null): string {
  const name = anime?.trim() || "Anime da indicare";
  const ep = episode ? `Episodio ${episode}` : "Episodio da indicare";
  return `${name} · ${ep}`;
}

export default function ClipStudio({ status }: { status: SocialStatus | null }) {
  const [channels, setChannels] = useState<WatchedChannel[]>([]);
  const [jobs, setJobs] = useState<ClipJob[]>([]);
  const [channelInput, setChannelInput] = useState("");
  const [autoClipNew, setAutoClipNew] = useState(false);
  const [mode, setMode] = useState<"youtube" | "file">("youtube");
  const [url, setUrl] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [anime, setAnime] = useState("");
  const [episode, setEpisode] = useState("");
  const [subtitles, setSubtitles] = useState(false);
  const [count, setCount] = useState(3);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [found, setFound] = useState<ChannelCheck[]>([]);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const channelsRef = useRef<WatchedChannel[]>([]);
  channelsRef.current = channels;

  const refreshJobs = useCallback(async () => {
    try {
      const res = await fetch("/api/clips", { cache: "no-store" });
      if (!res.ok) return;
      const data = (await res.json()) as { jobs?: ClipJob[] };
      if (data.jobs) setJobs(data.jobs);
    } catch {
      // riprova al prossimo giro
    }
  }, []);

  const refreshChannels = useCallback(async () => {
    try {
      const res = await fetch("/api/channels", { cache: "no-store" });
      if (!res.ok) return;
      const data = (await res.json()) as { channels?: WatchedChannel[] };
      if (data.channels) setChannels(data.channels);
    } catch {
      // riprova al prossimo giro
    }
  }, []);

  useEffect(() => {
    void refreshChannels();
    void refreshJobs();
  }, [refreshChannels, refreshJobs]);

  useEffect(() => {
    const timer = setInterval(() => {
      void refreshJobs();
    }, 2500);
    return () => clearInterval(timer);
  }, [refreshJobs]);

  const check = useCallback(
    async (silent: boolean) => {
      if (channelsRef.current.length === 0) return;
      if (!silent) setBusy("check");
      try {
        const res = await fetch("/api/channels/check", { method: "POST" });
        const data = (await res.json()) as { results?: ChannelCheck[]; error?: string };
        if (!res.ok || !data.results) throw new Error(data.error ?? "Controllo non riuscito.");
        setFound(data.results);

        const freshCount = data.results.reduce((sum, item) => sum + item.newVideos.length, 0);
        const started = data.results.reduce((sum, item) => sum + item.startedJobs, 0);
        const errors = data.results.filter((item) => item.error);

        if (silent) {
          if (freshCount > 0 || started > 0) {
            setNotice(
              `Controllo automatico: ${freshCount} nuovi video${started > 0 ? `, ${started} edit avviati` : ""}.`,
            );
          }
        } else {
          setNotice(freshCount > 0 ? `Trovati ${freshCount} nuovi video.` : "Nessun nuovo video.");
          if (errors.length > 0) {
            setError(errors.map((item) => `${item.title}: ${item.error}`).join(" · "));
          }
        }
        await refreshChannels();
        await refreshJobs();
      } catch (caught) {
        if (!silent) setError(caught instanceof Error ? caught.message : "Controllo non riuscito.");
      } finally {
        if (!silent) setBusy(null);
      }
    },
    [refreshChannels, refreshJobs],
  );

  useEffect(() => {
    const timer = setInterval(() => {
      void check(true);
    }, 5 * 60 * 1000);
    return () => clearInterval(timer);
  }, [check]);

  async function addChannel(event: FormEvent) {
    event.preventDefault();
    if (!channelInput.trim()) {
      setError("Scrivi il link o il nome di un canale.");
      return;
    }
    setBusy("add");
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/channels", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ input: channelInput.trim(), autoClip: autoClipNew }),
      });
      const data = (await res.json()) as { channel?: WatchedChannel; error?: string };
      if (!res.ok || !data.channel) throw new Error(data.error ?? "Canale non aggiunto.");
      setChannelInput("");
      setAutoClipNew(false);
      setNotice(`Ora segui ${data.channel.title}.`);
      await refreshChannels();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Canale non aggiunto.");
    } finally {
      setBusy(null);
    }
  }

  async function startClip(
    targetUrl: string,
    options: { clips?: number; label?: string; anime?: string; episode?: number; subtitles?: boolean } = {},
  ) {
    const clips = options.clips ?? count;
    if (!targetUrl.trim()) {
      setError("Incolla un link YouTube o carica un file dal tuo PC.");
      return;
    }
    setBusy("clip");
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/clips", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          url: targetUrl.trim(),
          clips,
          anime: options.anime,
          episode: options.episode,
          subtitles: options.subtitles ?? subtitles,
        }),
      });
      const data = (await res.json()) as { job?: ClipJob; error?: string };
      if (!res.ok || !data.job) throw new Error(data.error ?? "Non riesco ad avviare l'edit.");
      setUrl("");
      setNotice(
        options.label
          ? `Edit avviati per "${options.label}".`
          : "Edit avviati. Ci vuole qualche minuto.",
      );
      await refreshJobs();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Non riesco ad avviare l'edit.");
    } finally {
      setBusy(null);
    }
  }

  function startUpload() {
    if (!file) {
      setError("Scegli un file video dal tuo PC.");
      return;
    }
    if (!anime.trim()) {
      setError("Scrivi il nome dell'anime.");
      return;
    }
    const episodeNumber = Number(episode);
    if (!Number.isInteger(episodeNumber) || episodeNumber < 1 || episodeNumber > 9999) {
      setError("Scrivi un numero di episodio valido.");
      return;
    }

    setBusy("clip");
    setError(null);
    setNotice(null);
    setUploadProgress(0);

    const params = new URLSearchParams({
      name: file.name,
      anime: anime.trim(),
      episode: String(episodeNumber),
      clips: String(count),
      subtitles: subtitles ? "1" : "0",
    });

    const xhr = new XMLHttpRequest();
    xhr.open("POST", `/api/clips/upload?${params.toString()}`);
    xhr.setRequestHeader("Content-Type", "application/octet-stream");
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) {
        setUploadProgress(Math.min(99, Math.round((event.loaded / event.total) * 100)));
      }
    };
    xhr.onerror = () => {
      setUploadProgress(null);
      setBusy(null);
      setError("Caricamento non riuscito. Controlla il file e riprova.");
    };
    xhr.onload = () => {
      setUploadProgress(null);
      setBusy(null);
      let data: { job?: ClipJob; error?: string } = {};
      try {
        data = JSON.parse(xhr.responseText) as typeof data;
      } catch {
        data = {};
      }
      if (xhr.status < 200 || xhr.status >= 300 || !data.job) {
        setError(data.error ?? "Caricamento non riuscito.");
        return;
      }
      setFile(null);
      if (fileInputRef.current) fileInputRef.current.value = "";
      setAnime("");
      setEpisode("");
      setNotice("File caricato. L'edit è in coda: ci vuole qualche minuto.");
      void refreshJobs();
    };
    xhr.send(file);
  }

  async function toggleAuto(channel: WatchedChannel) {
    setError(null);
    try {
      const res = await fetch("/api/channels", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: channel.id, autoClip: !channel.autoClip }),
      });
      if (!res.ok) throw new Error("Non riesco a cambiare l'impostazione.");
      await refreshChannels();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Errore.");
    }
  }

  async function removeChannel(id: string) {
    setBusy(`remove-${id}`);
    try {
      await fetch(`/api/channels?id=${encodeURIComponent(id)}`, { method: "DELETE" });
      await refreshChannels();
    } finally {
      setBusy(null);
    }
  }

  async function removeJob(id: string) {
    setBusy(`job-${id}`);
    try {
      await fetch(`/api/clips/${id}`, { method: "DELETE" });
      await refreshJobs();
    } finally {
      setBusy(null);
    }
  }

  function changeMode(next: "youtube" | "file") {
    setMode(next);
    setError(null);
    setNotice(null);
  }

  return (
    <div className="stack">
      <section className="hero-scan">
        <span className="eyebrow">Studio edit</span>
        <h1>Dall&apos;anime all&apos;edit verticale.</h1>
        <p className="muted hero-lead">
          Incolla un link YouTube o carica un file dal tuo PC. Analizzo audio, scene e dialoghi,
          scelgo gli edit più importanti e ti dico da quale anime ed episodio vengono. Poi li monto
          in 9:16 con zoom, flash, colore e titolo. Tutto sul tuo PC, senza abbonamento.
        </p>

        <form
          className="scan-form"
          onSubmit={(event) => {
            event.preventDefault();
            if (mode === "file") {
              startUpload();
            } else {
              const episodeNumber = Number(episode);
              void startClip(url, {
                clips: count,
                anime: anime.trim() || undefined,
                episode: Number.isInteger(episodeNumber) && episodeNumber >= 1 ? episodeNumber : undefined,
                subtitles,
              });
            }
          }}
        >
          <div className="clip-modes" role="tablist" aria-label="Tipo di sorgente">
            <button
              type="button"
              role="tab"
              aria-selected={mode === "youtube"}
              className={mode === "youtube" ? "clip-mode on" : "clip-mode"}
              onClick={() => changeMode("youtube")}
            >
              Link YouTube
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === "file"}
              className={mode === "file" ? "clip-mode on" : "clip-mode"}
              onClick={() => changeMode("file")}
            >
              Carica file dal PC
            </button>
          </div>

          {mode === "youtube" ? (
            <label className="field">
              <span>Link del video YouTube</span>
              <input
                value={url}
                onChange={(event) => setUrl(event.target.value)}
                placeholder="https://www.youtube.com/watch?v=..."
                autoComplete="off"
              />
            </label>
          ) : (
            <label className="field">
              <span>File video dal PC (MP4, MKV, WEBM, MOV…)</span>
              <input
                ref={fileInputRef}
                className="file-input"
                type="file"
                accept="video/*,.mp4,.mkv,.webm,.mov,.m4v,.avi,.ts"
                onChange={(event) => setFile(event.target.files?.[0] ?? null)}
              />
              {file && (
                <span className="file-name" style={{ marginTop: 2 }}>
                  {file.name} · {fileSize(file.size)}
                </span>
              )}
            </label>
          )}

          <div className="clip-form-row clip-form-three">
            <label className="field">
              <span>Anime {mode === "youtube" ? "(facoltativo)" : ""}</span>
              <input
                value={anime}
                onChange={(event) => setAnime(event.target.value)}
                placeholder="Es. One Piece"
                autoComplete="off"
              />
            </label>
            <label className="field">
              <span>Episodio {mode === "youtube" ? "(facoltativo)" : ""}</span>
              <input
                type="number"
                min={1}
                max={9999}
                value={episode}
                onChange={(event) => setEpisode(event.target.value)}
                placeholder="Es. 1100"
              />
            </label>
            <label className="field">
              <span>Edit da creare</span>
              <select value={count} onChange={(event) => setCount(Number(event.target.value))}>
                {[1, 2, 3, 4, 5].map((value) => (
                  <option key={value} value={value}>
                    {value}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="clip-form-options">
            <label className="toggle">
              <input
                type="checkbox"
                checked={subtitles}
                onChange={(event) => setSubtitles(event.target.checked)}
              />
              Aggiungi anche i sottotitoli
            </label>
            <span className="muted tiny">
              {mode === "file"
                ? "Anime ed episodio servono per la classifica e per la scritta sull'edit."
                : "Se lasci vuoti anime ed episodio, provo a ricavarli dal titolo del video."}
            </span>
          </div>

          <button
            className="btn btn-primary btn-wide"
            disabled={busy === "clip"}
          >
            {uploadProgress !== null
              ? `Carico il file… ${uploadProgress}%`
              : busy === "clip"
                ? "Avvio…"
                : mode === "file"
                  ? "Carica e crea gli edit"
                  : "Crea gli edit"}
          </button>
        </form>

        {status?.clips && !status.clips.ready && (
          <div className="notice notice-error" style={{ marginTop: 14 }}>
            Mancano: {status.clips.missing.join(", ")}.
          </div>
        )}
        {status?.clips?.ready && (
          <p className="muted tiny" style={{ marginTop: 12 }}>
            Strumenti pronti: yt-dlp, ffmpeg, Whisper e Ollama ({status.clips.model}). Il video
            scaricato o caricato viene eliminato appena gli edit sono pronti.
          </p>
        )}
      </section>

      {notice && <div className="notice notice-ok">{notice}</div>}
      {error && <div className="notice notice-error">{error}</div>}

      <section className="card">
        <header className="card-head">
          <div>
            <h2>Canali seguiti</h2>
            <p className="muted">
              Controllo i nuovi video ogni 5 minuti mentre questa pagina è aperta.
            </p>
          </div>
          <button
            type="button"
            className="btn btn-small"
            onClick={() => void check(false)}
            disabled={busy === "check" || channels.length === 0}
          >
            {busy === "check" ? "Controllo…" : "Controlla ora"}
          </button>
        </header>

        <form className="scan-form clip-channel-form" onSubmit={addChannel}>
          <div className="clip-form-row">
            <label className="field">
              <span>Link o @nome del canale</span>
              <input
                value={channelInput}
                onChange={(event) => setChannelInput(event.target.value)}
                placeholder="@canale o https://youtube.com/@canale"
                autoComplete="off"
              />
            </label>
            <div className="clip-form-button">
              <button className="btn btn-primary btn-wide" disabled={busy === "add"}>
                {busy === "add" ? "Cerco…" : "Segui canale"}
              </button>
            </div>
          </div>
          <label className="toggle">
            <input
              type="checkbox"
              checked={autoClipNew}
              onChange={(event) => setAutoClipNew(event.target.checked)}
            />
            Crea gli edit automaticamente quando esce un nuovo video
          </label>
        </form>

        {channels.length === 0 ? (
          <p className="muted small" style={{ marginTop: 14 }}>
            Nessun canale seguito. Aggiungi un canale per trovare i nuovi video.
          </p>
        ) : (
          <ul className="watch-list">
            {channels.map((channel) => (
              <li className="watch-row" key={channel.id}>
                <Thumb src={channel.thumbnail} title={channel.title} />
                <div className="watch-info">
                  <strong>{channel.title}</strong>
                  <span className="muted tiny">
                    {channel.handle ?? "Canale YouTube"} · {compact(channel.subscribers)} iscritti ·
                    ultimo controllo: {when(channel.lastCheckedAt)}
                  </span>
                </div>
                <div className="watch-actions">
                  <label className="toggle">
                    <input
                      type="checkbox"
                      checked={channel.autoClip}
                      onChange={() => void toggleAuto(channel)}
                    />
                    Edit automatici
                  </label>
                  <button
                    type="button"
                    className="btn btn-small btn-ghost"
                    disabled={busy === `remove-${channel.id}`}
                    onClick={() => void removeChannel(channel.id)}
                  >
                    {busy === `remove-${channel.id}` ? "Rimuovo…" : "Rimuovi"}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {found.some((item) => item.newVideos.length > 0 || item.error) && (
        <section className="card">
          <header className="card-head">
            <div>
              <h2>Risultato del controllo</h2>
              <p className="muted small">I nuovi video trovati nei canali che segui.</p>
            </div>
          </header>
          <div className="stack">
            {found.map((item) => (
              <div key={item.channelId}>
                {item.error ? (
                  <div className="notice notice-error">
                    {item.title}: {item.error}
                  </div>
                ) : item.newVideos.length === 0 ? (
                  <p className="muted small">{item.title}: nessun nuovo video.</p>
                ) : (
                  <>
                    <p className="muted small" style={{ marginBottom: 8 }}>
                      <strong>{item.title}</strong> · {item.newVideos.length} nuovi video
                      {item.startedJobs > 0
                        ? ` · ${item.startedJobs} edit avviati in automatico`
                        : ""}
                    </p>
                    <ul className="new-videos">
                      {item.newVideos.map((video) => (
                        <li className="new-video" key={video.id}>
                          <Thumb src={video.thumbnail} title={video.title} />
                          <div className="new-video-info">
                            <a href={video.url} target="_blank" rel="noreferrer">
                              {video.title}
                            </a>
                            <span>
                              {dateIt(video.publishedAt)} · {duration(video.durationSec)} ·{" "}
                              {compact(video.views)} viste
                            </span>
                          </div>
                          <button
                            type="button"
                            className="btn btn-small btn-primary"
                            disabled={busy === "clip"}
                            onClick={() =>
                              void startClip(video.url, { clips: count, label: video.title })
                            }
                          >
                            Crea edit
                          </button>
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      <section className="stack">
        <div className="card-head clip-jobs-head">
          <div>
            <h2>Lavori</h2>
            <p className="muted small">
              Il montaggio richiede qualche minuto. Puoi continuare a usare il sito.
            </p>
          </div>
        </div>

        {jobs.length === 0 ? (
          <div className="card placeholder">
            <h2>Ancora nessun edit</h2>
            <p className="muted">
              Incolla un link YouTube o carica un file qui sopra, oppure aggiungi un canale da
              seguire.
            </p>
          </div>
        ) : (
          <div className="job-list">
            {jobs.map((job) => (
              <article className="card job-card" key={job.id}>
                <div className="job-head">
                  <div>
                    <div className="job-title">{job.title}</div>
                    <div className="job-meta">
                      <span
                        className={`job-status ${
                          job.status === "done" ? "done" : job.status === "error" ? "error" : "active"
                        }`}
                      >
                        {STATUS_LABEL[job.status]}
                      </span>
                      {job.sourceType === "file" ? (
                        <span>file dal PC</span>
                      ) : (
                        job.channel && <span>{job.channel}</span>
                      )}
                      {job.durationSec > 0 && <span>{duration(job.durationSec)}</span>}
                      {job.transcriptSource && (
                        <span>
                          {job.transcriptSource === "youtube" ? "sottotitoli YouTube" : "Whisper"}
                        </span>
                      )}
                      {job.sourceType === "youtube" ? (
                        <a className="link" href={job.sourceUrl} target="_blank" rel="noreferrer">
                          video originale
                        </a>
                      ) : (
                        <span>{job.fileName ?? "file caricato"}</span>
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn btn-small btn-ghost"
                    disabled={busy === `job-${job.id}`}
                    onClick={() => void removeJob(job.id)}
                  >
                    Elimina
                  </button>
                </div>

                {isActive(job.status) && (
                  <div className="job-progress">
                    <div className="progress-track">
                      <span
                        className="progress-fill"
                        style={{ width: `${Math.max(3, Math.min(100, job.progress))}%` }}
                      />
                    </div>
                    <p className="job-step">{job.step}</p>
                  </div>
                )}

                {job.status === "error" && job.error && (
                  <div className="notice notice-error clip-job-error">{job.error}</div>
                )}

                {job.clips.length > 0 && (
                  <>
                    <div className="top-edits">
                      <h3 className="top-edits-title">Edit più importanti</h3>
                      <ol className="top-edits-list">
                        {[...job.clips]
                          .sort((a, b) => a.index - b.index)
                          .map((clip) => (
                            <li className="top-edit" key={clip.index}>
                              <span className="top-edit-rank">#{clip.index}</span>
                              <div className="top-edit-text">
                                <strong>{clip.title}</strong>
                                <span className="top-edit-source">
                                  {sourceLabel(clip.anime ?? job.anime, clip.episode ?? job.episode)} ·
                                  inizia a {formatClock(clip.start)}
                                </span>
                              </div>
                              <span className="top-edit-score">
                                importanza {clip.importance}/100
                              </span>
                            </li>
                          ))}
                      </ol>
                    </div>

                    <div className="clip-grid">
                      {job.clips.map((clip) => (
                        <div className="clip-card" key={clip.index}>
                          {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
                          <video src={clip.url} controls preload="metadata" playsInline />
                          <div className="clip-body">
                            <span className="clip-source">
                              {sourceLabel(clip.anime ?? job.anime, clip.episode ?? job.episode)}
                            </span>
                            <h3>
                              #{clip.index} · {clip.title}
                            </h3>
                            {clip.hook && <p className="clip-hook">{clip.hook}</p>}
                            {clip.caption && <p className="clip-caption">{clip.caption}</p>}
                            {clip.reason && <p className="clip-reason">{clip.reason}</p>}
                            {clip.hashtags.length > 0 && (
                              <div className="clip-tags">
                                {clip.hashtags.map((tag) => (
                                  <span key={tag}>#{tag}</span>
                                ))}
                              </div>
                            )}
                            <div className="job-meta">
                              <span className="clip-score">importanza {clip.importance}/100</span>
                              <span>{duration(clip.durationSec)}</span>
                              <span>da {formatClock(clip.start)}</span>
                            </div>
                            <div className="clip-actions">
                              <a
                                className="btn btn-small btn-primary"
                                href={clip.url}
                                download={clip.file}
                              >
                                Scarica
                              </a>
                              <a
                                className="btn btn-small btn-ghost"
                                href={clip.url}
                                target="_blank"
                                rel="noreferrer"
                              >
                                Apri
                              </a>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </>
                )}
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
