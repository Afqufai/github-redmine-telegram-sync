export interface RedmineConfig {
  url: string;
  apiKey: string;
  timeoutMs: number;
}

export class ConfigurationError extends Error {}

function readRedmine(env: NodeJS.ProcessEnv): RedmineConfig | undefined {
  const url = env.REDMINE_URL?.trim();
  const apiKey = env.REDMINE_API_KEY?.trim();
  const timeout = env.REDMINE_TIMEOUT_MS?.trim() || "10000";
  const timeoutMs = Number(timeout);
  if (!url || !apiKey || !/^\d+$/.test(timeout) ||
      timeoutMs < 1 || timeoutMs > 2_147_483_647) return;

  try {
    const base = new URL(url);
    if (!["https:", "http:"].includes(base.protocol) ||
        base.username || base.password || base.search || base.hash) return;
    return { url: base.href.replace(/\/+$/, ""), apiKey, timeoutMs };
  } catch {
    return;
  }
}

export function readConfig(env: NodeJS.ProcessEnv) {
  const token = env.BOT_TOKEN?.trim();
  if (!token) throw new ConfigurationError("BOT_TOKEN is required.");

  const allowedIds = new Set<number>();
  for (const part of (env.TELEGRAM_ALLOWED_USER_IDS ?? "").split(",")) {
    const value = part.trim();
    const id = Number(value);
    if (!/^\d+$/.test(value) || !Number.isSafeInteger(id) || id <= 0) {
      throw new ConfigurationError("TELEGRAM_ALLOWED_USER_IDS must contain positive numeric IDs.");
    }
    allowedIds.add(id);
  }
  return { token, allowedIds, redmine: readRedmine(env) };
}

export type Config = ReturnType<typeof readConfig>;
