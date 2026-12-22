import { defineConfig } from "vite";
export default defineConfig({
  base: "/demo/",
  plugins: [
    {
      name: "demo-entry",
      transformIndexHtml: {
        order: "pre",
        handler(html) {
          return html
            .replace("/web/main.tsx", "/web/demo.tsx")
            .replace("Glimpse · Private analytics", "Glimpse · Public demo")
            .replace(
              "See how people use your websites and apps: visits, sources and pages for everyone, details only from visitors who opt in. Self-hosted on Cloudflare Workers and D1.",
              "Try Glimpse with made-up numbers: privacy-friendly analytics for websites and apps. No live data.",
            );
        },
      },
    },
  ],
  build: { outDir: "dist-demo" },
});
