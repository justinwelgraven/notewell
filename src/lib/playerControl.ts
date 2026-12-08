import { isNativeIOS, isTauri } from "./storage";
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

/**
 * The embed address with the player's message API switched on. No "origin" parameter: the player
 * answers fine without it (tested), and the Mac app's tauri://localhost address could be refused.
 */
export function withPlayerApi(src: string): string {
  if (providerOf(src) !== "youtube") return src;
  const u = new URL(src);
  u.searchParams.set("enablejsapi", "1");
  return u.toString();
}

/** The Notewell web site, which hosts player.html (the video relay used by the desktop apps). */
const PLAYER_RELAY = "https://justinwelgraven.github.io/notewell/player.html";

/**
 * Address to put in an iframe for a YouTube/Vimeo embed. The desktop apps load YouTube through
 * player.html on the web site: YouTube shows "Error 153" when the embedding page has no web address
 * (the Mac app runs at tauri://localhost). player.html passes the player's messages through, so
 * connectPlayer works the same. In the browser the embed is used directly.
 */
export function framedSrc(src: string): string {
  // Desktop and iPhone apps: their page origin (tauri://) sends no Referer, which YouTube answers with Error 153.
  if (!(isTauri || isNativeIOS) || providerOf(src) !== "youtube") return src;
  return `${PLAYER_RELAY}#${encodeURIComponent(src)}`;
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
 * Connects to a player iframe. Returns getTime() (the current time in seconds, or null when the
 * player hasn't answered) and seek(seconds), plus a cleanup function.
 *
 * Tested message formats (2026-12-01, browser + Windows app):
 *  - YouTube: after {event:"listening"} the player sends "onReady" and then "infoDelivery" with
 *    info.currentTime several times a second while playing.
 *  - Vimeo: sends the time as event "playProgress" (not "timeupdate"); {method:"getCurrentTime"}
 *    is answered with {method:"getCurrentTime", value}.
 */
export function connectPlayer(iframe: HTMLIFrameElement, provider: Provider) {
  let time: number | null = null;
  let ready = false;
  let answer: ((t: number) => void) | null = null;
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
    if (!data || typeof data !== "object") return;
    if (provider === "youtube") {
      if (data.event === "onReady" || data.event === "initialDelivery" || data.event === "alreadyInitialized") ready = true;
      if (data.event === "infoDelivery" && typeof data.info?.currentTime === "number") {
        ready = true;
        time = data.info.currentTime;
      }
    } else {
      if (data.event === "ready") {
        ready = true;
        post({ method: "addEventListener", value: "timeupdate" });
        post({ method: "addEventListener", value: "playProgress" });
      }
      if ((data.event === "timeupdate" || data.event === "playProgress") && typeof data.data?.seconds === "number") time = data.data.seconds;
      if (data.method === "getCurrentTime" && typeof data.value === "number") {
        time = data.value;
        answer?.(data.value);
      }
    }
  };
  window.addEventListener("message", onMessage);

  // Ask the player to report its time, until it answers (a message every 1.5 s is cheap).
  const hello = () => {
    if (ready) return;
    if (provider === "youtube") post({ event: "listening", id: 1, channel: "widget" });
    else post({ method: "addEventListener", value: "playProgress" });
  };
  iframe.addEventListener("load", hello);
  const retry = window.setInterval(() => (ready ? window.clearInterval(retry) : hello()), 1500);
  const stopRetry = window.setTimeout(() => window.clearInterval(retry), 120000);

  return {
    /** The current time: Vimeo is asked directly; YouTube reports it by itself while playing. */
    getTime: (): Promise<number | null> => {
      if (provider === "youtube") {
        if (time != null) return Promise.resolve(time);
        ready = false;
        hello();
        return new Promise((res) => window.setTimeout(() => res(time), 800));
      }
      return new Promise((res) => {
        const done = (t: number | null) => {
          answer = null;
          window.clearTimeout(timer);
          res(t);
        };
        const timer = window.setTimeout(() => done(time), 800);
        answer = done;
        post({ method: "getCurrentTime" });
      });
    },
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
      window.clearTimeout(stopRetry);
      answer = null;
    },
    target,
  };
}
