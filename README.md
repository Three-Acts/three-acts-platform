# Three Acts platform

Source, the API and the SDK in one repository, so a change that touches all three is one pull request.

| Folder | What it is | Came from |
| --- | --- | --- |
| [`apps/source`](apps/source/README.md) | The management app staff and clients sign in to | `three-acts-source` |
| [`apps/api`](apps/api/README.md) | The shared API behind Source and every website | `three-acts-api` |
| [`packages/sdk`](packages/sdk/README.md) | `@three-acts/sdk`, which Source and client websites install | `three-acts-sdk` |
| `packages/authoring` | Collection definitions and sample data that Source takes from the API | Built from `apps/api` |

[Three Acts Web](https://github.com/Three-Acts/three-acts-web) stays in its own repository. It is the GitHub template for client websites, and a template always copies the whole repository.

## Develop

Use Node.js 24 and npm 11.

```sh
npm ci
npm run build:packages
npm run dev:source
```

Run `npm run dev:api` in a second terminal to work against the real API. [Connect Source to it](apps/source/README.md#connect-the-api)

The API owns the wire types in `apps/api/src/contracts`. After changing them, run `npm run build:packages` again so Source picks them up. No version or commit needs pinning.

```sh
npm run typecheck
npm run lint
npm test
npm run build
```

[How a merge is released](docs/releasing.md) · [Look up why something was built the way it is](AGENTS.md#history) · [What still runs from the old repositories](docs/switching-over.md)
