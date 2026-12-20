import { getAccessToken } from "./youtube-auth";

export type YouTubePrivacy = "public" | "unlisted" | "private";

export class YouTubeUploadError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "YouTubeUploadError";
    this.status = status;
  }
}

/** Carica un video su YouTube con upload a ripresa. Usato dal sito e dall'agente automatico. */
export async function uploadYouTubeVideo(input: {
  bytes: Uint8Array<ArrayBuffer>;
  mimeType?: string;
  title: string;
  description: string;
  tags: string[];
  privacyStatus: YouTubePrivacy;
  publishAt?: string;
}): Promise<{ id: string; url: string }> {
  const token = await getAccessToken();
  const mime = input.mimeType || "video/mp4";

  const metadata = {
    snippet: {
      title: input.title,
      description: input.description,
      tags: input.tags,
      categoryId: "22",
      defaultLanguage: "it",
      defaultAudioLanguage: "it",
    },
    status: {
      privacyStatus: input.privacyStatus,
      selfDeclaredMadeForKids: false,
      ...(input.publishAt ? { publishAt: input.publishAt } : {}),
    },
  };

  const init = await fetch(
    "https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status",
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json; charset=UTF-8",
        "X-Upload-Content-Type": mime,
        "X-Upload-Content-Length": String(input.bytes.byteLength),
      },
      body: JSON.stringify(metadata),
      cache: "no-store",
    },
  );

  if (!init.ok) {
    const detail = await init.text();
    if (init.status === 401 || init.status === 403) {
      throw new YouTubeUploadError(
        init.status,
        "YouTube non ha accettato il caricamento. Ricollega il canale in Collegamenti.",
      );
    }
    throw new YouTubeUploadError(502, `YouTube: errore ${init.status}. ${detail.slice(0, 200)}`);
  }

  const location = init.headers.get("location");
  if (!location) {
    throw new YouTubeUploadError(502, "YouTube non ha dato l’indirizzo di caricamento.");
  }

  const upload = await fetch(location, {
    method: "PUT",
    headers: {
      "Content-Type": mime,
      "Content-Length": String(input.bytes.byteLength),
    },
    body: input.bytes,
    cache: "no-store",
  });

  const data = (await upload.json().catch(() => ({}))) as {
    id?: string;
    error?: { message?: string };
  };

  if (!upload.ok || !data.id) {
    throw new YouTubeUploadError(
      502,
      data.error?.message
        ? `YouTube: ${data.error.message}`
        : `YouTube: caricamento non riuscito (${upload.status}).`,
    );
  }

  return { id: data.id, url: `https://youtu.be/${data.id}` };
}
