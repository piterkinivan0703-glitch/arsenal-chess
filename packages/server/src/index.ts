import { parseEnv } from "./config";
import { startServer } from "./wsServer";

/**
 * Точка входа сервера «Арсенал» (этап 4).
 *
 * Запуск (из корня репозитория):
 *   npm run build
 *   npm run start -w @arsenal/server
 * либо напрямую: node --import packages/server/runtime/register.mjs packages/server/dist/index.js
 *
 * Переменные окружения: PORT, HOST, DATABASE_URL, JWT_SECRET, ALLOWED_ORIGINS.
 */

const config = parseEnv(process.env);
const log = (line: string): void => {
  process.stdout.write(`${line}\n`);
};

const server = await startServer({ config, logger: log });

let stopping = false;
const stop = async (signal: string): Promise<void> => {
  if (stopping) return;
  stopping = true;
  log(`[arsenal-server] получен ${signal}, завершаемся…`);
  await server.close();
  process.exit(0);
};

process.on("SIGINT", () => void stop("SIGINT"));
process.on("SIGTERM", () => void stop("SIGTERM"));
process.on("unhandledRejection", (reason) => {
  log(`[arsenal-server] unhandledRejection: ${String(reason)}`);
});