import type { MetadataRoute } from "next";

/** Lets a phone add Daedalus to its home screen, opening on the Inbox (rule 86). iPhones only deliver notifications to an app added this way. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Daedalus - AI Control Center",
    short_name: "Daedalus",
    description: "What your fleet is doing, and what waits on you.",
    start_url: "/inbox",
    scope: "/",
    display: "standalone",
    background_color: "#0b0d12",
    theme_color: "#0b0d12",
    icons: [
      { src: "/apple-icon.png", sizes: "180x180", type: "image/png", purpose: "any" },
      { src: "/icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" },
    ],
  };
}
