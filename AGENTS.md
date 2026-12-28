# Working in this repository

`apps/source` is the management app, `apps/api` the shared API, `packages/sdk` the published SDK, and `packages/authoring` is generated from the API for Source. Read [Source's context](apps/source/CONTEXT.md) for the terms and who owns what.

- Run `npm ci`, then `npm run build:packages`, before a typecheck, test or build. Run `build:packages` again after changing `apps/api/src/contracts` or `apps/api/src/domains`.
- Change wire types in `apps/api/src/contracts`. The matching files in `packages/sdk/src` are copies that git ignores.
- Never change or rename a file in `apps/api/schema/shared` that has already run. Add another one.
- Client websites install the SDK from a release, so a breaking change to it or to an API route reaches them. Keep old behaviour working or plan the change.

## History

Every commit from the three original repositories is here with its original ID, author and date. Before you replace or remove something that looks odd, check why it is that way.

One file, across the move into this repository:

```sh
git log --follow -p -- apps/api/src/http/dispatch.ts
git blame apps/api/src/http/dispatch.ts
```

A whole folder needs the last commit of its original repository, and the path it had there. Without that, git stops at the move.

| Original repository | Last commit before the move |
| --- | --- |
| `three-acts-source` | `aa11567` |
| `three-acts-api` | `84966b6` |
| `three-acts-sdk` | `8f23927` |

```sh
git log aa11567 -- src/cms
git log 84966b6 -- src/http
git log 8f23927 -- src/commerce
```

Search every message, for example for past reverts:

```sh
git log -i --grep=revert --grep="roll back"
```

A number such as `#24` in a commit from before the move is a pull request in the repository that commit came from. GitHub links it to this repository, which is wrong. `git merge-base --is-ancestor <commit> 84966b6` succeeds if a commit is in the API's history. Source and the API were once one repository, so commits up to the split are in both, and their numbers belong to `three-acts-source`. The discussions are still in [three-acts-source](https://github.com/Three-Acts/three-acts-source/pulls?q=is%3Apr), [three-acts-api](https://github.com/Three-Acts/three-acts-api/pulls?q=is%3Apr) and [three-acts-sdk](https://github.com/Three-Acts/three-acts-sdk/pulls?q=is%3Apr).

Larger decisions are written up in `apps/source/docs/adr`, `apps/source/docs/platform` and `apps/api/docs`.
