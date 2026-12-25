// Copyright (c) 2026 Abolfazlrwm
// Entry point.
import { render } from "preact";
import { installNativeHooks } from "./accounts";
import { applyTheme, currentTheme } from "./theme";
import { App } from "./ui/App";

applyTheme(currentTheme());
installNativeHooks();
render(<App />, document.getElementById("app")!);

if ("serviceWorker" in navigator && /^https?:$/.test(location.protocol)) {
  navigator.serviceWorker.register("/sw.js").catch(() => undefined);
}
