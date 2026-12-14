---
description: "Scaffold a feature that integrates the Beast Mode web dashboard (@beast-mode/web) into this project's own app, then hand off to /plan-feature. Usage: /integrate-web-app"
---

Scaffold a feature that embeds the `@beast-mode/web` dashboard into the app of this project. This command writes one file, `requirements.md`, and it builds nothing: `/plan-feature` plans the work.

## Process

1. **Check the install.** `docs/features/` must exist. Without it, tell the user to run `/install-beast-mode`, and stop.
2. **Choose the location.** Read `.beast-mode/epic-resolution.md`, and list the epics of `docs/features/` (a folder with `epic-overview.md`). An epic is "dev-ops-like" when its folder name or its description matches `dev-ops`, `devops`, `platform`, `infra`, `infrastructure`, `tooling`, `internal-tools`, or `ops`.
   - One such epic: use `docs/features/<epic>/web-app-integration/`, and say so.
   - Several: ask with `AskUserQuestion` which one, or a top-level feature.
   - None: use `docs/features/web-app-integration/`.

   When the folder exists, ask for another name. `<ref>` below is `web-app-integration` or `<epic>/web-app-integration`.
3. **Inspect the app,** read-only, and show what you found:
   - React and its major version (`react` and `react-dom` in `package.json`).
   - The router: `react-router-dom`, Next.js, or another one.
   - An admin or internal section: a directory or a route named `admin`, `internal`, or `dashboard`.
   - The auth system: an auth provider, an auth hook, or a `next-auth` config.
   - The package manager, from the lockfile.
4. **Write `docs/features/<ref>/requirements.md`,** with `**Status:** Proposed`, `**Created:**`, and the sections Overview, Requirements, Dependencies, and Out of Scope. Fill it with the findings of step 3, and state plainly what was not found. The facts of the package:
   - **Frontend,** from `@beast-mode/web/frontend`: `<BeastWebProvider singleProject="<project-name>"><ProjectDashboard /></BeastWebProvider>` embeds one project, and `<BeastWebProvider><BeastWebApp /></BeastWebProvider>` is the full multi-page shell. The styles are `@beast-mode/web/styles.css`, or `@beast-mode/web/tailwind-preset` for an app that builds Tailwind.
   - **Adapters,** each with a default: an `AuthAdapter` (`getUser`, `login`, `logout`), a `RoutingAdapter` (the default is react-router), and `apiClient` or `baseUrl` for an API on another origin.
   - **Backend,** from `@beast-mode/web/backend`: `createBeastBackend({ context, auth })`, with a `ProjectProvider` that resolves the project paths, and an optional `AuthMiddleware`. Mount `.handle(req, url)` at `/api/beast-mode/*`. An app with no place for an API route points `apiClient` at a standalone `@beast-mode/web/server` instead (see `/setup-web-app`).
   - **Dependencies:** `@beast-mode/web` is not published to a registry yet, so the app takes it by a local link, a workspace, or a tarball. Its peers are `react` and `react-dom` `^18 || ^19`, and `react-router-dom` `^7` for the default shell.
   - **Placement:** the admin section that step 3 found, else a new route such as `/admin`.
   - **Out of Scope:** the implementation, the publishing of the package, and changes to the Discord bridge or the standalone server.
5. **Hand off.** Show the path of the file, and name `/plan-feature <ref>` as the next command. Do not run it.
