import { useEffect, useState } from "react";
import { api } from "../api";
import { PostsTable, WarningsBox } from "../components/PostsTable";
import {
  CAMPAIGN_STATUS_LABEL,
  displayName,
  formatDateTime,
} from "../format";
import type {
  CampaignDetailDto,
  CampaignSummaryDto,
  ClusterDto,
  GroupDto,
  PreviewResponseDto,
  SessionStatusDto,
} from "../../../shared/types";

interface RunPageProps {
  campaignId: number | null;
  onSelectCampaign: (id: number | null) => void;
  onCampaignStarted: (id: number) => void;
}

function formatRemaining(ms: number): string {
  const totalSeconds = Math.max(0, Math.ceil(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

export default function RunPage({
  campaignId,
  onSelectCampaign,
  onCampaignStarted,
}: RunPageProps) {
  const [drafts, setDrafts] = useState<CampaignSummaryDto[]>([]);
  const [groups, setGroups] = useState<GroupDto[]>([]);
  const [clusters, setClusters] = useState<ClusterDto[]>([]);
  const [detail, setDetail] = useState<CampaignDetailDto | null>(null);
  const [selectedClusterIds, setSelectedClusterIds] = useState<number[]>([]);
  const [individualGroupIds, setIndividualGroupIds] = useState<number[]>([]);
  const [preview, setPreview] = useState<PreviewResponseDto | null>(null);
  const [session, setSession] = useState<SessionStatusDto | null>(null);
  const [baseLoading, setBaseLoading] = useState(true);
  const [detailLoading, setDetailLoading] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [starting, setStarting] = useState(false);
  const [sessionBusy, setSessionBusy] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [nowTick, setNowTick] = useState(() => Date.now());

  async function refreshBase() {
    setBaseLoading(true);
    try {
      const [groupData, sessionData, campaignList, clusterData] = await Promise.all([
        api.listGroups(),
        api.sessionStatus(),
        api.listCampaigns("draft"),
        api.listClusters(),
      ]);
      const enabledGroups = groupData.filter((group) => group.enabled);
      const enabledIds = new Set(enabledGroups.map((group) => group.id));
      setGroups(enabledGroups);
      setClusters(clusterData);
      setSession(sessionData);
      setDrafts(campaignList);
      setSelectedClusterIds((prev) =>
        prev.filter((id) => clusterData.some((cluster) => cluster.id === id)),
      );
      setIndividualGroupIds((prev) => prev.filter((id) => enabledIds.has(id)));
      setError(null);
    } catch (loadError) {
      setError(
        loadError instanceof Error ? loadError.message : "Không tải được dữ liệu trang Chạy",
      );
    } finally {
      setBaseLoading(false);
    }
  }

  useEffect(() => {
    void refreshBase();
  }, []);

  useEffect(() => {
    setPreview(null);
    setSelectedClusterIds([]);
    setIndividualGroupIds([]);
    setError(null);
    setNotice(null);
    if (campaignId === null) {
      setDetail(null);
      return;
    }
    let cancelled = false;
    setDetailLoading(true);
    void (async () => {
      try {
        const loaded = await api.getCampaign(campaignId);
        if (!cancelled) setDetail(loaded);
      } catch (loadError) {
        if (!cancelled) {
          setDetail(null);
          setError(loadError instanceof Error ? loadError.message : "Không tải được campaign");
        }
      } finally {
        if (!cancelled) setDetailLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [campaignId]);

  useEffect(() => {
    if (!detail || (detail.status !== "running" && detail.status !== "paused")) return;
    const id = detail.id;
    const timer = window.setInterval(() => {
      void api
        .getCampaign(id)
        .then((updated) => setDetail(updated))
        .catch(() => undefined);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [detail?.id, detail?.status]);

  useEffect(() => {
    if (!detail || detail.status !== "running") return;
    const timer = window.setInterval(() => setNowTick(Date.now()), 500);
    return () => window.clearInterval(timer);
  }, [detail?.id, detail?.status]);

  const enabledGroupsById = new Map(groups.map((group) => [group.id, group]));
  const clustersById = new Map(clusters.map((cluster) => [cluster.id, cluster]));
  const groupIdsFromSelectedClusters = new Set<number>();
  for (const clusterId of selectedClusterIds) {
    const cluster = clustersById.get(clusterId);
    if (!cluster) continue;
    for (const groupId of cluster.groupIds) {
      if (enabledGroupsById.has(groupId)) groupIdsFromSelectedClusters.add(groupId);
    }
  }
  const selectedGroupIds = Array.from(
    new Set([
      ...groupIdsFromSelectedClusters,
      ...individualGroupIds.filter((id) => enabledGroupsById.has(id)),
    ]),
  );

  async function handleOpenLogin() {
    setSessionBusy(true);
    setError(null);
    setNotice(null);
    try {
      const status = await api.openLogin();
      setSession(status);
      setNotice(
        status.loggedIn
          ? "Đã đăng nhập Facebook."
          : "Đã mở cửa sổ Chrome/Edge. Hãy đăng nhập Facebook trong cửa sổ đó rồi bấm “Kiểm tra lại”.",
      );
    } catch (loginError) {
      setError(loginError instanceof Error ? loginError.message : "Không mở được trình duyệt");
    } finally {
      setSessionBusy(false);
    }
  }

  async function handleCheckSession() {
    setSessionBusy(true);
    setError(null);
    try {
      const status = await api.sessionStatus();
      setSession(status);
      if (status.loggedIn) setNotice("Đã đăng nhập Facebook.");
    } catch (sessionError) {
      setError(sessionError instanceof Error ? sessionError.message : "Không kiểm tra được phiên");
    } finally {
      setSessionBusy(false);
    }
  }

  function toggleCluster(clusterId: number) {
    setError(null);
    setPreview(null);
    if (selectedClusterIds.includes(clusterId)) {
      setSelectedClusterIds((prev) => prev.filter((id) => id !== clusterId));
      return;
    }
    const cluster = clustersById.get(clusterId);
    if (!cluster) return;
    const enabledMemberIds = cluster.groupIds.filter((id) => enabledGroupsById.has(id));
    if (enabledMemberIds.length === 0) {
      setError(`Cụm "${cluster.name}" không có Group nào đang bật.`);
      return;
    }
    setSelectedClusterIds((prev) => [...prev, clusterId]);
  }

  function toggleGroup(groupId: number) {
    setError(null);
    setPreview(null);
    if (groupIdsFromSelectedClusters.has(groupId)) return;
    if (individualGroupIds.includes(groupId)) {
      setIndividualGroupIds((prev) => prev.filter((id) => id !== groupId));
      return;
    }
    setIndividualGroupIds((prev) => [...prev, groupId]);
  }

  function selectAllGroups() {
    setPreview(null);
    setError(null);
    setNotice(null);
    setSelectedClusterIds([]);
    setIndividualGroupIds(groups.map((group) => group.id));
  }

  function clearGroups() {
    setSelectedClusterIds([]);
    setIndividualGroupIds([]);
    setPreview(null);
  }

  async function handlePreview() {
    if (!detail) return;
    if (selectedGroupIds.length === 0) {
      setError("Hãy chọn ít nhất 1 Group");
      return;
    }
    setPreviewing(true);
    setError(null);
    try {
      const result = await api.previewCampaign(detail.id, selectedGroupIds);
      setPreview(result);
    } catch (previewError) {
      setError(previewError instanceof Error ? previewError.message : "Không xem trước được");
    } finally {
      setPreviewing(false);
    }
  }

  async function handleStart() {
    if (!detail) return;
    if (selectedGroupIds.length === 0) {
      setError("Hãy chọn ít nhất 1 Group");
      return;
    }
    setStarting(true);
    setError(null);
    setNotice(null);
    try {
      const started = await api.startCampaign(detail.id, selectedGroupIds);
      setDetail(started);
      setPreview(null);
      onCampaignStarted(started.id);
      const draftList = await api.listCampaigns("draft");
      setDrafts(draftList);
    } catch (startError) {
      setError(startError instanceof Error ? startError.message : "Không bắt đầu được campaign");
      void handleCheckSession();
    } finally {
      setStarting(false);
    }
  }

  async function handleAction(action: "pause" | "resume" | "cancel") {
    if (!detail) return;
    if (action === "cancel" && !window.confirm("Hủy campaign? Các Group chưa đăng sẽ bị bỏ qua.")) {
      return;
    }
    setActionBusy(true);
    setError(null);
    try {
      const updated =
        action === "pause"
          ? await api.pauseCampaign(detail.id)
          : action === "resume"
            ? await api.resumeCampaign(detail.id)
            : await api.cancelCampaign(detail.id);
      setDetail(updated);
    } catch (actionError) {
      setError(actionError instanceof Error ? actionError.message : "Không thực hiện được thao tác");
    } finally {
      setActionBusy(false);
    }
  }

  async function handleSelectDraft(value: string) {
    setError(null);
    setNotice(null);
    onSelectCampaign(value ? Number(value) : null);
  }

  const detailIsDraft = detail?.status === "draft";

  return (
    <div className="stack">
      <div className="page-heading">
        <div>
          <h1>Chạy campaign</h1>
          <p className="muted">
            Chọn nháp, chọn Group, xem trước phân bổ Variant rồi bắt đầu đăng bằng trình duyệt của bạn.
          </p>
        </div>
      </div>

      {error && <div className="alert error">{error}</div>}
      {notice && <div className="alert success">{notice}</div>}

      <SessionCard
        session={session}
        busy={sessionBusy}
        onOpen={() => void handleOpenLogin()}
        onCheck={() => void handleCheckSession()}
      />

      {detail && !detailIsDraft ? (
        <CampaignProgress
          detail={detail}
          nowTick={nowTick}
          actionBusy={actionBusy}
          onPause={() => void handleAction("pause")}
          onResume={() => void handleAction("resume")}
          onCancel={() => void handleAction("cancel")}
          onClearSelection={() => onSelectCampaign(null)}
        />
      ) : (
        <>
          <section className="card stack">
            <h2>Chọn nháp</h2>
            {baseLoading && drafts.length === 0 ? (
              <div className="muted">Đang tải...</div>
            ) : drafts.length === 0 ? (
              <div className="muted">
                Chưa có nháp. Sang tab <strong>Soạn nội dung</strong> để tạo nội dung mới.
              </div>
            ) : (
              <select
                className="input select"
                value={campaignId ?? ""}
                onChange={(event) => void handleSelectDraft(event.target.value)}
                disabled={starting || detailLoading}
                aria-label="Chọn nháp"
              >
                <option value="">— Chọn nháp —</option>
                {drafts.map((draft) => (
                  <option key={draft.id} value={draft.id}>
                    Nháp #{draft.id} ·{" "}
                    {draft.canonicalBody.replace(/\s+/g, " ").slice(0, 60) ||
                      "(không có nội dung chữ)"}
                    {draft.images.length > 0 ? ` · ${draft.images.length} ảnh` : ""}
                  </option>
                ))}
              </select>
            )}
            <div className="row gap wrap">
              <button type="button" className="button" onClick={() => void refreshBase()} disabled={baseLoading}>
                Làm mới
              </button>
              {detailLoading && <span className="muted small">Đang tải nháp...</span>}
            </div>
          </section>

          {detail && detailIsDraft && (
            <>
              <section className="card stack">
                <div className="section-heading">
                  <div>
                    <h2>Nháp #{detail.id}</h2>
                    <p className="muted small">
                      {detail.variants.length} Variant · {detail.images.length} ảnh. Chọn cụm hoặc
                      từng Group bên dưới (không giới hạn số Group).
                    </p>
                  </div>
                  <div className="row gap wrap">
                    <button
                      type="button"
                      className="button small-button"
                      onClick={selectAllGroups}
                      disabled={groups.length === 0 || starting}
                    >
                      Chọn tất cả
                    </button>
                    <button
                      type="button"
                      className="button small-button"
                      onClick={clearGroups}
                      disabled={selectedGroupIds.length === 0 || starting}
                    >
                      Bỏ chọn
                    </button>
                  </div>
                </div>

                <div className="cluster-pick-block">
                  <div className="section-heading">
                    <div>
                      <h3>Chọn theo cụm</h3>
                      <p className="muted small">
                        Tick cụm để chọn tất cả Group đang bật trong cụm; vẫn có thể tick thêm từng
                        Group lẻ bên dưới.
                      </p>
                    </div>
                  </div>
                  {clusters.length === 0 ? (
                    <p className="muted small">
                      Chưa có cụm nào. Tạo cụm ở tab <strong>Nhóm</strong> để chọn nhanh nhiều
                      Group.
                    </p>
                  ) : (
                    <div className="cluster-pick-grid">
                      {clusters.map((cluster) => {
                        const enabledCount = cluster.groupIds.filter((id) =>
                          enabledGroupsById.has(id),
                        ).length;
                        const disabledCount = cluster.groupIds.length - enabledCount;
                        const checked = selectedClusterIds.includes(cluster.id);
                        return (
                          <label
                            key={cluster.id}
                            className={`cluster-pick ${checked ? "selected" : ""} ${enabledCount === 0 ? "cluster-pick-empty" : ""
                              }`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleCluster(cluster.id)}
                              disabled={starting || (!checked && enabledCount === 0)}
                            />
                            <span className="cluster-pick-body">
                              <span className="cluster-pick-name">{cluster.name}</span>
                              <span className="cluster-pick-meta">
                                {enabledCount} Group đang bật
                                {disabledCount > 0 ? ` · ${disabledCount} đang tắt` : ""}
                              </span>
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  )}
                </div>

                {groups.length === 0 ? (
                  <div className="alert warning">
                    Chưa có Group đang bật. Vào tab <strong>Nhóm</strong> để thêm Group.
                  </div>
                ) : (
                  <div className="group-pick-grid">
                    {groups.map((group) => {
                      const inCluster = groupIdsFromSelectedClusters.has(group.id);
                      const checked = inCluster || individualGroupIds.includes(group.id);
                      return (
                        <label
                          key={group.id}
                          className={`group-pick ${checked ? "selected" : ""} ${inCluster ? "group-pick-locked" : ""
                            }`}
                          title={
                            inCluster
                              ? "Group đang được chọn qua cụm. Bỏ tick cụm để bỏ chọn riêng."
                              : undefined
                          }
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleGroup(group.id)}
                            disabled={starting || inCluster}
                          />
                          <span className="group-pick-body">
                            <span className="group-pick-name">{displayName(group)}</span>
                            <span className="group-pick-url">{group.url}</span>
                            {group.notes && <span className="group-pick-notes">{group.notes}</span>}
                            {inCluster && (
                              <span className="group-pick-cluster-hint">Chọn qua cụm</span>
                            )}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                )}

                <div className="row gap wrap">
                  <span className="badge badge-neutral">Đã chọn {selectedGroupIds.length} Group</span>
                  {selectedClusterIds.length > 0 && (
                    <span className="badge badge-cluster">{selectedClusterIds.length} cụm</span>
                  )}
                </div>

                <div className="row gap wrap">
                  <button
                    type="button"
                    className="button"
                    onClick={() => void handlePreview()}
                    disabled={previewing || starting || selectedGroupIds.length === 0}
                  >
                    {previewing ? "Đang xem trước..." : "Xem trước phân bổ Variant & cảnh báo"}
                  </button>
                  <button
                    type="button"
                    className="button primary"
                    onClick={() => void handleStart()}
                    disabled={starting || selectedGroupIds.length === 0}
                  >
                    {starting ? "Đang bắt đầu..." : "Bắt đầu đăng"}
                  </button>
                </div>
              </section>

              {preview && (
                <section className="card stack">
                  <h2>Xem trước</h2>
                  <WarningsBox warnings={preview.warnings} />
                  {preview.warnings.length === 0 && (
                    <div className="alert success">Không có cảnh báo ngưỡng mềm.</div>
                  )}
                  <div className="table-wrap">
                    <table className="table">
                      <thead>
                        <tr>
                          <th>#</th>
                          <th>Group</th>
                          <th>Variant</th>
                          <th>Nội dung xem trước</th>
                        </tr>
                      </thead>
                      <tbody>
                        {preview.assignments.map((assignment, index) => (
                          <tr key={assignment.groupId}>
                            <td>{index + 1}</td>
                            <td>{assignment.groupName}</td>
                            <td>#{assignment.variantIndex}</td>
                            <td className="preview-text">{assignment.textPreview || "(chỉ có ảnh)"}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}

function SessionCard({
  session,
  busy,
  onOpen,
  onCheck,
}: {
  session: SessionStatusDto | null;
  busy: boolean;
  onOpen: () => void;
  onCheck: () => void;
}) {
  let badgeClass = "badge-neutral";
  let badgeText = "Đang kiểm tra...";
  if (session) {
    if (session.loggedIn) {
      badgeClass = "post-live";
      badgeText = "Đã đăng nhập Facebook";
    } else if (session.browserOpen) {
      badgeClass = "post-pending";
      badgeText = "Trình duyệt đã mở — chưa đăng nhập";
    } else {
      badgeText = "Chưa mở trình duyệt";
    }
  }
  return (
    <section className="card session-card">
      <div>
        <h2>Phiên đăng nhập Facebook</h2>
        <div className="row gap wrap" style={{ marginTop: 8 }}>
          <span className={`badge ${badgeClass}`}>{badgeText}</span>
          {session?.mode === "mock" && <span className="badge badge-neutral">Chế độ mô phỏng (mock)</span>}
        </div>
        <p className="muted small" style={{ marginTop: 8 }}>
          Tool dùng Chrome/Edge riêng (profile trong thư mục data), bạn đăng nhập thủ công một lần; tool
          không lưu mật khẩu.
        </p>
      </div>
      <div className="row gap wrap">
        <button type="button" className="button" onClick={onOpen} disabled={busy}>
          {busy ? "Đang mở..." : "Mở Chrome/Edge để đăng nhập"}
        </button>
        <button type="button" className="button primary" onClick={onCheck} disabled={busy}>
          Kiểm tra lại
        </button>
      </div>
    </section>
  );
}

function CampaignProgress({
  detail,
  nowTick,
  actionBusy,
  onPause,
  onResume,
  onCancel,
  onClearSelection,
}: {
  detail: CampaignDetailDto;
  nowTick: number;
  actionBusy: boolean;
  onPause: () => void;
  onResume: () => void;
  onCancel: () => void;
  onClearSelection: () => void;
}) {
  const counts = detail.counts;
  const total = detail.posts.length;
  const done = counts.live + counts.pending + counts.failed + counts.skipped;
  const percent = total > 0 ? Math.round((done / total) * 100) : 0;
  const runtime = detail.runtime;
  const currentPost =
    runtime?.currentPosition !== null && runtime?.currentPosition !== undefined
      ? detail.posts.find((post) => post.position === runtime.currentPosition) ?? null
      : null;

  let activityText = "";
  if (detail.status === "running") {
    if (runtime?.currentPosition !== null && runtime?.currentPosition !== undefined) {
      activityText = currentPost
        ? `Đang đăng lên: ${currentPost.groupName}`
        : "Đang đăng bài...";
    } else if (runtime?.nextAt) {
      const remaining = new Date(runtime.nextAt).getTime() - nowTick;
      activityText = `Chờ Group tiếp theo sau ${formatRemaining(remaining)}`;
    } else {
      activityText = "Đang bắt đầu Group tiếp theo...";
    }
  } else if (detail.status === "paused") {
    activityText = "Đang tạm dừng — sẽ dừng sau Group hiện tại (nếu có).";
  } else if (detail.status === "completed") {
    activityText = "Campaign đã hoàn tất.";
  } else if (detail.status === "cancelled") {
    activityText = "Campaign đã bị hủy.";
  } else {
    activityText = "Campaign đã dừng.";
  }

  return (
    <section className="card stack">
      <div className="section-heading">
        <div>
          <h2>
            Campaign #{detail.id}{" "}
            <span className={`badge campaign-${detail.status}`}>
              {CAMPAIGN_STATUS_LABEL[detail.status]}
            </span>
          </h2>
          <p className="muted small">
            Bắt đầu: {formatDateTime(detail.startedAt)} · Kết thúc: {formatDateTime(detail.finishedAt)}
          </p>
        </div>
        <div className="row gap wrap">
          {detail.status === "running" && (
            <>
              <button type="button" className="button" onClick={onPause} disabled={actionBusy}>
                Tạm dừng
              </button>
              <button
                type="button"
                className="button danger-outline"
                onClick={onCancel}
                disabled={actionBusy}
              >
                Hủy campaign
              </button>
            </>
          )}
          {detail.status === "paused" && (
            <>
              <button type="button" className="button primary" onClick={onResume} disabled={actionBusy}>
                Tiếp tục
              </button>
              <button
                type="button"
                className="button danger-outline"
                onClick={onCancel}
                disabled={actionBusy}
              >
                Hủy campaign
              </button>
            </>
          )}
          {(detail.status === "completed" ||
            detail.status === "stopped" ||
            detail.status === "cancelled") && (
              <button type="button" className="button" onClick={onClearSelection}>
                Chọn nháp khác
              </button>
            )}
        </div>
      </div>

      {detail.stopReason && <div className="alert error">Lý do dừng: {detail.stopReason}</div>}
      <WarningsBox warnings={detail.warnings} />

      <div className="progress-summary">
        <div className="progress-line">
          <span className="muted">{activityText}</span>
          <span className="strong">
            {done}/{total} Group
          </span>
        </div>
        <div className="progress-track" aria-hidden="true">
          <div className={`progress-fill status-${detail.status}`} style={{ width: `${percent}%` }} />
        </div>
        <div className="row gap wrap small">
          <span className="badge post-live">Đã đăng: {counts.live}</span>
          <span className="badge post-pending">Chờ duyệt: {counts.pending}</span>
          <span className="badge post-failed">Lỗi: {counts.failed}</span>
          <span className="badge post-skipped">Bỏ qua: {counts.skipped}</span>
          <span className="badge post-queued">Chờ đăng: {counts.queued}</span>
        </div>
      </div>

      <PostsTable posts={detail.posts} />
    </section>
  );
}
