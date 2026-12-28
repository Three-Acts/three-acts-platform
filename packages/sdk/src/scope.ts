export type WebsiteIdentity = { workspace: string; site?: string };

function isIdentity(value: unknown): value is string {
  return typeof value === "string" && value.length <= 48 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value);
}

export function websiteHeaders(identity: WebsiteIdentity): Headers {
  if (!isIdentity(identity.workspace) || (identity.site !== undefined && !isIdentity(identity.site))) {
    throw new Error("Set a valid Three Acts workspace and site identifier.");
  }
  const headers = new Headers({ "X-Workspace": identity.workspace });
  if (identity.site) headers.set("X-Site", identity.site);
  return headers;
}

export function absoluteApiUrl(input: string): URL {
  const url = new URL(input);
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if ((url.protocol !== "https:" && !(loopback && url.protocol === "http:")) ||
      url.username || url.password || url.search || url.hash) {
    throw new Error("Use a trusted HTTPS API URL, or HTTP on localhost for development.");
  }
  return url;
}

export function websiteApiBase(input = "/api"): string {
  const base = input || "/api";
  if (base.startsWith("/") && !base.startsWith("//") && !/[\\?#]/.test(base)) {
    const path = new URL(base, "https://example.invalid").pathname;
    if (!path.startsWith("//")) return path.replace(/\/+$/, "");
  }
  return absoluteApiUrl(base).href.replace(/\/+$/, "");
}
