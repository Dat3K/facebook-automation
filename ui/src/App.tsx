import { useEffect, useState } from "react";
import { api } from "./api";
import GroupsPage from "./pages/GroupsPage";
import ComposePage from "./pages/ComposePage";
import RunPage from "./pages/RunPage";
import HistoryPage from "./pages/HistoryPage";

type Tab = "groups" | "compose" | "run" | "history";

const TABS: { id: Tab; label: string }[] = [
  { id: "groups", label: "Nhóm" },
  { id: "compose", label: "Soạn nội dung" },
  { id: "run", label: "Chạy" },
  { id: "history", label: "Lịch sử" },
];

function useUiPresenceSocket(enabled: boolean) {
  useEffect(() => {
    if (!enabled) return;
    let disposed = false;
    let socket: WebSocket | null = null;
    let retryTimer: number | null = null;

    function connect() {
      const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
      const ws = new WebSocket(`${protocol}//${window.location.host}/api/ui-socket`);
      socket = ws;
      ws.onclose = () => {
        if (disposed) return;
        retryTimer = window.setTimeout(connect, 1000);
      };
    }

    connect();

    return () => {
      disposed = true;
      if (retryTimer !== null) window.clearTimeout(retryTimer);
      socket?.close();
    };
  }, [enabled]);
}

export default function App() {
  const [tab, setTab] = useState<Tab>("groups");
  const [composeDraftId, setComposeDraftId] = useState<number | null>(null);
  const [runCampaignId, setRunCampaignId] = useState<number | null>(null);
  const [shutdownState, setShutdownState] = useState<"idle" | "closing" | "done">("idle");
  useUiPresenceSocket(shutdownState !== "done");

  async function handleShutdown() {
    if (!window.confirm("Thoát ứng dụng? Campaign đang chạy (nếu có) sẽ bị dừng.")) return;
    setShutdownState("closing");
    try {
      await api.shutdown();
      setShutdownState("done");
    } catch (error) {
      setShutdownState("idle");
      window.alert(error instanceof Error ? error.message : "Không thoát được ứng dụng");
    }
  }

  if (shutdownState === "done") {
    return (
      <div className="shutdown-screen">
        <div className="card shutdown-card">
          <h1>Đã thoát ứng dụng</h1>
          <p>Bạn có thể đóng tab này.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="topbar-inner">
          <div className="brand">
            <div className="brand-mark">FG</div>
            <div>
              <div className="brand-title">Facebook Group Publisher</div>
              <div className="brand-subtitle">Đăng một nội dung lên nhiều Group</div>
            </div>
          </div>
          <nav className="tabs" aria-label="Điều hướng chính">
            {TABS.map((item) => (
              <button
                key={item.id}
                type="button"
                className={`tab-button ${tab === item.id ? "active" : ""}`}
                onClick={() => setTab(item.id)}
              >
                {item.label}
              </button>
            ))}
          </nav>
          <button
            type="button"
            className="button danger-outline"
            onClick={() => void handleShutdown()}
            disabled={shutdownState === "closing"}
          >
            {shutdownState === "closing" ? "Đang thoát..." : "Thoát"}
          </button>
        </div>
      </header>

      <main className="page">
        {tab === "groups" && <GroupsPage />}
        {tab === "compose" && (
          <ComposePage
            draftId={composeDraftId}
            onDraftSaved={(id, goToRun) => {
              setComposeDraftId(id);
              if (goToRun) {
                setRunCampaignId(id);
                setTab("run");
              }
            }}
            onResetDraft={() => setComposeDraftId(null)}
          />
        )}
        {tab === "run" && (
          <RunPage
            campaignId={runCampaignId}
            onSelectCampaign={(id) => setRunCampaignId(id)}
            onCampaignStarted={(id) => {
              setComposeDraftId(null);
              setRunCampaignId(id);
            }}
          />
        )}
        {tab === "history" && (
          <HistoryPage
            onRetryStarted={(id) => {
              setRunCampaignId(id);
              setTab("run");
            }}
            onContentReused={(draftId) => {
              setComposeDraftId(draftId);
              setTab("compose");
            }}
          />
        )}
      </main>
    </div>
  );
}
