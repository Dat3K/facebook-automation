import { useEffect, useState } from "react";
import { api } from "../api";
import { Modal } from "./Modal";
import { CAMPAIGN_STATUS_LABEL, formatDateTime } from "../format";
import type { CampaignDetailDto, CampaignSummaryDto } from "../../../shared/types";

interface ReuseContentModalProps {
  currentDraftId: number | null;
  onClose: () => void;
  onSelect: (detail: CampaignDetailDto) => void;
}

function previewBody(campaign: CampaignSummaryDto): string {
  const compact = campaign.canonicalBody.replace(/\s+/g, " ").trim();
  return compact || "(không có nội dung chữ)";
}

export function ReuseContentModal({ currentDraftId, onClose, onSelect }: ReuseContentModalProps) {
  const [campaigns, setCampaigns] = useState<CampaignSummaryDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [loadingId, setLoadingId] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    void api
      .listCampaigns()
      .then((all) => {
        if (cancelled) return;
        setCampaigns(all.filter((campaign) => campaign.id !== currentDraftId));
        setError(null);
      })
      .catch((loadError: unknown) => {
        if (cancelled) return;
        setError(
          loadError instanceof Error ? loadError.message : "Không tải được nội dung cũ",
        );
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [currentDraftId]);

  async function handlePick(campaign: CampaignSummaryDto) {
    setLoadingId(campaign.id);
    setError(null);
    try {
      const detail = await api.getCampaign(campaign.id);
      onSelect(detail);
    } catch (loadError) {
      setError(
        loadError instanceof Error ? loadError.message : "Không tải được nội dung campaign",
      );
    } finally {
      setLoadingId(null);
    }
  }

  const needle = query.trim().toLowerCase();
  const visible = needle
    ? campaigns.filter((campaign) => {
      const haystack = `#${campaign.id} ${campaign.canonicalBody} ${campaign.link}`.toLowerCase();
      return haystack.includes(needle);
    })
    : campaigns;

  return (
    <Modal title="Dùng lại nội dung cũ" onClose={onClose} wide>
      <p className="muted small" style={{ margin: 0 }}>
        Chọn một campaign cũ để đưa nội dung, link, Variant và ảnh vào form soạn thảo. Bạn có thể sửa
        lại trước khi lưu nháp.
      </p>
      <input
        className="input"
        placeholder="Tìm theo nội dung, link hoặc số #campaign..."
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        disabled={loading}
      />
      {error && <div className="alert error">{error}</div>}
      {loading ? (
        <div className="muted">Đang tải nội dung cũ...</div>
      ) : visible.length === 0 ? (
        <div className="muted">
          {campaigns.length === 0
            ? "Chưa có nội dung cũ nào được lưu."
            : "Không có campaign nào khớp tìm kiếm."}
        </div>
      ) : (
        <div className="reuse-list">
          {visible.map((campaign) => (
            <div className="reuse-item" key={campaign.id}>
              <div className="reuse-item-main">
                <div className="row gap wrap">
                  <strong>Campaign #{campaign.id}</strong>
                  <span className={`badge campaign-${campaign.status}`}>
                    {CAMPAIGN_STATUS_LABEL[campaign.status]}
                  </span>
                  <span className="muted small">{formatDateTime(campaign.createdAt)}</span>
                </div>
                <div className="content-preview small reuse-preview">{previewBody(campaign)}</div>
                <div className="muted small">
                  {campaign.images.length > 0 ? `${campaign.images.length} ảnh` : "Không có ảnh"}
                  {campaign.link ? ` · Link: ${campaign.link}` : ""}
                </div>
              </div>
              <button
                type="button"
                className="button small-button"
                onClick={() => void handlePick(campaign)}
                disabled={loadingId !== null}
              >
                {loadingId === campaign.id ? "Đang tải..." : "Dùng lại"}
              </button>
            </div>
          ))}
        </div>
      )}
    </Modal>
  );
}
