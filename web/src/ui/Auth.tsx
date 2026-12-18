// Copyright (c) 2026 Abolfazlrwm
// Sign in / sign up.
import { useState } from "preact/hooks";
import { Api } from "../api";
import { defaultApiBase, deviceName, isEmbedded, rememberServer, saveAccount } from "../accounts";
import { describe } from "../client";

export function Auth({ onDone, onCancel }: { onDone(): void; onCancel?: () => void }) {
  const [mode, setMode] = useState<"login" | "register">("login");
  const [username, setUsername] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [password, setPassword] = useState("");
  const [server, setServer] = useState(defaultApiBase());
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: Event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const base = server.trim().replace(/\/$/, "");
      if (isEmbedded() && !/^https:\/\//.test(base)) {
        setError("نشانی سرور را با https:// وارد کنید");
        return;
      }
      rememberServer(base);
      const api = new Api(base);
      const result =
        mode === "login"
          ? await api.login(username, password, deviceName())
          : await api.register(username, displayName || username, password, deviceName());
      saveAccount({
        id: result.account.id,
        username: result.account.username,
        display_name: result.account.display_name,
        token: result.token,
        api_base: base,
      });
      onDone();
    } catch (failure) {
      setError(describe(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main class="auth">
      <form class="auth-card" onSubmit={submit} data-testid="auth-form">
        <div class="brand">
          <span class="logo">✉</span>
          <h1>چاپار</h1>
          <p>پیام‌رسان سریع، سبک و امن</p>
        </div>
        <div class="tabs" role="tablist">
          <button type="button" role="tab" aria-selected={mode === "login"} onClick={() => setMode("login")}>ورود</button>
          <button type="button" role="tab" aria-selected={mode === "register"} onClick={() => setMode("register")}>ثبت‌نام</button>
        </div>
        <label>
          نام کاربری
          <input name="username" dir="ltr" autocomplete="username" required value={username}
            onInput={(e) => setUsername(e.currentTarget.value)} />
        </label>
        {mode === "register" && (
          <label>
            نام نمایشی
            <input name="display_name" required value={displayName} onInput={(e) => setDisplayName(e.currentTarget.value)} />
          </label>
        )}
        <label>
          رمز عبور
          <input name="password" type="password" dir="ltr" required minLength={8}
            autocomplete={mode === "login" ? "current-password" : "new-password"} value={password}
            onInput={(e) => setPassword(e.currentTarget.value)} />
        </label>
        <details open={isEmbedded()}>
          <summary>سرور</summary>
          <label>
            {isEmbedded() ? "نشانی سرور چاپار" : "نشانی سرور (خالی = همین سایت)"}
            <input name="server" dir="ltr" required={isEmbedded()} type="url" placeholder="https://chapar.example.workers.dev" value={server}
              onInput={(e) => setServer(e.currentTarget.value)} />
          </label>
        </details>
        {error && <p class="error" role="alert">{error}</p>}
        <button class="primary" type="submit" disabled={busy} data-testid="auth-submit">
          {busy ? "…" : mode === "login" ? "ورود" : "ساخت حساب"}
        </button>
        {onCancel && <button type="button" class="link" onClick={onCancel}>بازگشت</button>}
      </form>
    </main>
  );
}
