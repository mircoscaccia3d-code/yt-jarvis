"use client";

import { useEffect, useState } from "react";
import type { ConnectionInfo, SocialStatus } from "@/lib/types";

function State({ info }: { info: ConnectionInfo | undefined }) {
  if (!info) return <span className="conn-state">Controllo…</span>;
  return (
    <span className={info.connected ? "conn-state on" : "conn-state"}>
      {info.connected ? "Collegato" : info.configured ? "Non collegato" : "Da configurare"}
    </span>
  );
}

export default function Connections({
  status,
  onRefresh,
}: {
  status: SocialStatus | null;
  onRefresh: () => Promise<void>;
}) {
  const [origin, setOrigin] = useState("http://localhost:3000");
  const [busy, setBusy] = useState<string | null>(null);
  const [key, setKey] = useState("");
  const [secret, setSecret] = useState("");
  const [keyNote, setKeyNote] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    setOrigin(window.location.origin);
  }, []);

  async function disconnect(service: "youtube" | "tiktok") {
    setBusy(service);
    try {
      await fetch(`/api/${service}/disconnect`, { method: "POST" });
      await onRefresh();
    } finally {
      setBusy(null);
    }
  }

  async function saveKeys() {
    setBusy("keys");
    setKeyNote(null);
    try {
      const res = await fetch("/api/tiktok/setup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key, secret }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error ?? "Salvataggio non riuscito.");
      setSecret("");
      setKeyNote({ ok: true, text: "Chiavi salvate. Ora premi “Collega TikTok”." });
      await onRefresh();
    } catch (caught) {
      setKeyNote({
        ok: false,
        text: caught instanceof Error ? caught.message : "Salvataggio non riuscito.",
      });
    } finally {
      setBusy(null);
    }
  }

  const yt = status?.youtube;
  const tt = status?.tiktok;

  return (
    <div className="stack">
      <section className="hero-scan">
        <span className="eyebrow">Collegamenti</span>
        <h1>Collega YouTube e TikTok.</h1>
        <p className="muted hero-lead">
          YouTube serve per il canale, la scansione e la pubblicazione. TikTok legge i tuoi video
          e li pubblica. Gemini scrive la lettura del report. Le chiavi restano nel file{" "}
          <code>.env.local</code>, sul tuo computer.
        </p>
      </section>

      <section className="stack">
        <div className="section-title">
          <h2>Social</h2>
          <span className="muted small">La scansione YouTube funziona con la chiave YouTube.</span>
        </div>

        <div className="conn-grid">
          <article className="conn-card card">
            <div className="conn-head">
              <span className={yt?.connected ? "conn-dot on" : "conn-dot"} />
              <h2>YouTube</h2>
              <State info={yt} />
            </div>
            {yt?.connected ? (
              <p className="muted">
                Canale: <strong>{yt.name ?? "collegato"}</strong>. L&apos;agente pubblica gli edit
                sul tuo canale.
              </p>
            ) : (
              <p className="muted">
                Collega il canale per pubblicare. La scansione YouTube usa la chiave YouTube.
              </p>
            )}
            <div className="conn-actions">
              {yt?.configured && !yt.connected && (
                <a className="btn btn-small btn-primary" href="/api/youtube/auth">
                  Collega YouTube
                </a>
              )}
              {yt?.connected && (
                <button
                  className="btn btn-small btn-ghost"
                  disabled={busy === "youtube"}
                  onClick={() => void disconnect("youtube")}
                >
                  {busy === "youtube" ? "Scollego…" : "Scollega"}
                </button>
              )}
            </div>
            {!yt?.configured && (
              <details className="setup-box">
                <summary>Come si collega</summary>
                <ol>
                  <li>Crea un progetto su Google Cloud e attiva YouTube Data API v3.</li>
                  <li>
                    Crea credenziali OAuth e aggiungi il redirect:
                    <span className="redirect">{origin}/api/youtube/callback</span>
                  </li>
                  <li>
                    Scrivi in <code>.env.local</code>: <code>GOOGLE_CLIENT_ID</code>,{" "}
                    <code>GOOGLE_CLIENT_SECRET</code> e <code>YOUTUBE_API_KEY</code>.
                  </li>
                  <li>Riavvia il sito e riprova.</li>
                </ol>
              </details>
            )}
          </article>

          <article className="conn-card card">
            <div className="conn-head">
              <span className={tt?.connected ? "conn-dot on" : "conn-dot"} />
              <h2>TikTok</h2>
              <State info={tt} />
            </div>
            {tt?.connected ? (
              <p className="muted">
                Account: <strong>{tt.name ?? "collegato"}</strong>. Leggo i tuoi video e li pubblico;
                l&apos;agente pubblica anche gli edit su TikTok.
              </p>
            ) : (
              <p className="muted">
                Leggo i tuoi video e li pubblico. Serve un’app TikTok approvata per la
                pubblicazione.
              </p>
            )}
            <div className="conn-actions">
              {tt?.configured && !tt.connected && (
                <a className="btn btn-small btn-primary" href="/api/tiktok/auth">
                  Collega TikTok
                </a>
              )}
              {tt?.connected && (
                <button
                  className="btn btn-small btn-ghost"
                  disabled={busy === "tiktok"}
                  onClick={() => void disconnect("tiktok")}
                >
                  {busy === "tiktok" ? "Scollego…" : "Scollega"}
                </button>
              )}
            </div>
            {!tt?.configured && (
              <form
                className="tt-keys"
                onSubmit={(event) => {
                  event.preventDefault();
                  void saveKeys();
                }}
              >
                <p className="muted small">
                  Incolla qui le due chiavi dell’app TikTok. Le salvo io in {" "}
                  <code>.env.local</code>.
                </p>
                <label className="field">
                  <span>CLIENT KEY</span>
                  <input
                    value={key}
                    onChange={(event) => setKey(event.target.value)}
                    placeholder="Client key"
                    autoComplete="off"
                  />
                </label>
                <label className="field">
                  <span>CLIENT SECRET</span>
                  <input
                    type="password"
                    value={secret}
                    onChange={(event) => setSecret(event.target.value)}
                    placeholder="Client secret"
                    autoComplete="off"
                  />
                </label>
                <button
                  className="btn btn-small btn-primary"
                  type="submit"
                  disabled={busy === "keys"}
                >
                  {busy === "keys" ? "Salvo…" : "Salva chiavi"}
                </button>
                {keyNote &&
                  (keyNote.ok ? (
                    <p className="muted small">{keyNote.text}</p>
                  ) : (
                    <div className="notice notice-error">{keyNote.text}</div>
                  ))}
              </form>
            )}

            {!tt?.configured && (
              <details className="setup-box">
                <summary>Come si collega</summary>
                <ol>
                  <li>
                    Crea un’app su{" "}
                    <a href="https://developers.tiktok.com" target="_blank" rel="noreferrer">
                      developers.tiktok.com
                    </a>
                    .
                  </li>
                  <li>
                    Aggiungi i prodotti Login Kit (scegli <strong>Desktop</strong>), Display API e
                    Content Posting API (Direct Post). Redirect URI:
                    <span className="redirect">
                      {status?.tiktok.redirect ?? `${origin}/api/tiktok/callback`}
                    </span>
                  </li>
                  <li>
                    Chiedi i permessi <code>user.info.basic</code>, <code>video.list</code> e{" "}
                    <code>video.publish</code>.
                  </li>
                  <li>
                    Incolla Client Key e Client Secret nel modulo qui sopra (vanno in{" "}
                    <code>.env.local</code>) e premi “Collega TikTok”.
                  </li>
                </ol>
              </details>
            )}
          </article>
        </div>

        <p className="muted tiny connections-note">
          TikTok non permette di leggere i contenuti di altri account con i permessi normali. Per
          questo la scansione TikTok usa i tuoi video. Finché TikTok non approva l’app, i video
          escono privati e l’account deve essere privato. Dopo l’approvazione i video escono
          pubblici da soli (puoi forzare la scelta con <code>TIKTOK_PRIVACY_LEVEL</code> in{" "}
          <code>.env.local</code>).
        </p>
      </section>

      <section className="stack">
        <div className="section-title">
          <h2>Lettura del report</h2>
          <span className="muted small">Gemini legge i dati e scrive cinque punti pratici.</span>
        </div>

        <div className="conn-grid">
          <article className="conn-card card">
          <div className="conn-head">
            <span className={status?.ai.gemini.configured ? "conn-dot on" : "conn-dot"} />
            <h2>Gemini</h2>
            <span className={status?.ai.gemini.configured ? "conn-state on" : "conn-state"}>
              {status?.ai.gemini.configured ? "Collegato" : "Da configurare"}
            </span>
          </div>
          <p className="muted">
            Modello: <code>{status?.ai.gemini.model ?? "gemini"}</code>
          </p>
          <p className="muted small">
            Crea una chiave su{" "}
            <a className="link" href="https://aistudio.google.com/apikey" target="_blank" rel="noreferrer">
              Google AI Studio
            </a>{" "}
            e scrivila in <code>.env.local</code> come <code>GEMINI_API_KEY</code> (va bene anche{" "}
            <code>OPENAI_API_KEY</code>).
          </p>
          </article>
        </div>
      </section>

      <p className="muted tiny connections-note">
        Dopo aver modificato <code>.env.local</code>, ferma e riavvia il sito. Le chiavi non
        vengono mai mostrate nella pagina.
      </p>
    </div>
  );
}
