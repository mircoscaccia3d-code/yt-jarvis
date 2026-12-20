"use client";

import { FormEvent, useEffect, useState } from "react";
import type { Platform, SocialStatus } from "@/lib/types";

type Result = { state: "running" | "ok" | "error"; message?: string; url?: string };

const PLATFORMS: { key: "youtube" | "tiktok"; label: string }[] = [
  { key: "youtube", label: "YouTube" },
  { key: "tiktok", label: "TikTok" },
];

function titleFromFile(name: string): string {
  return name
    .replace(/\.[^.]+$/, "")
    .replace(/[_-]+/g, " ")
    .trim()
    .slice(0, 100);
}

function mb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export default function Publish({
  status,
  onNeedsConnections,
}: {
  status: SocialStatus | null;
  onNeedsConnections: () => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [tags, setTags] = useState("");
  const [privacy, setPrivacy] = useState("public");
  const [schedule, setSchedule] = useState("");
  const [selected, setSelected] = useState({ youtube: true, tiktok: false });
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<Partial<Record<Platform, Result>>>({});

  const available = {
    youtube: Boolean(status?.youtube.connected),
    tiktok: Boolean(status?.tiktok.connected),
  };

  useEffect(() => {
    if (!status) return;
    setSelected((current) => ({ ...current, tiktok: available.tiktok }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status?.tiktok.connected]);

  function chooseFile(next: File | null) {
    setFile(next);
    setResults({});
    setError(null);
    if (next && !title.trim()) setTitle(titleFromFile(next.name));
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!file) {
      setError("Scegli un file video.");
      return;
    }
    if (file.size > 100 * 1024 * 1024) {
      setError("Il video è troppo grande. Massimo 100 MB.");
      return;
    }

    const chosen = PLATFORMS.filter((platform) => selected[platform.key] && available[platform.key]);
    if (chosen.length === 0) {
      setError("Scegli almeno un social.");
      return;
    }
    if (chosen.some((platform) => platform.key === "youtube") && !title.trim()) {
      setError("Scrivi un titolo per YouTube.");
      return;
    }
    if (chosen.some((platform) => platform.key === "tiktok") && !description.trim()) {
      setError("Scrivi una descrizione per TikTok.");
      return;
    }

    const hashtags = tags
      .split(",")
      .map((tag) => tag.trim())
      .filter(Boolean)
      .map((tag) => (tag.startsWith("#") ? tag : `#${tag}`))
      .join(" ");
    const caption = [
      [title.trim(), description.trim()].filter(Boolean).join("\n\n"),
      hashtags,
    ]
      .filter(Boolean)
      .join("\n\n");

    setRunning(true);
    setError(null);
    setResults(Object.fromEntries(chosen.map((platform) => [platform.key, { state: "running" }])));

    for (const platform of chosen) {
      const form = new FormData();
      form.append("file", file);

      if (platform.key === "youtube") {
        form.append("title", title.trim());
        form.append("description", description.trim());
        form.append("tags", tags);
        form.append("privacy", privacy);
        form.append("schedule", schedule);
      } else {
        form.append("caption", caption);
      }

      try {
        const res = await fetch(`/api/publish/${platform.key}`, { method: "POST", body: form });
        const data = (await res.json()) as {
          error?: string;
          url?: string;
          message?: string;
          publishAt?: string | null;
        };
        if (!res.ok) throw new Error(data.error ?? "Pubblicazione non riuscita.");

        setResults((current) => ({
          ...current,
          [platform.key]: {
            state: "ok",
            url: data.url,
            message:
              data.message ??
              (data.publishAt
                ? `Programmato per ${new Date(data.publishAt).toLocaleString("it-IT")}.`
                : "Pubblicato."),
          },
        }));
      } catch (caught) {
        setResults((current) => ({
          ...current,
          [platform.key]: {
            state: "error",
            message: caught instanceof Error ? caught.message : "Pubblicazione non riuscita.",
          },
        }));
      }
    }

    setRunning(false);
  }

  return (
    <div className="stack">
      <section className="hero-scan">
        <span className="eyebrow">Pubblica</span>
        <h1>Un video. Due social.</h1>
        <p className="muted hero-lead">
          Scegli il file, scrivi titolo e descrizione. Poi decidi se pubblicare su YouTube, TikTok
          o entrambi.
        </p>

        <form className="scan-form" onSubmit={submit}>
          <label className="field">
            <span>File video (massimo 100 MB)</span>
            <input
              type="file"
              accept="video/mp4,video/quicktime,video/webm,video/*"
              onChange={(event) => chooseFile(event.target.files?.[0] ?? null)}
              className="file-input"
            />
          </label>
          {file && (
            <p className="file-name">
              {file.name} · {mb(file.size)}
            </p>
          )}

          <label className="field">
            <span>Titolo</span>
            <input
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder="Titolo del video"
              maxLength={100}
            />
          </label>

          <label className="field">
            <span>Descrizione / caption</span>
            <textarea
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              rows={4}
              placeholder="Scrivi cosa succede nel video. Per TikTok diventa la didascalia."
            />
          </label>

          <label className="field">
            <span>Tag (separati da virgola)</span>
            <input
              value={tags}
              onChange={(event) => setTags(event.target.value)}
              placeholder="anime, amv, jujutsu kaisen"
            />
          </label>

          <div className="field-row">
            <label className="field">
              <span>YouTube: visibilità</span>
              <select value={privacy} onChange={(event) => setPrivacy(event.target.value)}>
                <option value="public">Pubblico</option>
                <option value="unlisted">Non elencato</option>
                <option value="private">Privato</option>
              </select>
            </label>
            <label className="field">
              <span>Programma (solo YouTube)</span>
              <input
                type="datetime-local"
                value={schedule}
                onChange={(event) => setSchedule(event.target.value)}
              />
            </label>
          </div>
          {schedule && (
            <p className="muted tiny">
              Con una data futura YouTube tiene il video privato e lo pubblica da solo.
            </p>
          )}

          <div className="publish-platforms">
            <span className="scan-options-label">Dove</span>

            <div className={available.youtube ? "platform-choice on" : "platform-choice"}>
              <label>
                <input
                  type="checkbox"
                  checked={selected.youtube && available.youtube}
                  disabled={!available.youtube}
                  onChange={(event) =>
                    setSelected({ ...selected, youtube: event.target.checked })
                  }
                />
                <span className="plat plat-youtube">YT</span> YouTube
              </label>
              {!available.youtube && (
                <button type="button" className="link" onClick={onNeedsConnections}>
                  collega
                </button>
              )}
            </div>

            <div className={available.tiktok ? "platform-choice on" : "platform-choice"}>
              <label>
                <input
                  type="checkbox"
                  checked={selected.tiktok && available.tiktok}
                  disabled={!available.tiktok}
                  onChange={(event) => setSelected({ ...selected, tiktok: event.target.checked })}
                />
                <span className="plat plat-tiktok">TT</span> TikTok
              </label>
              {!available.tiktok && (
                <button type="button" className="link" onClick={onNeedsConnections}>
                  collega
                </button>
              )}
            </div>
          </div>

          <button className="btn btn-primary btn-wide" disabled={running}>
            {running ? "Pubblico…" : "Pubblica il video"}
          </button>
        </form>

        <p className="muted tiny">
          TikTok: finché l’app non è approvata, il video esce privato e l’account deve essere
          privato. Potrai renderlo pubblico dall’app TikTok. Usa un video verticale 9:16.
        </p>
      </section>

      {error && <div className="notice notice-error">{error}</div>}

      {Object.keys(results).length > 0 && (
        <section className="card">
          <header className="card-head">
            <div>
              <h2>Risultato</h2>
              <p className="muted small">Ogni social ha il suo esito.</p>
            </div>
          </header>
          <ul className="publish-results">
            {PLATFORMS.map((platform) => {
              const result = results[platform.key];
              if (!result) return null;
              return (
                <li key={platform.key} className={`publish-result ${result.state}`}>
                  <span className={`plat plat-${platform.key}`}>{platform.label}</span>
                  <div>
                    <strong>
                      {result.state === "running"
                        ? "Invio in corso…"
                        : result.state === "ok"
                          ? "Pubblicato"
                          : "Errore"}
                    </strong>
                    {result.message && <p className="muted small">{result.message}</p>}
                  </div>
                  {result.url && (
                    <a className="link" href={result.url} target="_blank" rel="noreferrer">
                      Apri
                    </a>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
}
