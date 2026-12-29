# Switching over from the old repositories

Until these steps are done, the live Source and API still deploy from `three-acts-source` and `three-acts-api`, and the SDK is still published from `three-acts-sdk`. Merging here changes nothing that is live.

Do them in this order. First bring over anything the old repositories gained in the meantime, including unmerged branches. Name the folder the work belongs in, or Git puts new files in the wrong place:

```sh
git fetch https://github.com/Three-Acts/three-acts-api.git main
git merge -Xsubtree=apps/api FETCH_HEAD
```

Use `apps/source` for `three-acts-source` and `packages/sdk` for `three-acts-sdk`. A change to an old lockfile, release pin or workflow conflicts, because those files are gone here. Keep them deleted, and run `npm install` if a `package.json` changed.

1. **API.** In its Vercel project, connect this repository and set **Root Directory** to `apps/api`. Keep access to files outside that folder on.
2. **Database updates.** Add `SUPABASE_DB_URL` to this repository's Actions secrets. Move the `database` job from `apps/api/.github/workflows/ci.yml` into `.github/workflows/ci.yml`, run its script from `apps/api`, and make it wait for this workflow's jobs. Then choose **Database updates** again under the project's **Deployment Checks**. Turn the job off in the old repository first, so that only one of them ever updates the database.
3. **Source.** Connect this repository in its Vercel project and set **Root Directory** to `apps/source`. `THREE_ACTS_RELEASE_READ_TOKEN` is no longer needed.
4. **SDK.** Move `packages/sdk/.github/workflows/publish.yml` to `.github/workflows`, and run its steps from `packages/sdk`. In the package's settings on GitHub, give this repository write access.
5. **Old repositories.** Archive them. Don't delete them: websites download pinned SDK releases up to `v0.4.0-rc.6` from `three-acts-sdk`, and all three hold the pull request discussions.
