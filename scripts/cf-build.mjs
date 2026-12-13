import fs from "node:fs";
import path from "node:path";

const wranglerPath = path.resolve(process.cwd(), "wrangler.toml");
const d1Id = (process.env.D1_DATABASE_ID || "").trim();
const d1Name = (process.env.D1_DATABASE_NAME || "").trim();
const workerName = (process.env.CF_WORKER_NAME || "").trim();
const isCloudflareCI = process.env.WORKERS_CI === "1" || process.env.CF_PAGES === "1";

let toml = fs.readFileSync(wranglerPath, "utf8");
let updated = false;

if (workerName) {
  toml = toml.replace(/^name\s*=\s*"[^"]*"/m, `name = "${workerName.replace(/"/g, "")}"`);
  updated = true;
}

if (!d1Id) {
  if (isCloudflareCI && toml.includes("REPLACE_WITH_YOUR_D1_DATABASE_ID")) {
    console.error(
      "[cf-build] ERROR: D1_DATABASE_ID build variable is missing.\n" +
        "Go to Cloudflare Dashboard -> Workers & Pages -> wayfare -> Settings -> Build -> Build variables,\n" +
        "add D1_DATABASE_ID with your wayfare-db Database ID (UUID), then retry the build."
    );
    process.exit(1);
  }
  if (updated) {
    fs.writeFileSync(wranglerPath, toml, "utf8");
  }
  console.log("[cf-build] D1_DATABASE_ID not set — leaving wrangler.toml unchanged.");
  process.exit(0);
}

const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
if (!uuidRegex.test(d1Id)) {
  console.error("[cf-build] Invalid D1_DATABASE_ID format. Expected a Cloudflare D1 UUID.");
  process.exit(1);
}

if (toml.includes("REPLACE_WITH_YOUR_D1_DATABASE_ID")) {
  toml = toml.replace("REPLACE_WITH_YOUR_D1_DATABASE_ID", d1Id);
  updated = true;
} else {
  console.log("[cf-build] wrangler.toml already has a concrete database_id configured.");
}

if (d1Name) {
  toml = toml.replace(/database_name\s*=\s*"[^"]*"/, `database_name = "${d1Name.replace(/"/g, "")}"`);
  updated = true;
}

if (updated) {
  fs.writeFileSync(wranglerPath, toml, "utf8");
  console.log("[cf-build] Updated wrangler.toml for Cloudflare Workers deployment.");
}
