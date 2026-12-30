import type { GroupPostDto } from "../../../shared/types";
import { formatDateTime, POST_STATUS_LABEL } from "../format";

export function WarningsBox({ warnings }: { warnings: string[] }) {
  if (warnings.length === 0) return null;
  return (
    <div className="alert warning">
      <strong>Cảnh báo ngưỡng mềm (không chặn):</strong>
      <ul className="compact-list">
        {warnings.map((warning, index) => (
          <li key={index}>{warning}</li>
        ))}
      </ul>
    </div>
  );
}

export function PostsTable({ posts }: { posts: GroupPostDto[] }) {
  if (posts.length === 0) {
    return <div className="muted">Chưa có Group Post nào.</div>;
  }
  return (
    <div className="table-wrap">
      <table className="table">
        <thead>
          <tr>
            <th>#</th>
            <th>Group</th>
            <th>Variant</th>
            <th>Trạng thái</th>
            <th>Chi tiết / lỗi</th>
            <th>Thời gian</th>
          </tr>
        </thead>
        <tbody>
          {posts.map((post) => (
            <tr key={post.id}>
              <td>{post.position + 1}</td>
              <td>
                <a href={post.groupUrl} target="_blank" rel="noreferrer" className="link">
                  {post.groupName}
                </a>
              </td>
              <td>#{post.variantIndex}</td>
              <td>
                <span className={`badge post-${post.status}`}>
                  {POST_STATUS_LABEL[post.status]}
                </span>
              </td>
              <td>
                {post.error && <div className="error-text">{post.error}</div>}
                {post.screenshotUrl && (
                  <a
                    href={post.screenshotUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="link small"
                  >
                    Xem ảnh lỗi
                  </a>
                )}
                {!post.error && !post.screenshotUrl && <span className="muted">—</span>}
              </td>
              <td className="nowrap small">
                {post.startedAt ? formatDateTime(post.startedAt) : "—"}
                {post.finishedAt ? (
                  <div className="muted">xong: {formatDateTime(post.finishedAt)}</div>
                ) : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
