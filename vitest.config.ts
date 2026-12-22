import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    projects: [
      { test: { name: "web", include: ["web/**/*.test.ts", "web/**/*.test.tsx"] } },
      {
        test: {
          name: "server",
          include: ["src/**/*.test.ts"],
          globalSetup: "src/testing/postgres.ts",
        },
      },
    ],
  },
});
