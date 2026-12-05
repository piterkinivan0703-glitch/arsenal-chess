import { applyD1Migrations, env } from "cloudflare:test";

// Применяем SQL-миграции D1 перед тестами в Miniflare (устойчиво к параллельным воркерам).
const migrations = (env as unknown as { TEST_MIGRATIONS?: unknown[] }).TEST_MIGRATIONS;
if (Array.isArray(migrations) && migrations.length > 0) {
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      await applyD1Migrations(env.DB, migrations as Parameters<typeof applyD1Migrations>[1]);
      break;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes("UNIQUE constraint") || msg.includes("already exists")) {
        await new Promise((r) => setTimeout(r, 30 * (attempt + 1)));
        continue;
      }
      throw err;
    }
  }
}
