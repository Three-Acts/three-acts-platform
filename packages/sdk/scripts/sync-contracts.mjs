import { copyFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// The API owns the wire types. The SDK packages a copy, because a client website
// installs the SDK without the API beside it.
const sdkRoot = fileURLToPath(new URL("../", import.meta.url));
const contracts = fileURLToPath(new URL("../../../apps/api/src/contracts/", import.meta.url));
const files = [
  "analytics/index.ts", "analytics/visit-source.ts",
  "auth/api-contract.ts", "auth/models.ts",
  "cms/analytics.ts", "cms/contracts.ts", "cms/files.ts", "cms/images.ts",
  "cms/private-media.ts", "cms/rich-text.ts", "cms/schema-markup.ts", "cms/title-template.ts", "cms/translations.ts",
  "commerce/api-contract.ts", "commerce/models.ts", "commerce/presentation.ts", "commerce/read-models.ts",
  "commerce/website-payments.ts",
  "content/languages.ts", "content/mappers.ts", "content/models.ts", "content/redirects.ts",
  "forms/api-contract.ts", "forms/bookings.ts", "forms/models.ts", "forms/validate.ts",
  "site-contract.ts"
];

for (const file of files) {
  const target = join(sdkRoot, "src", file);
  mkdirSync(dirname(target), { recursive: true });
  copyFileSync(join(contracts, file), target);
}
