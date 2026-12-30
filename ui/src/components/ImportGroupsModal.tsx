import { useEffect, useState } from "react";
import { api } from "../api";
import { Modal } from "./Modal";
import type {
  GroupImportField,
  GroupImportPreviewDto,
  GroupImportResultDto,
} from "../../../shared/types";

const FIELD_LABEL: Record<GroupImportField, string> = {
  name: "tên",
  notes: "ghi chú",
  enabled: "bật/tắt",
};

interface ImportGroupsModalProps {
  fileName: string;
  csv: string;
  onClose: () => void;
  onImported: (result: GroupImportResultDto) => void;
}

export function ImportGroupsModal({ fileName, csv, onClose, onImported }: ImportGroupsModalProps) {
  const [preview, setPreview] = useState<GroupImportPreviewDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    api
      .previewGroupImport(csv)
      .then((data) => {
        if (!cancelled) setPreview(data);
      })
      .catch((previewError: unknown) => {
        if (!cancelled) {
          setError(
            previewError instanceof Error
              ? previewError.message
              : "Không xem trước được file CSV",
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [csv]);

  const nothingToApply =
    preview !== null &&
    preview.add.length === 0 &&
    preview.update.length === 0 &&
    preview.clusters.length === 0;

  async function handleConfirm() {
    if (!preview || nothingToApply) return;
    setApplying(true);
    setError(null);
    try {
      const result = await api.importGroupsCsv(csv);
      onImported(result);
    } catch (importError) {
      setError(importError instanceof Error ? importError.message : "Không nhập được file CSV");
      setApplying(false);
    }
  }

  const newClusterCount = preview?.clusters.filter((cluster) => cluster.isNew).length ?? 0;
  const addedMemberCount =
    preview?.clusters.reduce((total, cluster) => total + cluster.addedMembers, 0) ?? 0;

  return (
    <Modal
      title={`Nhập danh sách từ ${fileName}`}
      onClose={onClose}
      wide
      footer={
        <>
          <button type="button" className="button" onClick={onClose} disabled={applying}>
            Hủy
          </button>
          <button
            type="button"
            className="button primary"
            onClick={() => void handleConfirm()}
            disabled={!preview || loading || applying || nothingToApply}
          >
            {applying ? "Đang nhập..." : "Xác nhận nhập"}
          </button>
        </>
      }
    >
      {loading && <div className="muted">Đang đọc và kiểm tra file CSV...</div>}
      {error && <div className="alert error">{error}</div>}
      {preview && (
        <>
          <p className="muted small">
            Đọc {preview.rowsRead} dòng dữ liệu. Group trùng URL được cập nhật theo file; Group và
            thành viên Cụm không có trong file được giữ nguyên.
          </p>
          <div className="row gap wrap">
            <span className="badge post-live">Thêm mới {preview.add.length} Group</span>
            <span className="badge campaign-running">Cập nhật {preview.update.length} Group</span>
            <span className="badge badge-neutral">Không đổi {preview.unchanged}</span>
            {newClusterCount > 0 && (
              <span className="badge badge-cluster">Cụm mới {newClusterCount}</span>
            )}
            {addedMemberCount > 0 && (
              <span className="badge badge-cluster">+{addedMemberCount} lượt vào cụm</span>
            )}
            {preview.issues.length > 0 && (
              <span className="badge post-failed">Bỏ qua {preview.issues.length} dòng</span>
            )}
          </div>

          {nothingToApply && <div className="alert success">Không có thay đổi nào để nhập.</div>}

          {preview.add.length > 0 && (
            <div className="import-section">
              <h3>Group thêm mới ({preview.add.length})</h3>
              <div className="import-list">
                {preview.add.map((entry) => (
                  <div key={`add-${entry.line}-${entry.url}`} className="import-list-item">
                    <span>
                      <span className="muted">Dòng {entry.line}: </span>
                      <strong>{entry.name || entry.url}</strong>{" "}
                      {!entry.enabled && <span className="badge badge-neutral">Đang tắt</span>}
                    </span>
                    {entry.name && <span className="muted">{entry.url}</span>}
                    {entry.clusters.length > 0 && (
                      <span className="row gap wrap">
                        {entry.clusters.map((name) => (
                          <span key={name} className="badge badge-cluster">
                            {name}
                          </span>
                        ))}
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {preview.update.length > 0 && (
            <div className="import-section">
              <h3>Group cập nhật ({preview.update.length})</h3>
              <div className="import-list">
                {preview.update.map((entry) => (
                  <div key={`update-${entry.line}-${entry.url}`} className="import-list-item">
                    <span>
                      <span className="muted">Dòng {entry.line}: </span>
                      <strong>{entry.name || entry.url}</strong>
                    </span>
                    <span className="muted">
                      Đổi: {entry.changedFields.map((field) => FIELD_LABEL[field]).join(", ")}
                    </span>
                    {entry.clusters.length > 0 && (
                      <span className="row gap wrap">
                        {entry.clusters.map((name) => (
                          <span key={name} className="badge badge-cluster">
                            {name}
                          </span>
                        ))}
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {preview.clusters.length > 0 && (
            <div className="import-section">
              <h3>Cụm thay đổi ({preview.clusters.length})</h3>
              <div className="import-list">
                {preview.clusters.map((cluster) => (
                  <div key={`cluster-${cluster.name}`} className="import-list-item">
                    <span>
                      <strong>{cluster.name}</strong>{" "}
                      {cluster.isNew ? (
                        <span className="badge post-live">Cụm mới</span>
                      ) : (
                        <span className="badge badge-neutral">Cụm đã có</span>
                      )}
                    </span>
                    <span className="muted">
                      +{cluster.addedMembers} thành viên · tổng {cluster.totalMembers} Group
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {preview.issues.length > 0 && (
            <details
              className="details-block"
              open={preview.add.length === 0 && preview.update.length === 0 && preview.clusters.length === 0}
            >
              <summary>Dòng bị bỏ qua / lỗi ({preview.issues.length})</summary>
              <ul className="compact-list">
                {preview.issues.map((issue, index) => (
                  <li key={`issue-${issue.line}-${index}`}>
                    Dòng {issue.line}: <code>{issue.input || "(trống)"}</code> — {issue.reason}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </>
      )}
    </Modal>
  );
}
