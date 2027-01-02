# Releasing

A merge to `main` releases the API and Source on its own. Each step waits for the one before it.

1. **Checks.** Types, lint, tests, builds, database tests and the browser suite. Skipped when the pull request already passed them with exactly the same files.
2. **Build on Vercel.** The new API and Source are built with their real settings. Nobody sees them yet.
3. **Database updates.** The shared database gets the files in `apps/api/schema/shared` that it doesn't have. [How to change the database](../apps/api/docs/cms/database-updates.md)
4. **Release.** The API goes live, then Source. The last step checks that the API answers, also through Source.

If a step fails, the ones after it don't run and the live version stays. A database update that ran is kept, so a file must also work with the version before it. To try again without a new commit, use **Re-run failed jobs**, or **Run workflow** on `main`.

Runs on `main` wait for each other. When several merges are waiting, GitHub runs only the newest, which includes the others.

The checks run in full when `main` moved after the pull request was tested, when it was merged before its checks finished, on a direct push, and for a pull request from a fork. **Run workflow** on `main` always runs them, and so does a version tag for the SDK.

## Set up once

Under **Settings → Secrets and variables → Actions** in this repository, add:

| Secret | Value |
| --- | --- |
| `SUPABASE_DB_URL` | [The shared database's Session pooler address](../apps/api/docs/cms/database-updates.md#set-up-once), the same one the old API repository has |
| `VERCEL_TOKEN` | A token from **Account Settings → Tokens** in Vercel, for the `craig-chihururu` account |

Without either, only the checks run. With only `SUPABASE_DB_URL`, the database is updated and nothing is released.

The workflow points the `three-acts-api` and `three-acts-source` Vercel projects at `apps/api` and `apps/source` itself. This repository is connected to both, so Vercel builds previews but leaves `main` to the workflow.

The Vercel team is on Hobby, which refuses an API with a job that runs more than once a day. So its two jobs run daily for now. Pro allows every minute. [What waits until then, and how to switch](../apps/api/docs/payment-recovery.md#schedule-the-check)

## The SDK

The SDK has its own version and is published by tagging it. [Publish a version](../packages/sdk/README.md#publish-a-version)

## The website template

`three-acts-web` is checked and built on every push. It is a template, so it has no database or website of its own to release.
