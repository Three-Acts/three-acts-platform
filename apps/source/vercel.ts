// Only the type. The release reads this file before anything is installed, so it can't run a package.
import type { VercelConfig } from "@vercel/config/v1";

const apiOrigin = process.env.API_ORIGIN?.replace(/\/+$/, "");

export const config: VercelConfig = {
  framework: "vite",
  // Vercel installs the whole workspace. Source needs the shared packages built first.
  buildCommand: "npm --prefix ../.. run build:packages && npm run build",
  outputDirectory: "dist",
  cleanUrls: true,
  // GitHub Actions releases main, after the database updates. See docs/releasing.md.
  git: { deploymentEnabled: { main: false } },
  // Other websites can't show Source inside a page of their own, where a click could be hijacked.
  headers: [{
    source: "/(.*)",
    headers: [
      { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" }
    ]
  }],
  rewrites: [
    ...(apiOrigin ? [{ source: "/api/(.*)", destination: `${apiOrigin}/api/$1` }] : []),
    { source: "/workspaces", destination: "/" },
    { source: "/workspaces/(.*)", destination: "/" },
    // The agency's Team and Settings tabs, and where invitation links land.
    { source: "/team", destination: "/" },
    { source: "/settings", destination: "/" },
    { source: "/connect", destination: "/" },
    { source: "/editor-password", destination: "/" },
    { source: "/invitations", destination: "/" }
  ]
};
