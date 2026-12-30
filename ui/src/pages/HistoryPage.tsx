import { useEffect, useState } from "react";
import { api } from "../api";
import { PostsTable, WarningsBox } from "../components/PostsTable";
import {
  CAMPAIGN_STATUS_LABEL,
  formatDateTime,
  POST_STATUS_LABEL,
} from "../format";
import type {
  CampaignDetailDto,
  CampaignSummaryDto,
  GroupPostStatus,
} from "../../../shared/types";

interface HistoryPageProps {
  onRetryStarted: (campaignId: number) => void;
  onContentReused: (draftId: number) => void;
}

const COUNT_ORDER: GroupPostStatus[] = ["live", "pending", "failed", "skipped", "queued"];

function SummaryCounts({ campaign }: { campaign: CampaignSummaryDto }) {
  const items = COUNT_ORDER.filter((status) => campaign.counts[status] > 0);
  if (items.length === 0) return <span className="muted">—</span>;
  return (
    <div className="row gap wrap small">
      {items.map((status) => (
        <span key={status} className={`badge post-${status}`}>
          {POST_STATUS_LABEL[status]}: {campaign.counts[status]}
        </span>
      ))}
    </div>
  );
}

export default function HistoryPage({ onRetryStarted, onContentReused }: HistoryPageProps) {
  const [campaigns, setCampaigns] = useState<CampaignSummaryDto[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [detail, setDetail] = useState<CampaignDetailDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [detailLoading, setDetailLoading] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [reusing, setReusing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function loadCampaigns() {
    setLoading(true);
    try {
      const all = await api.listCampaigns();
      setCampaigns(all.filter((campaign) => campaign.status !== "draft"));
      setError(null);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Không tải được lịch sử");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadCampaigns();
  }, []);

  async function openDetail(id: number) {
    setSelectedId(id);
    setDetailLoading(true);
    setError(null);
    try {
      const loaded = await api.getCampaign(id);
      setDetail(loaded);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Không tải được chi tiết campaign");
      setDetail(null);
    } finally {
      setDetailLoading(false);
    }
  }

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

  async function handleRetry() {
    if (!detail) return;
    if (
      !window.confirm(
        `Tạo campaign mới và chạy lại ${detail.counts.failed} Group bị lỗi? Bạn sẽ được chuyển sang tab Chạy.`,
      )
    ) {
      return;
    }
    setRetrying(true);
    setError(null);
    try {
      const started = await api.retryFailed(detail.id);
      onRetryStarted(started.id);
    } catch (retryError) {
      setError(retryError instanceof Error ? retryError.message : "Không thử lại được");
    } finally {
      setRetrying(false);
    }
  }

  async function handleReuse() {
    if (!detail) return;
    setReusing(true);
    setError(null);
    try {
      const draft = await api.reuseCampaign(detail.id);
      onContentReused(draft.id);
    } catch (reuseError) {
      setError(
        reuseError instanceof Error ? reuseError.message : "Không tạo được nháp từ nội dung cũ",
      );
    } finally {
      setReusing(false);
    }
  }

  const failedCount = detail?.counts.failed ?? 0;
  const canRetry =
    Boolean(detail) &&
    failedCount > 0 &&
    detail !== null &&
    detail.status !== "running" &&
    detail.status !== "paused";

  return (
    <div className="stack">
      <div className="page-heading">
        <div>
          <h1>Lịch sử</h1>
          <p className="muted">Các campaign đã chạy và Group Post của từng campaign.</p>
        </div>
        <button type="button" className="button" onClick={() => void loadCampaigns()} disabled={loading}>
          Làm mới
        </button>
      </div>

      {error && <div className="alert error">{error}</div>}

      <section className="card">
        <h2>Campaign</h2>
        {loading && campaigns.length === 0 ? (
          <div className="muted">Đang tải...</div>
        ) : campaigns.length === 0 ? (
          <div className="muted">Chưa có campaign nào được chạy.</div>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Tạo lúc</th>
                  <th>Trạng thái</th>
                  <th>Kết quả</th>
                  <th>Dừng vì</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {campaigns.map((campaign) => (
                  <tr
                    key={campaign.id}
                    className={selectedId === campaign.id ? "row-selected" : ""}
                  >
                    <td>#{campaign.id}</td>
                    <td className="nowrap small">{formatDateTime(campaign.createdAt)}</td>
                    <td>
                      <span className={`badge campaign-${campaign.status}`}>
                        {CAMPAIGN_STATUS_LABEL[campaign.status]}
                      </span>
                    </td>
                    <td>
                      <SummaryCounts campaign={campaign} />
                    </td>
                    <td className="small">
                      {campaign.stopReason ? campaign.stopReason.slice(0, 120) : "—"}
                    </td>
                    <td>
                      <button
                        type="button"
                        className="button small-button"
                        onClick={() => void openDetail(campaign.id)}
                        disabled={detailLoading && selectedId === campaign.id}
                      >
                        {selectedId === campaign.id ? "Đang xem" : "Chi tiết"}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {selectedId !== null && (
        <section className="card stack">
          {detailLoading && !detail ? (
            <div className="muted">Đang tải chi tiết...</div>
          ) : detail ? (
            <>
              <div className="section-heading">
                <div>
                  <h2>
                    Campaign #{detail.id}{" "}
                    <span className={`badge campaign-${detail.status}`}>
                      {CAMPAIGN_STATUS_LABEL[detail.status]}
                    </span>
                  </h2>
                  <p className="muted small">
                    Tạo: {formatDateTime(detail.createdAt)} · Bắt đầu: {formatDateTime(detail.startedAt)} ·
                    Kết thúc: {formatDateTime(detail.finishedAt)}
                  </p>
                </div>
                <div className="row gap wrap">
                  <button
                    type="button"
                    className="button primary"
                    onClick={() => void handleReuse()}
                    disabled={reusing || retrying}
                  >
                    {reusing ? "Đang tạo nháp..." : "Dùng lại nội dung"}
                  </button>
                  {canRetry && (
                    <button
                      type="button"
                      className="button"
                      onClick={() => void handleRetry()}
                      disabled={retrying || reusing}
                    >
                      {retrying ? "Đang tạo..." : `Thử lại ${failedCount} Group lỗi`}
                    </button>
                  )}
                </div>
              </div>

              <p className="muted small">
                “Dùng lại nội dung” tạo nháp mới với cùng nội dung, Variant, link, ảnh và mở ở tab Soạn
                nội dung để sửa hoặc đăng lại. “Thử lại” tạo campaign mới và chạy ngay các Group lỗi
                (chuyển sang tab Chạy để theo dõi).
              </p>
              {detail.stopReason && <div className="alert error">Lý do dừng: {detail.stopReason}</div>}
              <WarningsBox warnings={detail.warnings} />

              <div className="detail-block">
                <h3>Nội dung gốc</h3>
                <div className="content-preview">{detail.canonicalBody || "(không có nội dung chữ)"}</div>
                {detail.link && (
                  <p className="small">
                    Link:{" "}
                    <a href={detail.link} target="_blank" rel="noreferrer" className="link">
                      {detail.link}
                    </a>
                  </p>
                )}
                {detail.images.length > 0 && (
                  <div className="image-grid">
                    {detail.images.map((filename) => (
                      <div className="image-thumb" key={filename}>
                        <img
                          src={`/api/images/${encodeURIComponent(filename)}`}
                          alt={filename}
                        />
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <details className="details-block" open>
                <summary>Variant ({detail.variants.length})</summary>
                <div className="stack" style={{ marginTop: 10 }}>
                  {detail.variants.map((variant, index) => (
                    <div className="variant-card" key={variant.id}>
                      <div className="variant-head">
                        <strong>Phiên bản {index + 1}</strong>
                      </div>
                      <div className="content-preview small">{variant.text || "(không có nội dung chữ)"}</div>
                      {variant.link && (
                        <div className="small muted">Link: {variant.link}</div>
                      )}
                    </div>
                  ))}
                </div>
              </details>

              <div className="detail-block">
                <div className="section-heading">
                  <h3>Group Post ({detail.posts.length})</h3>
                </div>
                <PostsTable posts={detail.posts} />
              </div>
            </>
          ) : (
            <div className="muted">Không có dữ liệu chi tiết.</div>
          )}
        </section>
      )}
    </div>
  );
}
