const baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:4001";

export function getApiBaseUrl(): string {
  return baseUrl;
}

export function getWebSocketUrl(path: string): string {
  const normalized = new URL(path, baseUrl);
  normalized.protocol = normalized.protocol === "https:" ? "wss:" : "ws:";

  return normalized.toString();
}

