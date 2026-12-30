import { useEffect, useState } from "react";
import type { UpdateStateDto } from "../../shared/types";
import { api } from "./api";
import { UpdateBanner, UpdateInstallingScreen } from "./components/UpdateBanner";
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
  const [update, setUpdate] = useState<UpdateStateDto | null>(null);
  const [updateBusyAction, setUpdateBusyAction] = useState<"check" | "download" | "install" | null>(null);
  const [installingVersion, setInstallingVersion] = useState<string | null>(null);
  useUiPresenceSocket(shutdownState !== "done");

  useEffect(() => {
    if (shutdownState === "done" || installingVersion !== null) return;
    let stopped = false;
    const load = async () => {
      try {
        const next = await api.updateState();
        if (!stopped) setUpdate(next);
      } catch {
        // Transient polling errors keep the last known state.
      }
    };
    const fast = update?.status === "downloading" || update?.status === "checking";
    void load();
    const timer = window.setInterval(() => {
      void load();
    }, fast ? 400 : 1500);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [shutdownState, installingVersion, update?.status]);

  async function handleCheckUpdate() {
    if (updateBusyAction) return;
    setUpdateBusyAction("check");
    try {
      setUpdate(await api.checkUpdate());
    } catch (error) {
      window.alert(error instanceof Error ? error.message : "Không kiểm tra được cập nhật");
    } finally {
      setUpdateBusyAction(null);
    }
  }

  async function handleDownloadUpdate() {
    if (updateBusyAction) return;
    setUpdateBusyAction("download");
    try {
      setUpdate(await api.downloadUpdate());
    } catch (error) {
      window.alert(error instanceof Error ? error.message : "Không tải được bản cập nhật");
    } finally {
      setUpdateBusyAction(null);
    }
  }

  async function handleInstallUpdate() {
    if (updateBusyAction || !update) return;
    if (update.campaignBusy) {
      window.alert("Có campaign đang chạy hoặc tạm dừng. Hãy hoàn tất hoặc hủy campaign trước khi cập nhật.");
      return;
    }
    const targetVersion = update.latestVersion ?? "mới";
    if (
      !window.confirm(
        `Cập nhật lên v${targetVersion} và khởi động lại ứng dụng? Ứng dụng sẽ tạm đóng, thay tệp thực thi và tự khởi động lại. Dữ liệu trong thư mục data/ được giữ nguyên.`,
      )
    ) {
      return;
    }
    setUpdateBusyAction("install");
    try {
      const next = await api.installUpdate();
      setUpdate(next);
      setInstallingVersion(next.latestVersion ?? targetVersion);
    } catch (error) {
      window.alert(error instanceof Error ? error.message : "Không cập nhật được ứng dụng");
      setUpdateBusyAction(null);
    }
  }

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

  if (installingVersion !== null) {
    return <UpdateInstallingScreen targetVersion={installingVersion} />;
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

  const updateCheckDisabled =
    !update ||
    !update.configured ||
    updateBusyAction !== null ||
    update.status === "checking" ||
    update.status === "downloading" ||
    update.status === "installing" ||
    update.status === "ready";
  const updateCheckTitle = !update
    ? "Đang tải thông tin cập nhật"
    : !update.configured
      ? "Chưa cấu hình nguồn cập nhật (facebookGroupPublisher.updateUrl trong package.json)"
      : update.status === "ready"
        ? "Bản cập nhật đã được tải sẵn"
        : "Kiểm tra bản cập nhật mới";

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
          <div className="topbar-actions">
            {update && <span className="version-label">v{update.currentVersion}</span>}
            <button
              type="button"
              className="button small-button"
              disabled={updateCheckDisabled}
              title={updateCheckTitle}
              onClick={() => void handleCheckUpdate()}
            >
              {updateBusyAction === "check" || update?.status === "checking"
                ? "Đang kiểm tra..."
                : "Kiểm tra cập nhật"}
            </button>
            <button
              type="button"
              className="button danger-outline"
              onClick={() => void handleShutdown()}
              disabled={shutdownState === "closing"}
            >
              {shutdownState === "closing" ? "Đang thoát..." : "Thoát"}
            </button>
          </div>
        </div>
      </header>

      <main className="page">
        {update && (
          <UpdateBanner
            update={update}
            busy={updateBusyAction !== null}
            onCheck={() => void handleCheckUpdate()}
            onDownload={() => void handleDownloadUpdate()}
            onInstall={() => void handleInstallUpdate()}
          />
        )}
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
