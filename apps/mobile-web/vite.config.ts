import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  root: fileURLToPath(new URL(".", import.meta.url)),
  base: "/mobile-web/",
  plugins: [react()],
  // Apply browser options to the shared contract without loading Electron's project references.
  esbuild: {
    tsconfigRaw: JSON.stringify({ compilerOptions: { jsx: "react-jsx" } }),
  },
  test: { environment: "jsdom", include: ["src/**/*.test.{ts,tsx}"] },
});
