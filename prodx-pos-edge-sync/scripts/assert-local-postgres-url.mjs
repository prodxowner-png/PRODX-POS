import { fileURLToPath } from "node:url";
import { resolve } from "node:path";

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1"]);
const FORBIDDEN_URI_PARAMETERS = new Set(["host", "hostaddr", "port", "dbname", "service", "servicefile"]);
const FORBIDDEN_ENVIRONMENT_OVERRIDES = ["PGHOST", "PGHOSTADDR", "PGPORT", "PGDATABASE", "PGSERVICE", "PGSERVICEFILE"];

export function assertLocalPostgresUrl(rawUrl, environment = process.env) {
  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new Error("INVALID_ADMIN_DATABASE_URL");
  }

  const hostname = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!["postgres:", "postgresql:"].includes(url.protocol) || !LOOPBACK_HOSTS.has(hostname) || url.port.length === 0 || url.pathname.length <= 1) {
    throw new Error("REFUSING_NON_LOOPBACK_ADMIN_DATABASE_URL");
  }

  for (const parameter of url.searchParams.keys()) {
    if (FORBIDDEN_URI_PARAMETERS.has(parameter.toLowerCase())) {
      throw new Error("REFUSING_LIBPQ_CONNECTION_TARGET_OVERRIDE");
    }
  }

  for (const variable of FORBIDDEN_ENVIRONMENT_OVERRIDES) {
    if (typeof environment[variable] === "string" && environment[variable].length > 0) {
      throw new Error("REFUSING_LIBPQ_ENVIRONMENT_TARGET_OVERRIDE");
    }
  }

  return true;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    assertLocalPostgresUrl(process.argv[2]);
  } catch (error) {
    process.stderr.write(String(error.message) + "\n");
    process.exitCode = 1;
  }
}
