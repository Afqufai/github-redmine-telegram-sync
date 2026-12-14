import type { RedmineConfig } from "./config.js";

interface Project {
  name: string;
  identifier: string;
}

interface Issue {
  id: number;
  subject: string;
  done_ratio: number;
  status: { name: string };
  tracker: { name: string };
  assigned_to?: { name: string } | null;
}

const messages = {
  timeout: "Redmine request timed out.",
  network: "Could not reach Redmine.",
  authentication: "Redmine authentication failed.",
  permission: "Redmine denied access.",
  missing: "Redmine resource not found. Check the project identifier or server URL.",
  limit: "Redmine rate limit reached. Try again later.",
  http: "Redmine returned an unexpected HTTP status.",
  invalid: "Redmine returned an invalid response.",
};

export class RedmineError extends Error {
  constructor(readonly kind: keyof typeof messages) {
    super(messages[kind]);
  }
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function named(value: unknown): value is { name: string } {
  return record(value) && typeof value.name === "string";
}

function project(value: unknown): value is Project {
  return record(value) && typeof value.name === "string" && typeof value.identifier === "string";
}

function issue(value: unknown): value is Issue {
  return record(value) && Number.isSafeInteger(value.id) &&
    typeof value.subject === "string" && typeof value.done_ratio === "number" &&
    value.done_ratio >= 0 && value.done_ratio <= 100 &&
    named(value.status) && named(value.tracker) &&
    (value.assigned_to == null || named(value.assigned_to));
}

function page<T>(data: unknown, key: string, valid: (item: unknown) => item is T) {
  const items: unknown = record(data) ? data[key] : undefined;
  if (!record(data) || !Array.isArray(items) || !items.every(valid) ||
      typeof data.total_count !== "number" || !Number.isSafeInteger(data.total_count) ||
      data.total_count < items.length) {
    throw new RedmineError("invalid");
  }
  return { items, total: data.total_count };
}

export function createRedmine(config: RedmineConfig, request = fetch) {
  async function get(path: string): Promise<unknown> {
    const signal = AbortSignal.timeout(config.timeoutMs);
    try {
      const response = await request(config.url + path, {
        signal,
        redirect: "manual",
        headers: { "X-Redmine-API-Key": config.apiKey, Accept: "application/json" },
      });
      if (!response.ok) {
        void response.body?.cancel().catch(() => {});
        switch (response.status) {
          case 401: throw new RedmineError("authentication");
          case 403: throw new RedmineError("permission");
          case 404: throw new RedmineError("missing");
          case 429: throw new RedmineError("limit");
          default: throw new RedmineError("http");
        }
      }
      return await response.json();
    } catch (error) {
      if (error instanceof RedmineError) throw error;
      if (signal.aborted) throw new RedmineError("timeout");
      throw new RedmineError(error instanceof SyntaxError ? "invalid" : "network");
    }
  }

  return {
    async projects() {
      return page(await get("/projects.json"), "projects", project);
    },
    async issues(identifier: string) {
      const params = new URLSearchParams({
        project_id: identifier, status_id: "open", limit: "20", sort: "updated_on:desc",
      });
      return page(await get("/issues.json?" + params), "issues", issue);
    },
  };
}
