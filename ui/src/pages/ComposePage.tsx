import { useEffect, useState } from "react";
import type { ChangeEvent } from "react";
import { api } from "../api";
import type { DraftPayload } from "../api";
import { ImageLibraryModal } from "../components/ImageLibraryModal";
import { ReuseContentModal } from "../components/ReuseContentModal";
import type { CampaignDetailDto } from "../../../shared/types";

interface ComposePageProps {
  draftId: number | null;
  onDraftSaved: (id: number, goToRun: boolean) => void;
  onResetDraft: () => void;
}

interface VariantForm {
  text: string;
  link: string;
}

export default function ComposePage({ draftId, onDraftSaved, onResetDraft }: ComposePageProps) {
  const [body, setBody] = useState("");
  const [link, setLink] = useState("");
  const [images, setImages] = useState<string[]>([]);
  const [variants, setVariants] = useState<VariantForm[]>([{ text: "", link: "" }]);
  const [variantsTouched, setVariantsTouched] = useState(false);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [reuseOpen, setReuseOpen] = useState(false);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  function resetBlank() {
    setBody("");
    setLink("");
    setImages([]);
    setVariants([{ text: "", link: "" }]);
    setVariantsTouched(false);
  }

  useEffect(() => {
    let cancelled = false;
    setError(null);
    setNotice(null);

    if (draftId === null) {
      resetBlank();
      return;
    }

    setLoading(true);
    void (async () => {
      try {
        const detail = await api.getCampaign(draftId);
        if (cancelled) return;
        if (detail.status !== "draft") {
          resetBlank();
          setNotice(`Campaign #${draftId} đã bắt đầu nên không sửa được nữa. Đang tạo nội dung mới.`);
          onResetDraft();
          return;
        }
        applyCampaignContent(detail);
      } catch (loadError) {
        if (cancelled) return;
        resetBlank();
        setError(
          loadError instanceof Error
            ? loadError.message
            : `Không tải được nháp #${draftId}`,
        );
        onResetDraft();
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [draftId]);

  function applyCampaignContent(detail: CampaignDetailDto) {
    setBody(detail.canonicalBody);
    setLink(detail.link);
    setImages(detail.images);
    const loadedVariants = detail.variants.map((variant) => ({
      text: variant.text,
      link: variant.link,
    }));
    if (loadedVariants.length === 0) {
      loadedVariants.push({ text: detail.canonicalBody, link: detail.link });
    }
    const single = loadedVariants.length === 1 ? loadedVariants[0] : null;
    const synced =
      single !== null && single.text === detail.canonicalBody && single.link === detail.link;
    setVariants(loadedVariants);
    setVariantsTouched(!synced);
  }

  function handleBodyChange(value: string) {
    setBody(value);
    if (!variantsTouched) setVariants([{ text: value, link }]);
  }

  function handleLinkChange(value: string) {
    setLink(value);
    if (!variantsTouched) setVariants([{ text: body, link: value }]);
  }

  async function handleFilesSelected(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    if (files.length === 0) return;
    setUploading(true);
    setError(null);
    try {
      const uploaded = await api.uploadImages(files);
      setImages((prev) => [...prev, ...uploaded.map((item) => item.filename)]);
    } catch (uploadError) {
      setError(uploadError instanceof Error ? uploadError.message : "Không tải ảnh lên được");
    } finally {
      setUploading(false);
    }
  }

  function handleReuseSelect(detail: CampaignDetailDto) {
    const hasCurrentContent =
      body.trim() !== "" ||
      link.trim() !== "" ||
      images.length > 0 ||
      variants.some((variant) => variant.text.trim() !== "" || variant.link.trim() !== "");
    if (
      hasCurrentContent &&
      !window.confirm(
        `Thay thế nội dung đang soạn bằng nội dung của campaign #${detail.id}? Thay đổi chưa lưu sẽ mất.`,
      )
    ) {
      return;
    }
    applyCampaignContent(detail);
    setReuseOpen(false);
    setError(null);
    setNotice(
      `Đã dùng lại nội dung của campaign #${detail.id}. ${draftId === null ? "Bấm Lưu nháp để tạo nháp mới." : "Bấm Lưu nháp để cập nhật nháp hiện tại."
      }`,
    );
  }

  function handleLibraryAdd(filenames: string[]) {
    setImages((prev) => [...prev, ...filenames.filter((name) => !prev.includes(name))]);
    setLibraryOpen(false);
    setError(null);
  }

  function addVariant() {
    setVariantsTouched(true);
    setVariants((prev) => [...prev, { text: body, link }]);
  }

  function updateVariant(index: number, patch: Partial<VariantForm>) {
    setVariantsTouched(true);
    setVariants((prev) =>
      prev.map((variant, idx) => (idx === index ? { ...variant, ...patch } : variant)),
    );
  }

  function removeVariant(index: number) {
    if (variants.length <= 1) return;
    setVariantsTouched(true);
    setVariants((prev) => prev.filter((_, idx) => idx !== index));
  }

  async function handleSave(goToRun: boolean) {
    setError(null);
    setNotice(null);
    const payload: DraftPayload = { body, link, images, variants };
    const hasVariantContent = variants.some(
      (variant) => variant.text.trim().length > 0 || variant.link.trim().length > 0,
    );
    if (!body.trim() && !hasVariantContent && images.length === 0) {
      setError("Cần nhập nội dung hoặc chọn ít nhất 1 ảnh");
      return;
    }
    setSaving(true);
    try {
      const detail = draftId
        ? await api.updateCampaign(draftId, payload)
        : await api.createCampaign(payload);
      setNotice(`Đã lưu nháp #${detail.id}.`);
      onDraftSaved(detail.id, goToRun);
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Không lưu được nội dung");
    } finally {
      setSaving(false);
    }
  }

  const busy = saving || uploading || loading;

  return (
    <div className="stack">
      <div className="page-heading">
        <div>
          <h1>Soạn nội dung</h1>
          <p className="muted">
            {draftId ? `Đang sửa nháp #${draftId}.` : "Tạo nội dung mới."} Nội dung gốc và ảnh dùng chung
            cho mọi Group; có thể tạo nhiều Variant hoặc để 1 Variant giống hệt.
          </p>
        </div>
        <div className="row gap wrap">
          <button
            type="button"
            className="button"
            onClick={() => setReuseOpen(true)}
            disabled={busy}
          >
            Dùng lại nội dung cũ
          </button>
          {draftId !== null && (
            <button
              type="button"
              className="button"
              onClick={() => {
                setNotice(null);
                setError(null);
                onResetDraft();
              }}
              disabled={busy}
            >
              Tạo nội dung mới
            </button>
          )}
        </div>
      </div>

      {error && <div className="alert error">{error}</div>}
      {notice && <div className="alert success">{notice}</div>}

      {loading ? (
        <div className="card muted">Đang tải nháp...</div>
      ) : (
        <>
          <section className="card stack">
            <h2>Nội dung gốc</h2>
            <label className="field">
              <span>Nội dung bài viết</span>
              <textarea
                className="input textarea-large"
                rows={8}
                value={body}
                onChange={(event) => handleBodyChange(event.target.value)}
                placeholder="Nhập nội dung bài đăng..."
                disabled={busy}
              />
            </label>
            <label className="field">
              <span>Link (tùy chọn)</span>
              <input
                className="input"
                value={link}
                onChange={(event) => handleLinkChange(event.target.value)}
                placeholder="https://..."
                disabled={busy}
              />
              <span className="hint">Link được nối vào cuối nội dung bài đăng (không đăng first comment).</span>
            </label>

            <div className="field">
              <span>Ảnh đính kèm (tùy chọn)</span>
              <div className="row gap wrap">
                <label className="button file-button">
                  {uploading ? "Đang tải ảnh..." : "Chọn ảnh"}
                  <input
                    type="file"
                    accept="image/*"
                    multiple
                    onChange={(event) => void handleFilesSelected(event)}
                    disabled={busy}
                  />
                </label>
                <button
                  type="button"
                  className="button"
                  onClick={() => setLibraryOpen(true)}
                  disabled={busy}
                >
                  Chọn ảnh đã tải lên
                </button>
                <span className="muted small">Tối đa 25MB mỗi ảnh. Ảnh dùng chung cho mọi Variant/Group.</span>
              </div>
              {images.length > 0 && (
                <div className="image-grid">
                  {images.map((filename) => (
                    <div className="image-thumb" key={filename}>
                      <img src={`/api/images/${encodeURIComponent(filename)}`} alt={filename} />
                      <button
                        type="button"
                        className="thumb-remove"
                        aria-label="Xóa ảnh"
                        onClick={() => setImages((prev) => prev.filter((item) => item !== filename))}
                        disabled={busy}
                      >
                        ×
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>

          <section className="card stack">
            <div className="section-heading">
              <div>
                <h2>Variant ({variants.length})</h2>
                <p className="muted small">
                  1 Variant = mọi Group nhận y hệt nội dung. Thêm 2–3 Variant khác nhau để giảm rủi ro
                  trùng nội dung; tool sẽ xáo trộn để 2 Group liền kề không trùng Variant.
                </p>
              </div>
              <button type="button" className="button" onClick={addVariant} disabled={busy}>
                + Thêm Variant
              </button>
            </div>

            {variants.map((variant, index) => (
              <div className="variant-card" key={index}>
                <div className="variant-head">
                  <strong>Phiên bản {index + 1}</strong>
                  {index === 0 && !variantsTouched && (
                    <span className="badge badge-neutral">Đang đồng bộ nội dung gốc</span>
                  )}
                  {variants.length > 1 && (
                    <button
                      type="button"
                      className="button danger-outline small-button"
                      onClick={() => removeVariant(index)}
                      disabled={busy}
                    >
                      Xóa
                    </button>
                  )}
                </div>
                <textarea
                  className="input"
                  rows={4}
                  value={variant.text}
                  onChange={(event) => updateVariant(index, { text: event.target.value })}
                  placeholder="Nội dung của Variant này..."
                  disabled={busy}
                />
                <input
                  className="input"
                  value={variant.link}
                  onChange={(event) => updateVariant(index, { link: event.target.value })}
                  placeholder="Link riêng cho Variant này (tùy chọn, để trống nếu không gắn link)"
                  disabled={busy}
                />
              </div>
            ))}
          </section>

          <div className="row gap wrap sticky-actions">
            <button
              type="button"
              className="button"
              onClick={() => void handleSave(false)}
              disabled={busy}
            >
              {saving ? "Đang lưu..." : "Lưu nháp"}
            </button>
            <button
              type="button"
              className="button primary"
              onClick={() => void handleSave(true)}
              disabled={busy}
            >
              {saving ? "Đang lưu..." : "Lưu nháp & sang Chạy →"}
            </button>
          </div>
        </>
      )}

      {reuseOpen && (
        <ReuseContentModal
          currentDraftId={draftId}
          onClose={() => setReuseOpen(false)}
          onSelect={handleReuseSelect}
        />
      )}
      {libraryOpen && (
        <ImageLibraryModal
          attached={images}
          onClose={() => setLibraryOpen(false)}
          onAdd={handleLibraryAdd}
        />
      )}
    </div>
  );
}
