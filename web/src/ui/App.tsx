// Copyright (c) 2026 Abolfazlrwm
// Root: account selection and the main layout.
import { useEffect, useMemo, useState } from "preact/hooks";
import { activeAccount, removeAccount } from "../accounts";
import { Api } from "../api";
import { CallManager } from "../call";
import { Client } from "../client";
import { Player, playback } from "../player";
import { CallView } from "./CallView";
import { PlayerBar } from "./PlayerBar";
import { Auth } from "./Auth";
import { Chat } from "./Chat";
import { Gallery } from "./Gallery";
import { GroupDialog } from "./GroupDialog";
import { Settings } from "./Settings";
import { Sidebar } from "./Sidebar";

function useRoute(): string | null {
  const read = () => /^#\/c\/([0-9A-Z]{26})$/.exec(location.hash)?.[1] ?? null;
  const [route, setRoute] = useState(read);
  useEffect(() => {
    const update = () => setRoute(read());
    addEventListener("hashchange", update);
    return () => removeEventListener("hashchange", update);
  }, []);
  return route;
}

export function App() {
  const [version, setVersion] = useState(0);
  const [adding, setAdding] = useState(false);
  const account = useMemo(() => activeAccount(), [version]);
  const reload = () => setVersion((v) => v + 1);

  if (!account || adding) {
    return <Auth onDone={() => { setAdding(false); reload(); }} onCancel={account ? () => setAdding(false) : undefined} />;
  }
  return <Main key={account.id} accountId={account.id} onSwitch={reload} onAdd={() => setAdding(true)} />;
}

function Main({ accountId, onSwitch, onAdd }: { accountId: string; onSwitch(): void; onAdd(): void }) {
  const stored = activeAccount()!;
  const client = useMemo(() => {
    const api = new Api(stored.api_base, stored.token);
    return new Client(
      api,
      { id: stored.id, username: stored.username, display_name: stored.display_name, created_at: 0 },
      () => {
        removeAccount(stored.id);
        onSwitch();
      },
    );
  }, [accountId]);
  const player = useMemo(() => new Player(client.api), [client]);
  const calls = useMemo(() => new CallManager(client), [client]);
  const route = useRoute();
  const [panel, setPanel] = useState<"settings" | "gallery" | null>(null);
  const [group, setGroup] = useState(false);

  useEffect(() => {
    void client.start();
    client.api.me().then((me) => client.store.set({ me })).catch(() => undefined);
    playback.player = player;
    playback.queueFor = () => {
      const state = client.store.get();
      const chat = state.activeId ? state.chats[state.activeId] : undefined;
      return (chat?.messages ?? []).flatMap((message) => message.attachments.filter((a) => a.kind === "audio"));
    };
    return () => {
      player.stop();
      calls.hangup();
      client.stop();
    };
  }, [client]);

  useEffect(() => {
    if (!route) void client.open(null);
    if (panel === "gallery") setPanel(null);
  }, [route]);

  return (
    <div class={`layout ${route ? "has-chat" : ""} ${panel ? "has-panel" : ""}`}>
      <Sidebar client={client} onMenu={() => setPanel(panel === "settings" ? null : "settings")} onNewGroup={() => setGroup(true)} />
      {route ? (
        <Chat client={client} id={route} onGallery={() => setPanel(panel === "gallery" ? null : "gallery")}
          onBack={() => { location.hash = ""; }} onCall={(peer, video) => void calls.start(route, peer, video)} />
      ) : (
        <section class="chat empty-chat"><p>یک گفتگو را انتخاب کنید یا گفتگوی تازه‌ای شروع کنید.</p></section>
      )}
      {panel === "settings" && <Settings client={client} onClose={() => setPanel(null)} onAddAccount={onAdd} onSwitched={onSwitch} />}
      {panel === "gallery" && route && <Gallery client={client} id={route} onClose={() => setPanel(null)} />}
      {group && <GroupDialog client={client} onClose={() => setGroup(false)} />}
      <PlayerBar player={player} />
      <CallView client={client} calls={calls} />
    </div>
  );
}
