import { useEffect, useState } from "react";
import { duoDisplay, extraReadings, heightReadings, layoutMode } from "../lib/viewport";
import { isNativeIOS, isTauri } from "../lib/storage";
import { nativeStatus } from "../lib/nativeShell";

/**
 * Small "About / Screen info" block at the bottom of the settings menu: which build is running,
 * and (web) the screen sizes the browser reports — handy for sorting out iPhone Duo layout issues.
 */
export default function ScreenInfo() {
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, []);
  const r = heightReadings();
  const x = extraReadings();
  const app = document.querySelector(".app")?.getBoundingClientRect();
  const standalone =
    (navigator as unknown as { standalone?: boolean }).standalone === true || matchMedia("(display-mode: standalone)").matches;
  return (
    <div className="screen-info">
      <div>Build {__BUILD__}</div>
      {!isTauri && (
        <div>
          {isNativeIOS ? `iPhone app (native frame: ${nativeStatus})` : standalone ? "Home Screen app" : "Browser tab"} · {r.portrait ? "portrait" : "landscape"} · width {r.width}
          <br />
          heights: app {app ? Math.round(app.height) : "?"} · inner {r.inner} · client {r.client} · visual {r.visual ?? "–"} · screen {x.screen}
          <br />
          css: vh {x.vh} · svh {x.svh} · lvh {x.lvh} · dvh {x.dvh} · safe top {x.safeTop} · bottom {x.safeBottom} · status {document.documentElement.classList.contains("side-status") ? "side" : "top"} · layout {layoutMode()}
          <br />
          duo {duoDisplay() ?? "no"} · controls {document.documentElement.classList.contains("side-controls") ? "side" : "bars"} · window{" "}
          {window.innerWidth}×{window.innerHeight} · {navigator.userAgent.replace(/^Mozilla\/5\.0 /, "").slice(0, 60)}
        </div>
      )}
    </div>
  );
}
