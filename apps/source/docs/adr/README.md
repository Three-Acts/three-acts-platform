# Decision records

Each file keeps the paths and package names it had when it was written. This is where those parts are now.

| In the records | Now |
| --- | --- |
| `apps/cms` | `apps/source` |
| `apps/web` | The [three-acts-web](https://github.com/Three-Acts/three-acts-web) repository |
| `apps/api/api/_lib/cms`, `apps/api/api/_lib/auth.ts` | `apps/api/src/services/cms`, `apps/api/src/services/auth` |
| `packages/cms-schema`, `@three-acts/cms-schema` | `apps/api/src/domains/cms-schema`. Source imports it as `@three-acts/authoring/cms`. |
| `packages/content`, `@three-acts/content` | `apps/api/src/contracts/content`. Websites import it as `@three-acts/sdk/content`. |
| `packages/ecommerce`, `@three-acts/ecommerce` | `apps/api/src/domains/ecommerce` and `apps/api/src/contracts/commerce`. Websites import `@three-acts/sdk/commerce`. |
| `packages/auth`, `@three-acts/auth` | `apps/api/src/services/auth` and `apps/api/src/contracts/auth`. Websites import `@three-acts/sdk/auth`. |
| `packages/forms` | `apps/api/src/domains/forms` and `apps/api/src/contracts/forms`. Websites import `@three-acts/sdk/forms`. |
| `packages/utils`, `@three-acts/utils` | Split up. Each app has the helpers it uses. |
