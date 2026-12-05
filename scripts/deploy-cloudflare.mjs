#!/usr/bin/env node
/**
 * «Арсенал» — настройка живого окружения на Cloudflare (Этап 7).
 *
 * Рутинные шаги деплоя из README (auth → D1 → миграция → секреты → Worker →
 * фронтенд → Pages) упакованы в один скрипт, чтобы их нельзя было перепутать
 * или пропустить:
 *
 *   node scripts/deploy-cloudflare.mjs preflight     # проверки без изменений
 *   node scripts/deploy-cloudflare.mjs d1            # создать БД (или взять существующую)
 *   node scripts/deploy-cloudflare.mjs migrate       # применить SQL-миграции к D1
 *   node scripts/deploy-cloudflare.mjs secrets       # JWT_SECRET / ADMIN_KEY / ALLOWED_ORIGINS
 *   node scripts/deploy-cloudflare.mjs deploy-worker # собрать и задеплоить Worker
 *   node scripts/deploy-cloudflare.mjs build-frontend
 *   node scripts/deploy-cloudflare.mjs pages
 *   node scripts/deploy-cloudflare.mjs smoke         # smoke-тест живого окружения
 *   node scripts/deploy-cloudflare.mjs all           # всё по порядку
 *
 * Авторизация — штатная: `npx wrangler login` (интерактивный вход через
 * браузер) или переменная окружения CLOUDFLARE_API_TOKEN. Скрипт никогда
 * не просит и не печатает секреты: значения для секретов берутся из
 * окружения/генерируются и передаются Wrangler через stdin.
 *
 * Итог складывается в deploy/config.cf.json (Wrangler JSON-конфиг с
 * реальным database_id и PUBLIC_URL) и deploy/deploy-state.json. Оба файла
 * в .gitignore: в Git попадает только этот скрипт и шаблон.
 */
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const WORKER_DIR = join(ROOT, "packages", "worker");
const APP_DIST = join(ROOT, "packages", "app", "dist");
const DEPLOY_DIR = join(ROOT, "deploy");
const CONFIG_PATH = join(DEPLOY_DIR, "config.cf.json");
const TEMPLATE_PATH = join(DEPLOY_DIR, "config.example.cf.json");
const STATE_PATH = join(DEPLOY_DIR, "deploy-state.json");

const WORKER_NAME = "arsenal-worker";
const PROJECT_NAME = "arsenal-chess";
const DB_NAME = "arsenal-db";
const PROD_BRANCH = "main";
const DEFAULT_WORKER_URL = `https://${WORKER_NAME}.<subdomain>.workers.dev`;
const DEFAULT_PUBLIC_URL = `https://${PROJECT_NAME}.pages.dev`;

const C = {
  step: "\x1b[1;36m",
  ok: "\x1b[1;32m",
  warn: "\x1b[1;33m",
  err: "\x1b[1;31m",
  dim: "\x1b[2m",
  reset: "\x1b[0m",
};

// ————————————————————————————————————————————————
// Утилиты: процесс, состояние, конфиг
// ————————————————————————————————————————————————

function log(msg) {
  process.stdout.write(`${msg}\n`);
}

function step(msg) {
  log(`\n${C.step}▲ ${msg}${C.reset}`);
}

function ok(msg) {
  log(`${C.ok}✓${C.reset} ${msg}`);
}

function warn(msg) {
  log(`${C.warn}!${C.reset} ${msg}`);
}

function fail(msg) {
  log(`\n${C.err}✗ ${msg}${C.reset}\n`);
  process.exit(1);
}

/** Запуск команды с захватом stdout+stderr (Wrangler пишет логи в stdout). */
function capture(cmd, args, { cwd = ROOT, input } = {}) {
  const res = spawnSync(cmd, args, {
    cwd,
    input,
    encoding: "utf8",
    env: process.env,
    maxBuffer: 32 * 1024 * 1024,
  });
  return {
    status: res.status ?? 1,
    output: `${res.stdout ?? ""}${res.stderr ?? ""}`,
    error: res.error,
  };
}

function wrangler(args, opts) {
  return spawnSync(process.execPath, [wranglerBin(), ...args], {
    cwd: WORKER_DIR,
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
    env: process.env,
    ...opts,
  });
}

let wranglerCache = null;
function wranglerBin() {
  if (wranglerCache) return wranglerCache;
  const candidate = join(ROOT, "node_modules", "wrangler", "bin", "wrangler.js");
  wranglerCache = existsSync(candidate) ? candidate : "wrangler";
  return wranglerCache;
}

function ensureDir(path) {
  mkdirSync(path, { recursive: true });
}

function readJson(path, fallback) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return fallback;
  }
}

function writeJson(path, value) {
  ensureDir(dirname(path));
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

function loadState() {
  return readJson(STATE_PATH, {});
}

function saveState(patch) {
  const next = { ...loadState(), ...patch, updatedAt: new Date().toISOString() };
  writeJson(STATE_PATH, next);
  return next;
}

function loadConfig({ required = false } = {}) {
  if (existsSync(CONFIG_PATH)) return readJson(CONFIG_PATH, null);
  if (!required) return readJson(TEMPLATE_PATH, null);
  fail(
    "Нет deploy/config.cf.json. Сначала выполните: node scripts/deploy-cloudflare.mjs d1",
  );
}

function dbIdOf(config) {
  const entry = config?.d1_databases?.find((d) => d.binding === "DB");
  return entry?.database_id ?? null;
}

function isPlaceholderDbId(id) {
  return !id || /^0{8}-0{4}-0{4}-0{4}-0{12}$/.test(id) || id.includes("UUID");
}

/**
 * `--config` для Wrangler. Пути внутри конфига (`main`, `migrations_dir`)
 * отсчитываются от каталога конфига, поэтому deploy/config.cf.json указывает
 * `../packages/worker/...`. Пока реального конфига нет (до `d1`) — обычный
 * packages/worker/wrangler.toml.
 */
function workerConfigArgs() {
  return existsSync(CONFIG_PATH) ? ["--config", CONFIG_PATH] : ["--config", "wrangler.toml"];
}

// ————————————————————————————————————————————————
// 1. preflight — проверка окружения и авторизации
// ————————————————————————————————————————————————

function whoami() {
  const res = wrangler(["whoami", "--json"], { stdio: ["ignore", "pipe", "pipe"] });
  const text = `${res.stdout ?? ""}${res.stderr ?? ""}`.trim();
  const jsonStart = text.indexOf("{");
  if (jsonStart >= 0) {
    try {
      return JSON.parse(text.slice(jsonStart));
    } catch {
      /* не-JSON (например, текст «not authenticated») */
    }
  }
  return null;
}

function preflightAuth() {
  if (process.env.CLOUDFLARE_API_TOKEN) {
    ok("CLOUDFLARE_API_TOKEN задан (headless-запуск)");
    return { tokenMode: true };
  }
  const info = whoami();
  if (info?.loggedIn) {
    const accounts = info.accounts ?? [];
    ok(`Wrangler авторизован${accounts.length ? `: ${accounts.map((a) => a.name).join(", ")}` : ""}`);
    return { tokenMode: false, info };
  }
  fail(
    [
      "Wrangler не авторизован. В интерактивном терминале выполните:",
      "  npx wrangler login        # откроется браузер, вход через Google/GitHub/email",
      "В CI/без браузера — создайте API-токен (Workers + D1 + Pages: Edit) и запустите:",
      "  CLOUDFLARE_API_TOKEN=... node scripts/deploy-cloudflare.mjs all",
    ].join("\n"),
  );
}

function preflight() {
  step("preflight: окружение, зависимости, конфиг");
  if (!existsSync(join(ROOT, "node_modules", "wrangler"))) {
    fail("Нет node_modules: сначала `npm ci` в корне репозитория");
  }
  ok(requireVersion());
  const config = loadConfig({ required: false });
  const id = dbIdOf(config);
  if (config && config.d1_databases?.[0] && !isPlaceholderDbId(id)) {
    ok(`D1 database_id в конфиге: ${id}`);
  } else {
    warn(`database_id — заглушка (${id ?? "нет"}): шаг d1 подставит реальный UUID`);
  }
  log(`${C.dim}PUBLIC_URL: ${config?.vars?.PUBLIC_URL ?? "—"}${C.reset}`);
  log(`${C.dim}Конфиг: ${existsSync(CONFIG_PATH) ? CONFIG_PATH : TEMPLATE_PATH}${C.reset}`);
  preflightAuth();
  return config;
}

function requireVersion() {
  const res = capture(process.execPath, [wranglerBin(), "--version"]);
  const version = res.output.trim().split("\n").pop() ?? "";
  return version.trim() || "wrangler (версия неизвестна)";
}

// ————————————————————————————————————————————————
// 2. d1 — создать базу (идемпотентно) и записать database_id
// ————————————————————————————————————————————————

function parseUuid(text) {
  const m = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i.exec(text);
  return m ? m[0] : null;
}

function findRemoteDatabase() {
  const res = wrangler(["d1", "list", "--json"], { stdio: ["ignore", "pipe", "pipe"] });
  const text = `${res.stdout ?? ""}${res.stderr ?? ""}`;
  const jsonStart = text.indexOf("[");
  if (jsonStart < 0) return null;
  try {
    const list = JSON.parse(text.slice(jsonStart));
    return list.find((db) => db.name === DB_NAME) ?? null;
  } catch {
    return null;
  }
}

function stepD1() {
  step("d1: база arsenal-db");
  preflightAuth();
  let databaseId = null;
  const existing = findRemoteDatabase();
  if (existing) {
    databaseId = existing.uuid ?? existing.id ?? null;
    ok(`База уже существует: ${DB_NAME} (${databaseId})`);
  } else {
    const res = wrangler(
      ["d1", "create", DB_NAME, "--location", process.env.D1_LOCATION ?? "weur"],
      { stdio: ["ignore", "pipe", "pipe"] },
    );
    const text = `${res.stdout ?? ""}${res.stderr ?? ""}`;
    log(text.trim().split("\n").slice(-6).join("\n"));
    databaseId = parseUuid(text);
    if (!databaseId) {
      fail(
        "Не удалось получить database_id. Создайте базу вручную (`npx wrangler d1 create arsenal-db`) и вставьте UUID в deploy/config.cf.json.",
      );
    }
    ok(`База создана: ${DB_NAME} (${databaseId})`);
  }
  writeWorkerConfig({ databaseId });
  saveState({ databaseId });
  return databaseId;
}

function writeWorkerConfig({ databaseId, publicUrl }) {
  const base = existsSync(CONFIG_PATH)
    ? loadConfig({ required: true })
    : readJson(TEMPLATE_PATH, null);
  if (!base) fail("Не найден deploy/config.example.cf.json");
  const next = structuredClone(base);
  const db = next.d1_databases?.find((d) => d.binding === "DB");
  if (db && databaseId) db.database_id = databaseId;
  if (publicUrl) next.vars = { ...(next.vars ?? {}), PUBLIC_URL: publicUrl };
  writeJson(CONFIG_PATH, next);
  ok(`Конфиг записан: deploy/config.cf.json${publicUrl ? ` (PUBLIC_URL=${publicUrl})` : ""}`);
  return next;
}

// ————————————————————————————————————————————————
// 3. migrate — SQL-миграции к удалённой D1
// ————————————————————————————————————————————————

function stepMigrate() {
  step("migrate: миграции D1 (0001_initial.sql)");
  const config = loadConfig({ required: true });
  if (isPlaceholderDbId(dbIdOf(config))) {
    fail("database_id не заполнен — сначала `node scripts/deploy-cloudflare.mjs d1`");
  }
  // В неинтерактивном окружении Wrangler сам отвечает «yes» на подтверждение
  // миграций, поэтому stdin закрыт — скрипт не зависает на prompt.
  const res = wrangler(
    ["d1", "migrations", "apply", DB_NAME, "--remote", "--config", CONFIG_PATH],
    { stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, CI: "1", WRANGLER_SEND_METRICS: "false" } },
  );
  const text = `${res.stdout ?? ""}${res.stderr ?? ""}`;
  log(text.trim().split("\n").slice(-12).join("\n"));
  if (res.status !== 0) {
    fail("Миграции не применились. Проверьте database_id и права токена (D1: Edit).");
  }
  ok("Миграции применены к удалённой базе");
}

// ————————————————————————————————————————————————
// 4. secrets — JWT_SECRET (обязательно), ADMIN_KEY, ALLOWED_ORIGINS
// ————————————————————————————————————————————————

function randomSecret(bytes = 48) {
  return randomBytes(bytes).toString("base64url");
}

function bulkSecretsUpload(secrets) {
  const args = ["secret", "bulk", ...workerConfigArgs()];
  const res = wrangler(args, {
    stdio: ["pipe", "pipe", "pipe"],
    input: JSON.stringify(secrets),
  });
  const text = `${res.stdout ?? ""}${res.stderr ?? ""}`;
  log(text.trim().split("\n").slice(-8).join("\n"));
  return res.status === 0;
}

function stepSecrets({ publicUrl } = {}) {
  step("secrets: JWT_SECRET, ADMIN_KEY, ALLOWED_ORIGINS");
  const state = loadState();
  const jwtSecret = process.env.JWT_SECRET || state.jwtSecret || randomSecret();
  const adminKey = process.env.ADMIN_KEY || state.adminKey || randomSecret(24);
  const origins =
    process.env.ALLOWED_ORIGINS ||
    state.allowedOrigins ||
    publicUrl ||
    loadConfig({ required: true })?.vars?.PUBLIC_URL ||
    DEFAULT_PUBLIC_URL;

  const okUpload = bulkSecretsUpload({
    JWT_SECRET: jwtSecret,
    ADMIN_KEY: adminKey,
    ALLOWED_ORIGINS: origins,
  });

  // Значения нужны для повторного деплоя без перевыпуска токенов/ключей,
  // поэтому храним их в локальном (gitignored) состоянии, а не в Git.
  saveState({ jwtSecret, adminKey, allowedOrigins: origins });
  if (!okUpload) {
    fail(
      "Секреты не загрузились. Worker ещё не создан? Выполните deploy-worker, затем secrets повторно.",
    );
  }
  ok(`ALLOWED_ORIGINS=${origins}`);
  ok("Секреты сохранены в deploy/deploy-state.json (локально, вне Git)");
}

// ————————————————————————————————————————————————
// 5. deploy-worker
// ————————————————————————————————————————————————

function workerUrlFromOutput(text) {
  const m = /https:\/\/[a-z0-9.-]+\.workers\.dev/i.exec(text);
  return m ? m[0] : null;
}

function stepDeployWorker() {
  step("deploy-worker: сборка и деплой Worker + Durable Objects");
  const config = loadConfig({ required: true });
  if (isPlaceholderDbId(dbIdOf(config))) {
    fail("database_id не заполнен — сначала `node scripts/deploy-cloudflare.mjs d1`");
  }
  const res = wrangler(["deploy", ...workerConfigArgs()], {
    stdio: ["ignore", "pipe", "pipe"],
  });
  const text = `${res.stdout ?? ""}${res.stderr ?? ""}`;
  log(text.trim().split("\n").slice(-14).join("\n"));
  if (res.status !== 0) fail("Деплой Worker не удался (см. вывод Wrangler выше).");
  const url = workerUrlFromOutput(text) ?? stateOrDefaultWorkerUrl();
  saveState({ workerUrl: url });
  ok(`Worker: ${url}`);
  return url;
}

function stateOrDefaultWorkerUrl() {
  const state = loadState();
  if (state.workerUrl && !state.workerUrl.includes("<subdomain>")) return state.workerUrl;
  // Публичный URL можно вычислить, только зная account subdomain
  // (`npx wrangler whoami` → Subdomain: ...).
  const info = whoami();
  const sub = info?.account?.subdomain ?? undefined;
  return sub ? `https://${WORKER_NAME}.${sub}.workers.dev` : DEFAULT_WORKER_URL;
}

// ————————————————————————————————————————————————
// 6. build-frontend — VITE_WS_URL + _redirects для SPA
// ————————————————————————————————————————————————

function stepBuildFrontend({ workerUrl } = {}) {
  step("build-frontend: vite build + _redirects");
  const state = loadState();
  const base = workerUrl || state.workerUrl || process.env.WORKER_URL || DEFAULT_WORKER_URL;
  const wsUrl = process.env.WS_URL || `${base.replace(/^http/, "ws").replace(/\/+$/, "")}/ws`;
  log(`${C.dim}VITE_WS_URL=${wsUrl}${C.reset}`);
  const res = spawnSync("npm", ["run", "build", "-w", "@arsenal/app"], {
    cwd: ROOT,
    stdio: "inherit",
    env: { ...process.env, VITE_WS_URL: wsUrl },
  });
  if (res.status !== 0) fail("Сборка фронтенда не удалась");
  const redirects = join(ROOT, "deploy", "redirects");
  if (existsSync(redirects) && existsSync(APP_DIST)) {
    writeFileSync(join(APP_DIST, "_redirects"), readFileSync(redirects));
    ok("_redirects скопирован в dist (SPA: /join/КОД, /privacy, /terms)");
  }
  saveState({ wsUrl });
  ok(`dist готов: ${APP_DIST}`);
}

// ————————————————————————————————————————————————
// 7. pages — проект Pages и деплой фронтенда
// ————————————————————————————————————————————————

function pagesProjectExists() {
  const res = spawnSync(
    process.execPath,
    [wranglerBin(), "pages", "project", "list", "--json"],
    { encoding: "utf8", env: process.env, maxBuffer: 16 * 1024 * 1024 },
  );
  const text = `${res.stdout ?? ""}${res.stderr ?? ""}`;
  const jsonStart = text.indexOf("[");
  if (jsonStart < 0) return null;
  try {
    const projects = JSON.parse(text.slice(jsonStart));
    return projects.some((p) => p.name === PROJECT_NAME);
  } catch {
    return null;
  }
}

function stepPages() {
  step(`pages: проект ${PROJECT_NAME}`);
  if (!existsSync(join(APP_DIST, "index.html"))) {
    fail("Нет packages/app/dist — сначала build-frontend");
  }
  const exists = pagesProjectExists();
  if (exists === true) {
    ok(`Проект уже существует: ${PROJECT_NAME}`);
  } else {
    const res = spawnSync(
      process.execPath,
      [
        wranglerBin(),
        "pages",
        "project",
        "create",
        PROJECT_NAME,
        "--production-branch",
        PROD_BRANCH,
      ],
      { encoding: "utf8", env: process.env },
    );
    const text = `${res.stdout ?? ""}${res.stderr ?? ""}`;
    log(text.trim().split("\n").slice(-5).join("\n"));
    if (res.status !== 0 && !/already exists/i.test(text)) {
      fail("Не удалось создать проект Pages");
    }
    ok(`Проект создан: ${PROJECT_NAME} (production branch: ${PROD_BRANCH})`);
  }

  // --branch main обязателен: иначе Wrangler берёт имя git-ветки сессии
  // (arena/…), деплой уходит в Preview и production-URL не обновляется.
  const deployRes = spawnSync(
    process.execPath,
    [
      wranglerBin(),
      "pages",
      "deploy",
      APP_DIST,
      "--project-name",
      PROJECT_NAME,
      "--branch",
      PROD_BRANCH,
      "--commit-dirty",
      "true",
    ],
    { encoding: "utf8", env: process.env, maxBuffer: 16 * 1024 * 1024 },
  );
  const text = `${deployRes.stdout ?? ""}${deployRes.stderr ?? ""}`;
  log(text.trim().split("\n").slice(-10).join("\n"));
  if (deployRes.status !== 0) fail("Деплой Pages не удался");
  const state = loadState();
  const siteUrl = state.publicUrl || DEFAULT_PUBLIC_URL;
  saveState({ siteUrl, pagesDeployedAt: new Date().toISOString() });
  ok(`Сайт: ${siteUrl}`);
  return siteUrl;
}

// ————————————————————————————————————————————————
// 8. smoke — живой smoke-тест (README: Live smoke test)
// ————————————————————————————————————————————————

async function fetchWithTimeout(url, options = {}, timeoutMs = 15_000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function stepSmoke() {
  step("smoke: живое окружение");
  try {
    return await smokeChecks();
  } catch (error) {
    fail(`smoke: ${error?.message ?? error} (сеть/URL/деплой — см. подсказки выше)`);
  }
}

async function smokeChecks() {
  const state = loadState();
  const workerUrl = process.env.WORKER_URL || state.workerUrl;
  const siteUrl = process.env.SITE_URL || state.siteUrl || DEFAULT_PUBLIC_URL;
  if (!workerUrl || workerUrl.includes("<subdomain>")) {
    fail("Не знаю URL Worker'а: задайте WORKER_URL=https://arsenal-worker.<sub>.workers.dev");
  }

  const health = await fetchWithTimeout(`${workerUrl}/healthz`);
  const healthText = await health.text();
  if (health.status !== 200 || !healthText.includes("ok")) {
    fail(`/healthz: ${health.status} ${healthText.slice(0, 120)}`);
  }
  ok(`/healthz → ${healthText.trim()}`);

  const lb = await fetchWithTimeout(`${workerUrl}/api/leaderboard`);
  const lbBody = await lb.json().catch(() => null);
  if (lb.status !== 200 || !lbBody?.ok) fail(`/api/leaderboard: ${lb.status}`);
  ok(`/api/leaderboard → ok, участников: ${lbBody.top?.length ?? 0}`);

  const site = await fetchWithTimeout(siteUrl);
  const html = await site.text();
  if (site.status !== 200 || !html.includes('id="root"')) {
    fail(`${siteUrl}: ${site.status} (ожидали index.html «Арсенала») Проверьте деплой Pages`);
  }
  ok(`${siteUrl} → index.html (SPA)`);

  const join = await fetchWithTimeout(`${siteUrl}/join/123456`);
  const joinHtml = await join.text();
  if (join.status !== 200 || !joinHtml.includes('id="root"')) {
    fail(
      `${siteUrl}/join/123456: ${join.status} — нет _redirects в dist (deploy/redirects), deep link не откроется`,
    );
  }
  ok(`${siteUrl}/join/123456 → index.html (deep link / SPA работает)`);

  // WebSocket: Worker маршрутизирует апгрейд в SessionDO. Node 22 имеет
  // глобальный WebSocket; origin — как у браузера на задеплоенном сайте.
  if (typeof WebSocket === "function") {
    const wsUrl = `${workerUrl.replace(/^http/, "ws").replace(/\/+$/, "")}/ws`;
    // Второй аргумент — subprotocol; заголовки в Node-WebSocket нельзя, а
    // runtime Workers сам подставляет Origin из настроек запроса. Поэтому
    // проверяем, что апгрейд доходит до DO (101), — Origin-политику
    // дополнительно проверяем «чужой» ссылкой вручную в браузере.
    const result = await new Promise((resolvePromise) => {
      const ws = new WebSocket(wsUrl);
      const timer = setTimeout(() => {
        try {
          ws.close();
        } catch {
          /* закрыт */
        }
        resolvePromise({ open: false, detail: "таймаут 10 с до 101" });
      }, 10_000);
      ws.addEventListener("open", () => {
        clearTimeout(timer);
        ws.close();
        resolvePromise({ open: true, detail: "101 Switching Protocols" });
      });
      ws.addEventListener("error", (event) => {
        clearTimeout(timer);
        resolvePromise({ open: false, detail: event?.message ?? "ошибка WebSocket" });
      });
    });
    if (!result.open) {
      fail(`WebSocket ${wsUrl}: ${result.detail}. Передеплой: node scripts/deploy-cloudflare.mjs deploy-worker`);
    }
    ok(`WebSocket ${wsUrl} → ${result.detail} (SessionDO)`);
  } else {
    warn("Node без глобального WebSocket — шаг пропущен");
  }

  log(`\n${C.ok}Все проверки пройдены.${C.reset} Сайт: ${siteUrl}`);
}

// ————————————————————————————————————————————————
// all — последовательность всего деплоя
// ————————————————————————————————————————————————

function ensureDeps() {
  if (!existsSync(join(ROOT, "node_modules", "wrangler"))) {
    step("deps: npm ci");
    const res = spawnSync("npm", ["ci", "--no-audit", "--no-fund"], {
      cwd: ROOT,
      stdio: "inherit",
    });
    if (res.status !== 0) fail("npm ci не удался");
  }
}

async function all() {
  const publicUrl = process.env.PUBLIC_URL || DEFAULT_PUBLIC_URL;
  ensureDeps();
  // Авторизация — штатный `wrangler login` / CLOUDFLARE_API_TOKEN.
  preflight();
  const databaseId = stepD1();
  writeWorkerConfig({ databaseId, publicUrl });
  saveState({ publicUrl });
  stepMigrate();
  stepDeployWorker();
  stepSecrets({ publicUrl });
  const workerUrl = loadState().workerUrl ?? stateOrDefaultWorkerUrl();
  stepBuildFrontend({ workerUrl });
  stepPages();
  await stepSmoke();
}

// ————————————————————————————————————————————————
// main
// ————————————————————————————————————————————————

const COMMANDS = {
  preflight,
  d1: stepD1,
  migrate: stepMigrate,
  secrets: () => stepSecrets({}),
  "deploy-worker": stepDeployWorker,
  "build-frontend": () => stepBuildFrontend({}),
  pages: stepPages,
  smoke: stepSmoke,
  all,
};

async function main() {
  const [command, ...rest] = process.argv.slice(2);
  if (!command || !COMMANDS[command]) {
    log("Использование: node scripts/deploy-cloudflare.mjs <команда>\n");
    log("Команды: " + Object.keys(COMMANDS).join(", "));
    process.exit(command ? 1 : 0);
  }
  await COMMANDS[command](...rest);
}

main().catch((error) => {
  process.stderr.write(`${C.err}${error?.stack ?? error}${C.reset}\n`);
  process.exit(1);
});
