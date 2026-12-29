# Switching over from the old repositories

[Releases](releasing.md) run from this repository once the steps below are done. Until then, Source and the API stay on the last version deployed from `three-acts-source` and `three-acts-api`.

Do them in this order. First bring over anything the old repositories gained in the meantime, including unmerged branches. Name the folder the work belongs in, or Git puts new files in the wrong place:

```sh
git fetch https://github.com/Three-Acts/three-acts-api.git main
git merge -Xsubtree=apps/api FETCH_HEAD
```

Use `apps/source` for `three-acts-source` and `packages/sdk` for `three-acts-sdk`. A change to an old lockfile, release pin or workflow conflicts, because those files are gone here. Keep them deleted, and run `npm install` if a `package.json` changed.

1. **API, Source and the database.** Add the two secrets under [Set up once](releasing.md#set-up-once). The next run on `main` updates the database and releases both. `THREE_ACTS_RELEASE_READ_TOKEN` is no longer needed in Vercel.
2. **SDK.** In the package's settings on GitHub, under **Manage Actions access**, give this repository the **Write** role.
3. **Old repositories.** Archive them once the first release has worked. Until then, don't merge there: `three-acts-api` still updates the same database, and both Vercel projects still build from the old repositories. Don't delete them: websites download pinned SDK releases up to `v0.4.0-rc.6` from `three-acts-sdk`, and all three hold the pull request discussions.
