// Copyright (c) 2026 Abolfazlrwm
// Application version, injected at build time from package.json by scripts/build-web.mjs.
declare const __APP_VERSION__: string | undefined;

export const APP_VERSION: string = typeof __APP_VERSION__ === "string" ? __APP_VERSION__ : "dev";
