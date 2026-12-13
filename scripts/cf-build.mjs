import fs from "node:fs";
import path from "node:path";

const wranglerPath = path.resolve(process.cwd(), "wrangler.toml");
const d1Id = (process.env.D1_DATABASE_ID || "").trim();
const d1Name = (process.env.D1_DATABASE_NAME || "").trim();

if (!d1Id) {
  console.log("[cf-build] D1_DATABASE_ID not set — leaving wrangler.toml unchanged.");
  process.exit(0);
}

const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
if (!uuidRegex.test(d1Id)) {
  console.error("[cf-build] Invalid D1_DATABASE_ID format. Expected a Cloudflare D1 UUID.");
  process.exit(1);
}

let toml = fs.readFileSync(wranglerPath, "utf8");
if (!toml.includes("REPLACE_WITH_YOUR_D1_DATABASE_ID")) {
  console.log("[cf-build] wrangler.toml already has a concrete database_id configured.");
  process.exit(0);
}

toml = toml.replace("REPLACE_WITH_YOUR_D1_DATABASE_ID", d1Id);
if (d1Name) {
  toml = toml.replace(/database_name\s*=\s*"[^"]*"/, `database_name = "${d1Name.replace(/"/g, "")}"`);
}

fs.writeFileSync(wranglerPath, toml, "utf8");
console.log("[cf-build] Injected D1_DATABASE_ID into wrangler.toml for Cloudflare Workers deployment.");
