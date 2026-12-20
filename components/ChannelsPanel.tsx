"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";
import type { ChannelCheck, WatchedChannel } from "@/lib/clip-types";
import { compact, dateIt, duration, Thumb } from "./ui";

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

export default function ChannelsPanel() {
  const [channels, setChannels] = useState<WatchedChannel[]>([]);
  const [channelInput, setChannelInput] = useState("");
  const [autoClipNew, setAutoClipNew] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [found, setFound] = useState<ChannelCheck[]>([]);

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
  }, [refreshChannels]);

  async function check() {
    if (channels.length === 0) return;
    setBusy("check");
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/channels/check", { method: "POST" });
      const data = (await res.json()) as { results?: ChannelCheck[]; error?: string };
      if (!res.ok || !data.results) throw new Error(data.error ?? "Controllo non riuscito.");
      setFound(data.results);

      const freshCount = data.results.reduce((sum, item) => sum + item.newVideos.length, 0);
      const started = data.results.reduce((sum, item) => sum + item.startedJobs, 0);
      const errors = data.results.filter((item) => item.error);
      setNotice(
        freshCount > 0
          ? `Trovati ${freshCount} nuovi video${started > 0 ? `, ${started} edit avviati` : ""}.`
          : "Nessun nuovo video.",
      );
      if (errors.length > 0) {
        setError(errors.map((item) => `${item.title}: ${item.error}`).join(" · "));
      }
      await refreshChannels();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Controllo non riuscito.");
    } finally {
      setBusy(null);
    }
  }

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

  return (
    <div className="stack">
      {notice && <div className="notice notice-ok">{notice}</div>}
      {error && <div className="notice notice-error">{error}</div>}

      <section className="card">
        <header className="card-head">
          <div>
            <h2>Canali seguiti</h2>
            <p className="muted">
              L&apos;agente controlla questi canali a ogni giro. Con «Edit automatici» crea gli edit
              dai nuovi video.
            </p>
          </div>
          <button
            type="button"
            className="btn btn-small"
            onClick={() => void check()}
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
    </div>
  );
}
