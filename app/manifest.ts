import type { MetadataRoute } from "next";

/**
 * The home-screen app (rules 86, 137): a phone or PC adds Daedalus to its home screen or app list and it opens in its
 * own window, on the Inbox. iPhones only deliver notifications to an app added this way. Android needs the 192 and 512
 * PNGs (and a maskable one, cropped to its own shape) before it offers to install; they are made from app/icon.svg by
 * scripts/make-app-icons.mjs. Long-press the icon for the shortcuts.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "Daedalus - AI Control Center",
    short_name: "Daedalus",
    description: "What your fleet is doing, and what waits on you.",
    start_url: "/inbox",
    scope: "/",
    display: "standalone",
    display_override: ["standalone", "minimal-ui"],
    orientation: "any",
    background_color: "#0b0d12",
    theme_color: "#0b0d12",
    categories: ["productivity", "developer"],
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/maskable-192.png", sizes: "192x192", type: "image/png", purpose: "maskable" },
      { src: "/icons/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
      { src: "/apple-icon.png", sizes: "180x180", type: "image/png", purpose: "any" },
      { src: "/icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" },
    ],
    shortcuts: [
      { name: "Inbox", short_name: "Inbox", description: "What waits on you", url: "/inbox", icons: [{ src: "/icons/icon-192.png", sizes: "192x192" }] },
      { name: "Hub", short_name: "Hub", description: "Ask Daedalus", url: "/", icons: [{ src: "/icons/icon-192.png", sizes: "192x192" }] },
      { name: "Workbench", short_name: "Workbench", description: "A project's session and changes", url: "/workbench", icons: [{ src: "/icons/icon-192.png", sizes: "192x192" }] },
      { name: "Sessions", short_name: "Sessions", description: "Every session on every machine", url: "/sessions", icons: [{ src: "/icons/icon-192.png", sizes: "192x192" }] },
    ],
  };
}
