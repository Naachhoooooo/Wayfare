import fs from "node:fs";
import path from "node:path";

const wranglerPath = path.resolve(process.cwd(), "wrangler.toml");
const isCloudflareCI =
  process.env.WORKERS_CI === "1" ||
  process.env.CF_PAGES === "1" ||
  process.env.CF_WRITE_WRANGLER === "1";

const d1Id = (process.env.D1_DATABASE_ID || "").trim();
const d1Name = (process.env.D1_DATABASE_NAME || "").trim();
const workerName = (process.env.CF_WORKER_NAME || "").trim();

// Never mutate tracked wrangler.toml during local builds so personal D1 UUIDs never leak into Git.
if (!isCloudflareCI) {
  console.log("[cf-build] Local build — leaving tracked wrangler.toml unchanged.");
  process.exit(0);
}

let toml = fs.readFileSync(wranglerPath, "utf8");
let updated = false;

if (!d1Id && toml.includes("REPLACE_WITH_YOUR_D1_DATABASE_ID")) {
  console.error(
    "[cf-build] ERROR: D1_DATABASE_ID build variable is missing.\n" +
      "Go to Cloudflare Dashboard -> Workers & Pages -> wayfare -> Settings -> Build -> Build variables,\n" +
      "add D1_DATABASE_ID with your wayfare-db Database ID (UUID), then click Retry build."
  );
  process.exit(1);
}

if (workerName) {
  toml = toml.replace(/^name\s*=\s*"[^"]*"/m, `name = "${workerName.replace(/"/g, "")}"`);
  updated = true;
}

if (d1Name) {
  toml = toml.replace(/database_name\s*=\s*"[^"]*"/, `database_name = "${d1Name.replace(/"/g, "")}"`);
  updated = true;
}

if (d1Id) {
  const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!uuidRegex.test(d1Id)) {
    console.error("[cf-build] Invalid D1_DATABASE_ID format. Expected a Cloudflare D1 UUID.");
    process.exit(1);
  }
  toml = toml.replace(/database_id\s*=\s*"[^"]*"/, `database_id = "${d1Id}"`);
  updated = true;
}

if (updated) {
  fs.writeFileSync(wranglerPath, toml, "utf8");
  console.log("[cf-build] Updated wrangler.toml for Cloudflare Workers CI.");
} else {
  console.log("[cf-build] Using wrangler.toml as configured.");
}
