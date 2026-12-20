export function compact(value: number): string {
  return new Intl.NumberFormat("it-IT", {
    notation: "compact",
    maximumFractionDigits: 1,
  }).format(value);
}

export function full(value: number): string {
  return new Intl.NumberFormat("it-IT").format(value);
}

export function dateIt(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleDateString("it-IT", { day: "2-digit", month: "short", year: "numeric" });
}

export function duration(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  const minutes = Math.floor(total / 60);
  const rest = total % 60;
  if (minutes === 0) return `${rest}s`;
  return `${minutes}:${String(rest).padStart(2, "0")}`;
}

function hash(text: string): number {
  let value = 0;
  for (let i = 0; i < text.length; i += 1) {
    value = (value * 31 + text.charCodeAt(i)) % 360;
  }
  return value;
}

export function Thumb({
  src,
  title,
  className = "",
}: {
  src?: string | null;
  title: string;
  className?: string;
}) {
  const hue = hash(title);

  return (
    <div
      className={`thumb ${className}`}
      style={{
        background: `linear-gradient(140deg, hsl(${hue} 58% 24%), hsl(${(hue + 70) % 360} 62% 11%))`,
      }}
    >
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={src} alt="" loading="lazy" />
      ) : (
        <span className="thumb-letter" aria-hidden="true">
          {title.trim().charAt(0).toUpperCase() || "V"}
        </span>
      )}
    </div>
  );
}
