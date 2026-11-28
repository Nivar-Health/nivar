"use client";

import { API_BASE, tokenStore } from "@/lib/api";
import { getSupabase } from "@/lib/supabase";

async function getBearerToken(): Promise<string | null> {
  if (typeof window === "undefined") return null;
  try {
    const { data } = await getSupabase().auth.getSession();
    return data.session?.access_token ?? tokenStore.get();
  } catch {
    return tokenStore.get();
  }
}

export interface FetchedFile {
  blob: Blob;
  url: string;
  mimeType: string;
  filename: string;
}

/**
 * Fetches an authenticated file from `GET /api/files/[id]` attaching the Bearer JWT
 * (plain `<a href>` lacks the Authorization header and would 401).
 */
export async function fetchAuthenticatedFile(fileId: string, fallbackName = "document"): Promise<FetchedFile> {
  const token = await getBearerToken();
  const res = await fetch(`${API_BASE}/files/${encodeURIComponent(fileId)}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : undefined,
  });
  if (!res.ok) {
    let msg = `Couldn't open file (${res.status})`;
    try {
      const json = (await res.json()) as { error?: string };
      if (json?.error) msg = json.error;
    } catch {
      // keep default
    }
    throw new Error(msg);
  }
  const blob = await res.blob();
  const mimeType = res.headers.get("content-type") || blob.type || "application/octet-stream";
  const disp = res.headers.get("content-disposition") || "";
  const match = /filename="([^"]+)"/i.exec(disp);
  const filename = match?.[1] || fallbackName;
  const url = URL.createObjectURL(blob);
  return { blob, url, mimeType, filename };
}

/** Downloads or opens an authenticated `/api/files/[id]` file in a new browser tab. */
export async function openAuthenticatedFile(
  fileId: string,
  mode: "open" | "download",
  fallbackName = "nivar-document.pdf",
): Promise<void> {
  const { url, filename } = await fetchAuthenticatedFile(fileId, fallbackName);
  if (mode === "download") {
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
  } else {
    const win = window.open(url, "_blank", "noopener,noreferrer");
    if (!win) {
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
    }
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }
}
