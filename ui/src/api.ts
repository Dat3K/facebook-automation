import type {
  BulkAddGroupsResponse,
  CampaignDetailDto,
  CampaignStatus,
  CampaignSummaryDto,
  ClusterDto,
  GroupDto,
  GroupImportPreviewDto,
  GroupImportResultDto,
  ImageAssetDto,
  PreviewResponseDto,
  SessionStatusDto,
  UpdateStateDto,
  UploadedFileDto,
} from "../../shared/types";

export interface DraftPayload {
  body: string;
  link: string;
  images: string[];
  variants: { text: string; link: string }[];
}

function errorMessageFrom(body: unknown, status: number): string {
  if (typeof body === "object" && body !== null && "error" in body) {
    const value = body.error;
    if (typeof value === "string") return value;
  }
  return `Lỗi HTTP ${status}`;
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  const text = await response.text();
  let parsed: unknown = null;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = null;
    }
  }
  if (!response.ok) {
    throw new Error(errorMessageFrom(parsed, response.status));
  }
  return parsed as T;
}

function jsonRequest(method: string, payload: unknown): RequestInit {
  return {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  };
}

export const api = {
  listGroups(): Promise<GroupDto[]> {
    return request<GroupDto[]>("/api/groups");
  },

  addGroupsText(text: string): Promise<BulkAddGroupsResponse> {
    return request<BulkAddGroupsResponse>("/api/groups", jsonRequest("POST", { text }));
  },

  updateGroup(
    id: number,
    patch: { name?: string; notes?: string; enabled?: boolean },
  ): Promise<GroupDto> {
    return request<GroupDto>(`/api/groups/${id}`, jsonRequest("PATCH", patch));
  },

  deleteGroup(id: number): Promise<{ ok: boolean }> {
    return request<{ ok: boolean }>(`/api/groups/${id}`, { method: "DELETE" });
  },

  async exportGroupsCsv(): Promise<{ filename: string; blob: Blob }> {
    const response = await fetch("/api/groups/export");
    if (!response.ok) {
      const text = await response.text();
      let parsed: unknown = null;
      if (text) {
        try {
          parsed = JSON.parse(text);
        } catch {
          parsed = null;
        }
      }
      throw new Error(errorMessageFrom(parsed, response.status));
    }
    const disposition = response.headers.get("Content-Disposition") ?? "";
    const match = disposition.match(/filename="([^"]+)"/);
    return {
      filename: match?.[1] ?? "groups.csv",
      blob: await response.blob(),
    };
  },

  previewGroupImport(csv: string): Promise<GroupImportPreviewDto> {
    return request<GroupImportPreviewDto>(
      "/api/groups/import/preview",
      jsonRequest("POST", { csv }),
    );
  },

  importGroupsCsv(csv: string): Promise<GroupImportResultDto> {
    return request<GroupImportResultDto>("/api/groups/import", jsonRequest("POST", { csv }));
  },

  listClusters(): Promise<ClusterDto[]> {
    return request<ClusterDto[]>("/api/clusters");
  },

  createCluster(payload: { name: string; groupIds?: number[] }): Promise<ClusterDto> {
    return request<ClusterDto>("/api/clusters", jsonRequest("POST", payload));
  },

  updateCluster(
    id: number,
    patch: { name?: string; groupIds?: number[] },
  ): Promise<ClusterDto> {
    return request<ClusterDto>(`/api/clusters/${id}`, jsonRequest("PATCH", patch));
  },

  deleteCluster(id: number): Promise<{ ok: boolean }> {
    return request<{ ok: boolean }>(`/api/clusters/${id}`, { method: "DELETE" });
  },

  async uploadImages(files: File[]): Promise<UploadedFileDto[]> {
    const form = new FormData();
    for (const file of files) form.append("files", file);
    const response = await request<{ files: UploadedFileDto[] }>("/api/uploads", {
      method: "POST",
      body: form,
    });
    return response.files;
  },

  listImages(): Promise<ImageAssetDto[]> {
    return request<ImageAssetDto[]>("/api/images");
  },

  createCampaign(payload: DraftPayload): Promise<CampaignDetailDto> {
    return request<CampaignDetailDto>("/api/campaigns", jsonRequest("POST", payload));
  },

  updateCampaign(id: number, payload: DraftPayload): Promise<CampaignDetailDto> {
    return request<CampaignDetailDto>(`/api/campaigns/${id}`, jsonRequest("PUT", payload));
  },

  listCampaigns(status?: CampaignStatus): Promise<CampaignSummaryDto[]> {
    const query = status ? `?status=${encodeURIComponent(status)}` : "";
    return request<CampaignSummaryDto[]>(`/api/campaigns${query}`);
  },

  getCampaign(id: number): Promise<CampaignDetailDto> {
    return request<CampaignDetailDto>(`/api/campaigns/${id}`);
  },

  previewCampaign(id: number, groupIds: number[]): Promise<PreviewResponseDto> {
    return request<PreviewResponseDto>(
      `/api/campaigns/${id}/preview`,
      jsonRequest("POST", { groupIds }),
    );
  },

  startCampaign(id: number, groupIds: number[]): Promise<CampaignDetailDto> {
    return request<CampaignDetailDto>(
      `/api/campaigns/${id}/start`,
      jsonRequest("POST", { groupIds }),
    );
  },

  pauseCampaign(id: number): Promise<CampaignDetailDto> {
    return request<CampaignDetailDto>(`/api/campaigns/${id}/pause`, { method: "POST" });
  },

  resumeCampaign(id: number): Promise<CampaignDetailDto> {
    return request<CampaignDetailDto>(`/api/campaigns/${id}/resume`, { method: "POST" });
  },

  cancelCampaign(id: number): Promise<CampaignDetailDto> {
    return request<CampaignDetailDto>(`/api/campaigns/${id}/cancel`, { method: "POST" });
  },

  retryFailed(id: number): Promise<CampaignDetailDto> {
    return request<CampaignDetailDto>(`/api/campaigns/${id}/retry-failed`, {
      method: "POST",
    });
  },

  reuseCampaign(id: number): Promise<CampaignDetailDto> {
    return request<CampaignDetailDto>(`/api/campaigns/${id}/reuse`, { method: "POST" });
  },

  sessionStatus(): Promise<SessionStatusDto> {
    return request<SessionStatusDto>("/api/session/status");
  },

  openLogin(): Promise<SessionStatusDto> {
    return request<SessionStatusDto>("/api/session/open", { method: "POST" });
  },

  updateState(): Promise<UpdateStateDto> {
    return request<UpdateStateDto>("/api/update");
  },

  checkUpdate(): Promise<UpdateStateDto> {
    return request<UpdateStateDto>("/api/update/check", { method: "POST" });
  },

  downloadUpdate(): Promise<UpdateStateDto> {
    return request<UpdateStateDto>("/api/update/download", { method: "POST" });
  },

  installUpdate(): Promise<UpdateStateDto> {
    return request<UpdateStateDto>("/api/update/install", jsonRequest("POST", { confirmed: true }));
  },

  shutdown(): Promise<{ ok: boolean }> {
    return request<{ ok: boolean }>("/api/shutdown", { method: "POST" });
  },
};
