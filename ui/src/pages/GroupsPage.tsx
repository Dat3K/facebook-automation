import { useEffect, useRef, useState } from "react";
import type { ChangeEvent } from "react";
import { api } from "../api";
import { ImportGroupsModal } from "../components/ImportGroupsModal";
import { Modal } from "../components/Modal";
import { displayName, formatDateTime, POST_STATUS_LABEL } from "../format";
import type { ClusterDto, GroupDto, GroupImportResultDto } from "../../../shared/types";

type ClusterEditorState =
  | { mode: "create" }
  | { mode: "edit"; cluster: ClusterDto };

function sortClusters(clusters: ClusterDto[]): ClusterDto[] {
  return [...clusters].sort((a, b) =>
    a.name.localeCompare(b.name, "vi", { sensitivity: "base" }),
  );
}

export default function GroupsPage() {
  const [groups, setGroups] = useState<GroupDto[]>([]);
  const [clusters, setClusters] = useState<ClusterDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [addText, setAddText] = useState("");
  const [adding, setAdding] = useState(false);
  const [skipped, setSkipped] = useState<{ input: string; reason: string }[]>([]);
  const [clusterEditor, setClusterEditor] = useState<ClusterEditorState | null>(null);
  const [exporting, setExporting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [importFile, setImportFile] = useState<{ fileName: string; csv: string } | null>(null);

  async function loadAll() {
    setLoading(true);
    try {
      const [groupData, clusterData] = await Promise.all([
        api.listGroups(),
        api.listClusters(),
      ]);
      setGroups(groupData);
      setClusters(clusterData);
      setError(null);
    } catch (loadError) {
      setError(
        loadError instanceof Error ? loadError.message : "Không tải được danh sách Group",
      );
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadAll();
  }, []);

  function handleClusterSaved(saved: ClusterDto, mode: "create" | "edit") {
    setClusters((prev) =>
      sortClusters(
        mode === "create"
          ? [...prev.filter((item) => item.id !== saved.id), saved]
          : prev.map((item) => (item.id === saved.id ? saved : item)),
      ),
    );
    setClusterEditor(null);
    setError(null);
    setNotice(
      mode === "create" ? `Đã tạo cụm "${saved.name}".` : `Đã cập nhật cụm "${saved.name}".`,
    );
  }

  async function handleDeleteCluster(cluster: ClusterDto) {
    if (
      !window.confirm(`Xóa cụm "${cluster.name}"? Các Group trong cụm vẫn được giữ nguyên.`)
    ) {
      return;
    }
    setError(null);
    setNotice(null);
    try {
      await api.deleteCluster(cluster.id);
      setClusters((prev) => prev.filter((item) => item.id !== cluster.id));
      setNotice(`Đã xóa cụm "${cluster.name}".`);
    } catch (deleteError) {
      setError(deleteError instanceof Error ? deleteError.message : "Không xóa được cụm");
    }
  }

  async function handleAdd() {
    if (!addText.trim()) {
      setError("Hãy dán ít nhất 1 URL Group");
      return;
    }
    setAdding(true);
    setError(null);
    setNotice(null);
    try {
      const result = await api.addGroupsText(addText);
      setSkipped(result.skipped);
      setNotice(
        `Đã thêm ${result.added.length} Group${result.skipped.length > 0 ? `, bỏ qua ${result.skipped.length} dòng` : ""}.`,
      );
      if (result.added.length > 0) setAddText("");
      await loadAll();
    } catch (addError) {
      setError(addError instanceof Error ? addError.message : "Không thêm được Group");
    } finally {
      setAdding(false);
    }
  }

  async function handleExport() {
    setExporting(true);
    setError(null);
    setNotice(null);
    try {
      const { filename, blob } = await api.exportGroupsCsv();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = filename;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setNotice(`Đã xuất file ${filename}.`);
    } catch (exportError) {
      setError(
        exportError instanceof Error ? exportError.message : "Không xuất được danh sách Group",
      );
    } finally {
      setExporting(false);
    }
  }

  function handlePickImportFile() {
    if (!fileInputRef.current) return;
    fileInputRef.current.value = "";
    fileInputRef.current.click();
  }

  async function handleImportFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    setError(null);
    setNotice(null);
    try {
      const csv = await file.text();
      setImportFile({ fileName: file.name, csv });
    } catch (readError) {
      setError(readError instanceof Error ? readError.message : "Không đọc được file CSV");
    }
  }

  function handleImported(result: GroupImportResultDto) {
    setImportFile(null);
    const parts = [`thêm ${result.addedGroups} Group`, `cập nhật ${result.updatedGroups} Group`];
    if (result.unchangedGroups > 0) parts.push(`giữ nguyên ${result.unchangedGroups} Group`);
    if (result.createdClusters > 0) parts.push(`tạo ${result.createdClusters} cụm`);
    if (result.addedClusterMembers > 0) {
      parts.push(`thêm ${result.addedClusterMembers} thành viên cụm`);
    }
    if (result.issues.length > 0) parts.push(`bỏ qua ${result.issues.length} dòng`);
    setNotice(`Đã nhập CSV: ${parts.join(", ")}.`);
    void loadAll();
  }

  const enabledCount = groups.filter((group) => group.enabled).length;

  return (
    <div className="stack">
      <div className="page-heading">
        <div>
          <h1>Nhóm đích</h1>
          <p className="muted">
            Danh sách Facebook Group sẽ nhận bài. {groups.length} Group · {enabledCount} đang bật.
          </p>
        </div>
      </div>

      {error && <div className="alert error">{error}</div>}
      {notice && <div className="alert success">{notice}</div>}

      <section className="card">
        <h2>Thêm Group</h2>
        <p className="muted small">
          Dán URL Group (dạng <code>facebook.com/groups/&lt;id-hoặc-slug&gt;</code>), mỗi dòng một URL.
        </p>
        <p className="muted small">
          Nhập/Xuất CSV gồm các cột <code>url;name;notes;enabled;clusters</code> (xuất bằng dấu{" "}
          <code>;</code> để mở trực tiếp bằng Excel; nhập tự nhận <code>,</code>, <code>;</code> hoặc
          tab). Nhập CSV cập nhật Group trùng URL, thêm Group và Cụm mới, không xóa Group hoặc thành
          viên Cụm không có trong file.
        </p>
        <textarea
          className="input"
          rows={4}
          placeholder={"https://www.facebook.com/groups/1234567890/\nhttps://www.facebook.com/groups/ten-nhom/"}
          value={addText}
          onChange={(event) => setAddText(event.target.value)}
          disabled={adding}
        />
        <div className="row gap wrap" style={{ marginTop: 12 }}>
          <button
            type="button"
            className="button primary"
            onClick={() => void handleAdd()}
            disabled={adding || !addText.trim()}
          >
            {adding ? "Đang thêm..." : "Thêm Group"}
          </button>
          <button
            type="button"
            className="button"
            onClick={() => void loadAll()}
            disabled={loading}
          >
            Làm mới
          </button>
          <button
            type="button"
            className="button"
            onClick={handlePickImportFile}
            disabled={adding || exporting}
          >
            Nhập CSV
          </button>
          <button
            type="button"
            className="button"
            onClick={() => void handleExport()}
            disabled={groups.length === 0 || exporting}
            title={groups.length === 0 ? "Chưa có Group để xuất" : undefined}
          >
            {exporting ? "Đang xuất..." : "Xuất CSV"}
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".csv,text/csv"
            onChange={(event) => void handleImportFileChange(event)}
            style={{ display: "none" }}
          />
        </div>

        {skipped.length > 0 && (
          <div className="alert warning" style={{ marginTop: 12 }}>
            <strong>Dòng bị bỏ qua:</strong>
            <ul className="compact-list">
              {skipped.map((item, index) => (
                <li key={`${item.input}-${index}`}>
                  <code>{item.input}</code> — {item.reason}
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>

      <section className="card stack">
        <div className="section-heading">
          <div>
            <h2>Cụm Group</h2>
            <p className="muted small">
              Chia Group thành các cụm để khi chạy campaign chọn nhanh cả cụm hoặc chọn từng
              Group lẻ. Một Group có thể thuộc nhiều cụm; cụm không giới hạn số Group, khi đăng
              chỉ lấy các Group đang bật.
            </p>
          </div>
          <button
            type="button"
            className="button primary"
            onClick={() => setClusterEditor({ mode: "create" })}
          >
            + Tạo cụm
          </button>
        </div>
        {clusters.length === 0 ? (
          <div className="muted small">
            Chưa có cụm nào. Bấm “Tạo cụm” để gom các Group lại.
          </div>
        ) : (
          <div className="cluster-list">
            {clusters.map((cluster) => (
              <ClusterCard
                key={cluster.id}
                cluster={cluster}
                groups={groups}
                onEdit={() => setClusterEditor({ mode: "edit", cluster })}
                onDelete={() => void handleDeleteCluster(cluster)}
              />
            ))}
          </div>
        )}
      </section>

      <section className="stack">
        {loading && groups.length === 0 && <div className="card muted">Đang tải danh sách Group...</div>}
        {!loading && groups.length === 0 && (
          <div className="card empty-state">
            <strong>Chưa có Group nào.</strong>
            <p className="muted">Thêm URL Group ở phía trên để bắt đầu.</p>
          </div>
        )}
        {groups.map((group) => (
          <GroupRow
            key={group.id}
            group={group}
            clusterNames={clusters
              .filter((cluster) => cluster.groupIds.includes(group.id))
              .map((cluster) => cluster.name)}
            onChanged={(updated) => {
              setGroups((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
            }}
            onDeleted={(id) => {
              setGroups((prev) => prev.filter((item) => item.id !== id));
              setClusters((prev) =>
                prev.map((cluster) => ({
                  ...cluster,
                  groupIds: cluster.groupIds.filter((groupId) => groupId !== id),
                })),
              );
            }}
          />
        ))}
      </section>

      {clusterEditor && (
        <ClusterEditorModal
          mode={clusterEditor.mode}
          cluster={clusterEditor.mode === "edit" ? clusterEditor.cluster : null}
          groups={groups}
          onClose={() => setClusterEditor(null)}
          onSaved={handleClusterSaved}
        />
      )}

      {importFile && (
        <ImportGroupsModal
          fileName={importFile.fileName}
          csv={importFile.csv}
          onClose={() => setImportFile(null)}
          onImported={handleImported}
        />
      )}
    </div>
  );
}

function GroupRow({
  group,
  clusterNames,
  onChanged,
  onDeleted,
}: {
  group: GroupDto;
  clusterNames: string[];
  onChanged: (group: GroupDto) => void;
  onDeleted: (id: number) => void;
}) {
  const [name, setName] = useState(group.name);
  const [notes, setNotes] = useState(group.notes);
  const [enabled, setEnabled] = useState(group.enabled);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setName(group.name);
    setNotes(group.notes);
    setEnabled(group.enabled);
  }, [group.id, group.name, group.notes, group.enabled]);

  const dirty = name !== group.name || notes !== group.notes || enabled !== group.enabled;

  async function save() {
    setBusy(true);
    setError(null);
    try {
      const updated = await api.updateGroup(group.id, { name, notes, enabled });
      onChanged(updated);
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Không lưu được Group");
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!window.confirm(`Xóa Group "${displayName(group)}" khỏi danh sách?`)) return;
    setBusy(true);
    setError(null);
    try {
      await api.deleteGroup(group.id);
      onDeleted(group.id);
    } catch (deleteError) {
      setError(deleteError instanceof Error ? deleteError.message : "Không xóa được Group");
      setBusy(false);
    }
  }

  return (
    <div className={`card group-card ${enabled ? "" : "group-disabled"}`}>
      <div className="group-head">
        <div className="group-title-line">
          <span className="badge badge-neutral">#{group.id}</span>
          <input
            className="input input-compact"
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Tên hiển thị (tùy chọn)"
            aria-label="Tên hiển thị Group"
            disabled={busy}
          />
        </div>
        <div className="row gap small wrap">
          {group.lastPostStatus ? (
            <>
              <span className={`badge post-${group.lastPostStatus}`}>
                Lần trước: {POST_STATUS_LABEL[group.lastPostStatus]}
              </span>
              <span className="muted small">{formatDateTime(group.lastPostAt)}</span>
            </>
          ) : (
            <span className="muted small">Chưa đăng lần nào</span>
          )}
        </div>
      </div>

      <div className="group-url-line">
        <a href={group.url} target="_blank" rel="noreferrer" className="link">
          {group.url}
        </a>
      </div>

      {clusterNames.length > 0 && (
        <div className="group-cluster-line">
          <span className="muted small">Thuộc cụm:</span>
          {clusterNames.map((name) => (
            <span key={name} className="badge badge-cluster">
              {name}
            </span>
          ))}
        </div>
      )}

      <div className="group-fields">
        <input
          className="input"
          value={notes}
          onChange={(event) => setNotes(event.target.value)}
          placeholder="Ghi chú: quy định nhóm, duyệt bài, cấm link..."
          aria-label="Ghi chú Group"
          disabled={busy}
        />
        <label className="checkbox-inline">
          <input
            type="checkbox"
            checked={enabled}
            onChange={(event) => setEnabled(event.target.checked)}
            disabled={busy}
          />
          Bật
        </label>
        <button
          type="button"
          className="button primary"
          onClick={() => void save()}
          disabled={busy || !dirty}
        >
          {busy ? "Đang lưu..." : "Lưu"}
        </button>
        <button
          type="button"
          className="button danger-outline"
          onClick={() => void remove()}
          disabled={busy}
        >
          Xóa
        </button>
      </div>
      {error && <div className="alert error small-alert">{error}</div>}
    </div>
  );
}

function ClusterCard({
  cluster,
  groups,
  onEdit,
  onDelete,
}: {
  cluster: ClusterDto;
  groups: GroupDto[];
  onEdit: () => void;
  onDelete: () => void;
}) {
  const groupsById = new Map(groups.map((group) => [group.id, group]));
  const memberGroups = cluster.groupIds
    .map((id) => groupsById.get(id))
    .filter((group): group is GroupDto => Boolean(group));
  const enabledCount = memberGroups.filter((group) => group.enabled).length;
  const names = memberGroups.map((group) => displayName(group));
  const memberText =
    names.length === 0
      ? "Chưa có Group nào trong cụm."
      : names.length > 4
        ? `${names.slice(0, 4).join(", ")} +${names.length - 4}`
        : names.join(", ");

  return (
    <div className="cluster-card">
      <div className="cluster-card-head">
        <div className="cluster-card-title">
          <strong>{cluster.name}</strong>
          <span className="badge badge-cluster">{cluster.groupIds.length} Group</span>
          {cluster.groupIds.length > 0 && (
            <span className="muted small">{enabledCount} đang bật</span>
          )}
        </div>
        <div className="row gap wrap">
          <button type="button" className="button small-button" onClick={onEdit}>
            Sửa cụm
          </button>
          <button type="button" className="button small-button danger-outline" onClick={onDelete}>
            Xóa
          </button>
        </div>
      </div>
      <div className="cluster-members">{memberText}</div>
    </div>
  );
}

function ClusterEditorModal({
  mode,
  cluster,
  groups,
  onClose,
  onSaved,
}: {
  mode: "create" | "edit";
  cluster: ClusterDto | null;
  groups: GroupDto[];
  onClose: () => void;
  onSaved: (cluster: ClusterDto, mode: "create" | "edit") => void;
}) {
  const [name, setName] = useState(cluster?.name ?? "");
  const [selectedIds, setSelectedIds] = useState<number[]>(cluster?.groupIds ?? []);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function toggle(groupId: number) {
    setSelectedIds((prev) =>
      prev.includes(groupId) ? prev.filter((id) => id !== groupId) : [...prev, groupId],
    );
  }

  async function handleSave() {
    const trimmed = name.trim();
    if (!trimmed) {
      setError("Hãy nhập tên cụm");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      let saved: ClusterDto;
      if (mode === "create") {
        saved = await api.createCluster({ name: trimmed, groupIds: selectedIds });
      } else {
        if (!cluster) throw new Error("Thiếu thông tin cụm");
        saved = await api.updateCluster(cluster.id, { name: trimmed, groupIds: selectedIds });
      }
      onSaved(saved, mode);
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Không lưu được cụm");
      setSaving(false);
    }
  }

  return (
    <Modal
      title={mode === "create" ? "Tạo cụm mới" : `Sửa cụm "${cluster?.name ?? ""}"`}
      onClose={onClose}
      wide
      footer={
        <>
          <button type="button" className="button" onClick={onClose} disabled={saving}>
            Hủy
          </button>
          <button
            type="button"
            className="button primary"
            onClick={() => void handleSave()}
            disabled={saving || !name.trim()}
          >
            {saving ? "Đang lưu..." : mode === "create" ? "Tạo cụm" : "Lưu cụm"}
          </button>
        </>
      }
    >
      <label className="field">
        <span>Tên cụm</span>
        <input
          className="input"
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder="Ví dụ: Nhóm mua bán Hà Nội"
          maxLength={80}
          disabled={saving}
          autoFocus
        />
      </label>
      {error && <div className="alert error">{error}</div>}
      <div className="section-heading">
        <div>
          <h3>Chọn Group trong cụm</h3>
          <p className="muted small">
            Group đang tắt vẫn có thể nằm trong cụm nhưng sẽ không được chọn khi chạy campaign.
          </p>
        </div>
        <span className="badge badge-neutral">Đã chọn {selectedIds.length}</span>
      </div>
      {groups.length === 0 ? (
        <div className="alert warning">
          Chưa có Group nào. Hãy thêm Group trước rồi quay lại gán vào cụm.
        </div>
      ) : (
        <div className="group-pick-grid modal-group-grid">
          {groups.map((group) => {
            const checked = selectedIds.includes(group.id);
            return (
              <label key={group.id} className={`group-pick ${checked ? "selected" : ""}`}>
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() => toggle(group.id)}
                  disabled={saving}
                />
                <span className="group-pick-body">
                  <span className="group-pick-name">
                    {displayName(group)}
                    {!group.enabled && (
                      <span className="badge badge-neutral" style={{ marginLeft: 6 }}>
                        Đang tắt
                      </span>
                    )}
                  </span>
                  <span className="group-pick-url">{group.url}</span>
                  {group.notes && <span className="group-pick-notes">{group.notes}</span>}
                </span>
              </label>
            );
          })}
        </div>
      )}
    </Modal>
  );
}
