import type { MetadataRoute } from "next";

// Lets Chrome/Edge install the site as a desktop (or phone) app window.
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Auto Agents Authority",
    short_name: "Agents Authority",
    description: "Paper-trading agent with a guard written in code.",
    start_url: "/",
    display: "standalone",
    background_color: "#0b1f4b",
    theme_color: "#0b1f4b",
    icons: [
      { src: "/icon.svg", sizes: "any", type: "image/svg+xml" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
  };
}
