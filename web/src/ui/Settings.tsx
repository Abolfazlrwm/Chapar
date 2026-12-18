// Copyright (c) 2026 Abolfazlrwm
// Profile, appearance, notifications, devices and accounts.
import { useEffect, useState } from "preact/hooks";
import { androidBridge, listAccounts, removeAccount, setActive } from "../accounts";
import type { Client } from "../client";
import { describe } from "../client";
import { formatFull } from "../format";
import { disablePush, enablePush, pushEnabled, pushSupported } from "../push";
import { useStore } from "../store";
import { THEMES, applyTheme, currentTheme } from "../theme";
import type { Account, Message, Session, Settings as ServerSettings } from "../types";
import { formatNumber, formatSize } from "../format";
import { APP_VERSION } from "../version";
import { Avatar } from "./common";

export function Settings({ client, onClose, onAddAccount, onSwitched }: {
  client: Client;
  onClose(): void;
  onAddAccount(): void;
  onSwitched(): void;
}) {
  const me = useStore(client.store, (s) => s.me);
  const [name, setName] = useState(me.display_name);
  const [theme, setTheme] = useState(currentTheme());
  const [sessions, setSessions] = useState<Session[]>([]);
  const [settings, setSettings] = useState<ServerSettings | null>(null);
  const [push, setPush] = useState(pushEnabled(me.id));
  const [message, setMessage] = useState("");
  const [bots, setBots] = useState<Account[]>([]);
  const [botName, setBotName] = useState("");
  const [botToken, setBotToken] = useState<string | null>(null);
  const [admin, setAdmin] = useState(false);
  const [exporting, setExporting] = useState("");

  useEffect(() => {
    client.api.sessions().then(setSessions).catch(() => undefined);
    client.api.settings().then(setSettings).catch(() => undefined);
    client.api.bots().then(setBots).catch(() => undefined);
    client.api.adminMe().then((r) => setAdmin(r.admin)).catch(() => undefined);
  }, []);

  async function createBot() {
    try {
      const username = botName.trim().toLowerCase();
      const created = await client.api.createBot(username, username);
      setBots([...bots, created.account]);
      setBotToken(created.token);
      setBotName("");
    } catch (error) {
      setMessage(describe(error));
    }
  }

  /** Downloads every conversation and message as a JSON file. */
  async function exportData() {
    const conversations = await client.api.conversations();
    const result: Array<{ conversation: unknown; messages: Message[] }> = [];
    for (const [index, conversation] of conversations.entries()) {
      setExporting(`${formatNumber(index + 1)} / ${formatNumber(conversations.length)}`);
      const messages: Message[] = [];
      let before: number | undefined;
      for (let guard = 0; guard < 200; guard += 1) {
        const page = await client.api.messages(conversation.id, { before, limit: 200 });
        messages.unshift(...page.messages);
        if (!page.has_more || !page.messages.length) break;
        before = page.messages[0].seq;
      }
      result.push({ conversation, messages });
    }
    const blob = new Blob([JSON.stringify({ exported_at: new Date().toISOString(), account: me, conversations: result }, null, 2)], {
      type: "application/json",
    });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = `chapar-${me.username}-${new Date().toISOString().slice(0, 10)}.json`;
    link.click();
    URL.revokeObjectURL(link.href);
    setExporting("");
  }

  async function saveName() {
    try {
      const account = await client.api.updateMe(name);
      client.store.set((state) => ({ me: account, people: { ...state.people, [account.id]: account } }));
      setMessage("ذخیره شد");
    } catch (error) {
      setMessage(describe(error));
    }
  }

  async function togglePush() {
    try {
      if (push) await disablePush(client.api, me.id);
      else await enablePush(client.api, me.id);
      setPush(!push);
    } catch (error) {
      setMessage(describe(error));
    }
  }

  async function logout() {
    await client.api.logout().catch(() => undefined);
    removeAccount(me.id);
    onSwitched();
  }

  const accounts = listAccounts();
  return (
    <aside class="panel settings" data-testid="settings">
      <header>
        <h2>تنظیمات</h2>
        <button class="icon" onClick={onClose} aria-label="بستن">✕</button>
      </header>
      <div class="panel-body">
        <section class="profile">
          <Avatar id={me.id} name={me.display_name} size={64} />
          <div>
            <input value={name} onInput={(e) => setName(e.currentTarget.value)} aria-label="نام نمایشی" />
            <span class="hint" dir="ltr">@{me.username}</span>
          </div>
          <button class="link" onClick={() => void saveName()}>ذخیره</button>
        </section>
        {message && <p class="hint">{message}</p>}

        <h3>ظاهر</h3>
        <div class="themes" role="radiogroup" aria-label="تم">
          {THEMES.map((item) => (
            <button key={item.id} role="radio" aria-checked={theme === item.id} class={`swatch theme-${item.id}`}
              onClick={() => { applyTheme(item.id); setTheme(item.id); }} data-testid={`theme-${item.id}`}>
              <span class="dot" />{item.name}
            </button>
          ))}
        </div>

        <h3>اعلان‌ها</h3>
        {androidBridge() ? (
          <AndroidNotifications />
        ) : pushSupported() ? (
          <label class="switch">
            <input type="checkbox" checked={push} onChange={() => void togglePush()} />
            اعلان پیام‌های جدید روی این دستگاه
          </label>
        ) : (
          <p class="hint">این مرورگر از اعلان پشتیبانی نمی‌کند.</p>
        )}
        {settings && (
          <label class="switch">
            <input type="checkbox" checked={settings.push_previews}
              onChange={async (e) => setSettings(await client.api.updateSettings({ push_previews: e.currentTarget.checked }))} />
            نمایش متن پیام در اعلان
          </label>
        )}

        {!me.bot && <PasswordForm client={client} onChanged={() => client.api.sessions().then(setSessions).catch(() => undefined)} />}

        <h3>دستگاه‌های فعال</h3>
        <ul class="sessions">
          {sessions.map((session) => (
            <li key={session.id}>
              <span>
                <strong>{session.device_name}</strong>
                {session.current && <span class="badge">همین دستگاه</span>}
                <span class="hint">آخرین فعالیت: {formatFull(session.last_seen_at)}</span>
              </span>
              {!session.current && (
                <button class="link danger" onClick={async () => {
                  await client.api.endSession(session.id);
                  setSessions(sessions.filter((item) => item.id !== session.id));
                }}>خروج</button>
              )}
            </li>
          ))}
        </ul>

        <h3>ربات‌ها و API توسعه‌دهندگان</h3>
        <p class="hint">نام ربات باید به bot ختم شود. با توکن ربات از همان API نسخهٔ ۲ و مسیر /v2/updates استفاده کنید.</p>
        <div class="inline-form">
          <input dir="ltr" placeholder="my_helper_bot" value={botName} onInput={(e) => setBotName(e.currentTarget.value)} data-testid="bot-name" />
          <button class="link" onClick={() => void createBot()} data-testid="bot-create">ساخت</button>
        </div>
        {botToken && (
          <p class="token" data-testid="bot-token">
            توکن (فقط همین یک بار نمایش داده می‌شود):<code dir="ltr">{botToken}</code>
          </p>
        )}
        <ul class="sessions">
          {bots.map((bot) => (
            <li key={bot.id}>
              <span><strong>🤖 {bot.display_name}</strong><span class="hint" dir="ltr">@{bot.username}</span></span>
              <span>
                <button class="link" onClick={async () => setBotToken((await client.api.rotateBot(bot.id)).token)}>توکن جدید</button>
                <button class="link danger" onClick={async () => {
                  if (!confirm("ربات حذف شود؟")) return;
                  await client.api.deleteBot(bot.id);
                  setBots(bots.filter((item) => item.id !== bot.id));
                }}>حذف</button>
              </span>
            </li>
          ))}
        </ul>

        {admin && <AdminPanel client={client} />}

        <h3>پشتیبان‌گیری</h3>
        <button class="link" onClick={() => void exportData()} disabled={Boolean(exporting)} data-testid="export">
          {exporting ? `در حال آماده‌سازی… ${exporting}` : "دریافت نسخهٔ پشتیبان (JSON) از همهٔ گفتگوها"}
        </button>

        <h3>حساب‌ها</h3>
        <ul class="accounts" data-testid="accounts">
          {accounts.map((account) => (
            <li key={account.id}>
              <button disabled={account.id === me.id} onClick={() => { setActive(account.id); onSwitched(); }}
                data-testid={`account-${account.username}`}>
                <Avatar id={account.id} name={account.display_name} size={32} />
                {account.display_name} <span dir="ltr" class="hint">@{account.username}</span>
                {account.id === me.id && <span class="badge">فعال</span>}
              </button>
            </li>
          ))}
        </ul>
        <button class="link" onClick={onAddAccount} data-testid="add-account">+ افزودن حساب</button>
        <button class="danger wide" onClick={() => void logout()} data-testid="logout">خروج از این حساب</button>

        <p class="about hint" data-testid="about">
          چاپار <span dir="ltr">v{APP_VERSION}</span> · © Abolfazlrwm ·{" "}
          <a href="https://github.com/Abolfazlrwm/Chapar" target="_blank" rel="noopener noreferrer">GitHub</a>
        </p>
      </div>
    </aside>
  );
}

function AdminPanel({ client }: { client: Client }) {
  const [stats, setStats] = useState<Record<string, number> | null>(null);
  const [query, setQuery] = useState("");
  const [rows, setRows] = useState<Awaited<ReturnType<Client["api"]["adminAccounts"]>>>([]);

  useEffect(() => {
    client.api.adminStats().then(setStats).catch(() => undefined);
  }, []);
  useEffect(() => {
    const timer = setTimeout(() => client.api.adminAccounts(query).then(setRows).catch(() => undefined), 250);
    return () => clearTimeout(timer);
  }, [query]);

  const labels: Record<string, string> = {
    accounts: "کاربران",
    active_accounts_24h: "فعال در ۲۴ ساعت",
    new_accounts_24h: "ثبت‌نام ۲۴ ساعت",
    bots: "ربات‌ها",
    conversations: "گفتگوها",
    groups: "گروه‌ها",
    channels: "کانال‌ها",
    messages: "پیام‌ها",
    media_files: "فایل‌ها",
    push_devices: "دستگاه‌های اعلان",
    active_stories: "استوری فعال",
    disabled: "مسدود",
  };
  return (
    <section class="admin" data-testid="admin">
      <h3>پنل مدیریت</h3>
      {stats && (
        <>
          <div class="stats">
            {Object.entries(labels).map(([key, label]) => (
              <div class="stat" key={key}>
                <strong>{formatNumber(stats[key] ?? 0)}</strong>
                <span>{label}</span>
              </div>
            ))}
          </div>
          <label>
            فضای ذخیره‌سازی: {formatSize(stats.media_bytes)} از {formatSize(stats.storage_limit_bytes)}
            <progress max={stats.storage_limit_bytes} value={stats.media_bytes} />
          </label>
        </>
      )}
      <input dir="ltr" placeholder="جستجوی نام کاربری" value={query} onInput={(e) => setQuery(e.currentTarget.value)} />
      <ul class="sessions">
        {rows.map((row) => (
          <li key={row.account.id}>
            <span>
              <strong>{row.account.bot ? "🤖 " : ""}{row.account.display_name}</strong>
              <span class="hint" dir="ltr">@{row.account.username}</span>
              <span class="hint">{formatNumber(row.sessions)} نشست · {formatSize(row.media_bytes)}</span>
            </span>
            <button class={`link ${row.disabled_at ? "" : "danger"}`} onClick={async () => {
              await client.api.adminDisable(row.account.id, !row.disabled_at);
              setRows(await client.api.adminAccounts(query));
            }}>{row.disabled_at ? "رفع مسدودی" : "مسدود کردن"}</button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Android: message delivery while the app is closed (native background service). */
function AndroidNotifications() {
  const bridge = androidBridge()!;
  const [enabled, setEnabled] = useState(() => bridge.isBackgroundEnabled());
  const [battery, setBattery] = useState(() => bridge.isIgnoringBatteryOptimizations());
  const [allowed, setAllowed] = useState(() => bridge.notificationsAllowed());

  useEffect(() => {
    const refresh = () => {
      setBattery(bridge.isIgnoringBatteryOptimizations());
      setAllowed(bridge.notificationsAllowed());
    };
    addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);

  return (
    <>
      <label class="switch">
        <input type="checkbox" checked={enabled} data-testid="android-background"
          onChange={(e) => {
            bridge.setBackgroundEnabled(e.currentTarget.checked);
            setEnabled(e.currentTarget.checked);
          }} />
        دریافت پیام و اعلان حتی وقتی برنامه بسته است
      </label>
      {enabled && !allowed && <p class="hint error">اجازهٔ نمایش اعلان به چاپار داده نشده است؛ از تنظیمات اندروید آن را فعال کنید.</p>}
      {enabled && !battery && (
        <p class="hint">
          برای اینکه اندروید اتصال را در حالت صرفه‌جویی باتری قطع نکند:{" "}
          <button class="link" onClick={() => bridge.requestBatteryExemption()}>اجازهٔ کار در پس‌زمینه</button>
        </p>
      )}
    </>
  );
}

/** Change password; every other device is signed out. */
function PasswordForm({ client, onChanged }: { client: Client; onChanged(): void }) {
  const [open, setOpen] = useState(false);
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [repeat, setRepeat] = useState("");
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: Event) {
    event.preventDefault();
    if (next !== repeat) return setStatus({ ok: false, text: "رمز تازه و تکرار آن یکسان نیستند" });
    if (new TextEncoder().encode(next).length < 8) return setStatus({ ok: false, text: "رمز عبور باید دست‌کم ۸ نویسه باشد" });
    setBusy(true);
    try {
      const result = await client.api.changePassword(current, next);
      setStatus({
        ok: true,
        text: result.ended_sessions
          ? `رمز عبور تغییر کرد و ${formatNumber(result.ended_sessions)} دستگاه دیگر خارج شد.`
          : "رمز عبور تغییر کرد.",
      });
      setCurrent("");
      setNext("");
      setRepeat("");
      onChanged();
    } catch (failure) {
      setStatus({ ok: false, text: describe(failure) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <h3>امنیت</h3>
      {!open ? (
        <button class="link" onClick={() => setOpen(true)} data-testid="change-password">تغییر رمز عبور</button>
      ) : (
        <form class="password-form" onSubmit={(e) => void submit(e)}>
          <input type="password" autocomplete="current-password" placeholder="رمز فعلی" value={current}
            onInput={(e) => setCurrent(e.currentTarget.value)} data-testid="password-current" required />
          <input type="password" autocomplete="new-password" placeholder="رمز تازه (دست‌کم ۸ نویسه)" value={next}
            onInput={(e) => setNext(e.currentTarget.value)} data-testid="password-new" required />
          <input type="password" autocomplete="new-password" placeholder="تکرار رمز تازه" value={repeat}
            onInput={(e) => setRepeat(e.currentTarget.value)} data-testid="password-repeat" required />
          <button class="primary" disabled={busy} data-testid="password-save">ذخیرهٔ رمز تازه</button>
          <p class="hint">پس از تغییر رمز، همهٔ دستگاه‌های دیگر از حساب خارج می‌شوند.</p>
        </form>
      )}
      {status && <p class={status.ok ? "hint" : "hint error"} data-testid="password-status">{status.text}</p>}
    </>
  );
}
