import path from "node:path";
import { defineWorkersConfig, readD1Migrations } from "@cloudflare/vitest-pool-workers/config";

export default defineWorkersConfig(async () => {
  const migrationsPath = path.join(__dirname, "migrations");
  const migrations = await readD1Migrations(migrationsPath);

  return {
    test: {
      include: ["src/**/*.test.ts"],
      setupFiles: ["./src/testSetup.ts"],
      poolOptions: {
        workers: {
          singleWorker: false,
          isolatedStorage: false,
          wrangler: { configPath: "./wrangler.toml" },
          miniflare: {
            bindings: {
              TEST_MIGRATIONS: migrations,
              ADMIN_KEY: "test-admin-key-123",
              JWT_SECRET: "test-jwt-secret-for-worker",
              ARMY_PHASE_MS: "5000",
              RECONNECT_GRACE_MS: "1500",
              MATCH_TIMEOUT_MS: "350",
              RATED_MATCH_TIMEOUT_MS: "45000",
              CLOCK_SYNC_MS: "150",
              ROOM_TTL_MS: "60000",
              SEASON_AUTO_ROLLOVER: "1",
            },
          },
        },
      },
    },
  };
});
