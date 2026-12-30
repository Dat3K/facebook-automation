import { useEffect, useState } from "react";
import { api } from "../api";
import { Modal } from "./Modal";
import { formatDateTime } from "../format";
import type { ImageAssetDto } from "../../../shared/types";

interface ImageLibraryModalProps {
  attached: string[];
  onClose: () => void;
  onAdd: (filenames: string[]) => void;
}

function formatSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}

export function ImageLibraryModal({ attached, onClose, onAdd }: ImageLibraryModalProps) {
  const [assets, setAssets] = useState<ImageAssetDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string[]>([]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    void api
      .listImages()
      .then((items) => {
        if (cancelled) return;
        setAssets(items);
        setError(null);
      })
      .catch((loadError: unknown) => {
        if (cancelled) return;
        setError(
          loadError instanceof Error ? loadError.message : "Không tải được ảnh đã tải lên",
        );
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  function toggle(filename: string) {
    if (attached.includes(filename)) return;
    setSelected((prev) =>
      prev.includes(filename) ? prev.filter((item) => item !== filename) : [...prev, filename],
    );
  }

  function handleAdd() {
    const ordered = assets
      .map((asset) => asset.filename)
      .filter((filename) => selected.includes(filename));
    if (ordered.length > 0) onAdd(ordered);
  }

  return (
    <Modal
      title="Chọn ảnh đã tải lên"
      onClose={onClose}
      wide
      footer={
        <>
          <button type="button" className="button" onClick={onClose}>
            Hủy
          </button>
          <button
            type="button"
            className="button primary"
            onClick={handleAdd}
            disabled={selected.length === 0}
          >
            {selected.length > 0 ? `Thêm ${selected.length} ảnh` : "Thêm ảnh"}
          </button>
        </>
      }
    >
      <p className="muted small" style={{ margin: 0 }}>
        Ảnh bạn đã tải lên ở bất kỳ nháp/campaign nào được lưu trong thư mục data/images. Ảnh đã có
        trong bài hiện tại được đánh dấu “Đã đính kèm”.
      </p>
      {error && <div className="alert error">{error}</div>}
      {loading ? (
        <div className="muted">Đang tải ảnh...</div>
      ) : assets.length === 0 ? (
        <div className="muted">Chưa có ảnh nào được tải lên. Hãy dùng nút “Chọn ảnh” để tải ảnh mới.</div>
      ) : (
        <div className="library-grid">
          {assets.map((asset) => {
            const isAttached = attached.includes(asset.filename);
            const isSelected = selected.includes(asset.filename);
            return (
              <button
                type="button"
                key={asset.filename}
                className={`library-item ${isSelected ? "selected" : ""} ${isAttached ? "attached" : ""}`}
                onClick={() => toggle(asset.filename)}
                disabled={isAttached}
                aria-pressed={isSelected}
                title={asset.filename}
              >
                <img src={asset.url} alt={asset.filename} loading="lazy" />
                {(isAttached || isSelected) && (
                  <span className="library-badge">
                    {isAttached ? "Đã đính kèm" : "✓ Đã chọn"}
                  </span>
                )}
                <span className="library-caption">
                  {formatSize(asset.size)} · {formatDateTime(asset.uploadedAt)}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </Modal>
  );
}
