/**
 * Talks to an embedded YouTube or Vimeo player (both accept window.postMessage): reads the current
 * playback time ("mark moment") and jumps to a time (clicking a marked moment).
 * YouTube needs ?enablejsapi=1 on the embed address (see `withPlayerApi`).
 */

export type Provider = "youtube" | "vimeo";

export function providerOf(src: string): Provider | null {
  if (/youtube(-nocookie)?\.com\/embed\//.test(src)) return "youtube";
  if (/player\.vimeo\.com\/video\//.test(src)) return "vimeo";
  return null;
}

/** The embed address with the player's message API switched on. */
export function withPlayerApi(src: string): string {
  if (providerOf(src) !== "youtube") return src;
  const u = new URL(src);
  u.searchParams.set("enablejsapi", "1");
  u.searchParams.set("origin", location.origin);
  return u.toString();
}

/** "0:12", "1:02:03" */
export function formatTime(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
}

/** Times written in a note ("0:12", "1:02:03"), in order, without repeats. */
export function timesIn(text: string): { label: string; seconds: number }[] {
  const out: { label: string; seconds: number }[] = [];
  for (const m of text.matchAll(/(?<![\d:])(?:(\d{1,2}):)?(\d{1,2}):([0-5]\d)(?![\d:])/g)) {
    const seconds = Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]);
    const label = m[0];
    if (!out.some((t) => t.seconds === seconds)) out.push({ label, seconds });
  }
  return out;
}

/**
 * Connects to a player iframe. Returns getTime() (last known time, in seconds) and seek(seconds),
 * plus a cleanup function.
 */
export function connectPlayer(iframe: HTMLIFrameElement, provider: Provider) {
  let time = 0;
  const target = provider === "youtube" ? "https://www.youtube.com" : "https://player.vimeo.com";
  const post = (msg: unknown) => iframe.contentWindow?.postMessage(JSON.stringify(msg), "*");

  const onMessage = (e: MessageEvent) => {
    if (e.source !== iframe.contentWindow) return;
    let data: any = e.data;
    if (typeof data === "string") {
      try {
        data = JSON.parse(data);
      } catch {
        return;
      }
    }
    if (provider === "youtube" && data?.event === "infoDelivery" && typeof data.info?.currentTime === "number") time = data.info.currentTime;
    if (provider === "vimeo" && data?.event === "timeupdate" && typeof data.data?.seconds === "number") time = data.data.seconds;
    if (provider === "vimeo" && data?.event === "ready") post({ method: "addEventListener", value: "timeupdate" });
  };
  window.addEventListener("message", onMessage);

  // Ask the player to report its time.
  const hello = () => {
    if (provider === "youtube") post({ event: "listening", id: 1, channel: "widget" });
    else post({ method: "addEventListener", value: "timeupdate" });
  };
  iframe.addEventListener("load", hello);
  const retry = window.setInterval(hello, 1500); // until the player is ready (cheap, a message)
  window.setTimeout(() => window.clearInterval(retry), 12000);

  return {
    getTime: () => time,
    seek: (seconds: number) => {
      time = seconds;
      if (provider === "youtube") {
        post({ event: "command", func: "seekTo", args: [seconds, true] });
        post({ event: "command", func: "playVideo", args: [] });
      } else {
        post({ method: "setCurrentTime", value: seconds });
        post({ method: "play" });
      }
    },
    disconnect: () => {
      window.removeEventListener("message", onMessage);
      iframe.removeEventListener("load", hello);
      window.clearInterval(retry);
    },
    target,
  };
}
