# Local development traps (Windows)

Each of these cost time once.

- **Smart App Control** blocks freshly built Release DLLs and sometimes the Debug migrator exe
  ("An Application Control policy has blocked this file"). Run tests in Debug (`dotnet test -c Debug`). Run the
  migrator in Docker (`mcr.microsoft.com/dotnet/sdk:10.0`). CI on Linux runs Release. On 2026-10-18 it blocked the
  Debug test DLLs too: run `dotnet test` inside the sdk:10.0 container on a copy of the tree (no bin/obj/node_modules),
  with `/var/run/docker.sock` mounted and `TESTCONTAINERS_HOST_OVERRIDE=host.docker.internal` for the integration tests.
- **Stacked PRs close when their base branch is deleted.** `gh pr merge --delete-branch` on a PR that others are
  stacked on closes them (2026-10-18: #359 and #360). Retarget them to `main` before merging the base.
- **Stacked branches and squash merges:** after the lower PR is squashed, merging `main` into the upper branch conflicts
  in every file both touched. Check `git diff <lower PR's head> origin/main -- <files>`: when it is empty, `main` has
  nothing new there and the upper branch's version is right. A clean merge can still bring back a rule the upper branch
  removed: compare `git diff origin/main HEAD` with what the PR means to change.
- **A push to a draft PR skips CI**; marking it ready doesn't re-run it. Push an empty commit after "ready".
- **Git Bash path rewriting:** arguments like `/tempo/dev/...` or `origin/branch:.github/...` get rewritten into
  Windows paths. Prefix the command with `MSYS_NO_PATHCONV=1`.
- **`gh` missing from Git Bash PATH:** add `export PATH="$PATH:/c/Program Files/GitHub CLI"`.
- **Pushing workflow changes** needs a `gh` token with the `workflow` scope (`gh auth refresh -s workflow`).
- **Heredocs in Git Bash** sometimes collapse `\\` and `\n` inside inline Python. Write scripts to a file instead.
- **One Claude session per folder.** Two sessions in one checkout switch branches under each other. Use
  `git worktree add ../Tempo-<topic> -b <branch> origin/main` and remove the worktree after the merge.
- **SSO tokens expire** after a few hours; `aws sso login --profile tempo-mgmt` again, then re-export for CDK.
- **`packages.lock.json` is locked in CI** (#563, 2026-11-03): with `CI=true` the solution restore fails (NU1004) when a
  lock file no longer matches, so a package change commits its lock files. Every backend project restores for
  `linux-arm64` too (`RuntimeIdentifiers` in `backend/Directory.Build.props`; `Tempo.Api` also pins
  `PublishRuntimeIdentifier`, or the Web SDK adds the restoring machine's own runtime), so each backend lock holds a
  `net10.0/linux-arm64` section on every machine and the Lambda publish (`-r linux-arm64`) restores locked as well
  without touching the locks. Test projects stay RID-less. Refresh the locks after a package change with a plain
  `dotnet restore` and commit them.
- **`dotnet format --verify-no-changes` on Windows** (a CI gate since Q3): with `core.autocrlf=true` the checkout is
  CRLF while `.editorconfig` says `end_of_line = lf`, so it reports thousands of `ENDOFLINE` errors that CI never
  sees. Run it on LF sources in the sdk:10.0 container: copy the tree to `/src` inside the container, strip `\r`
  from `*.cs`, `*.csproj`, `*.props` and `.editorconfig`, then `dotnet restore` and `dotnet format Tempo.sln
  --verify-no-changes --no-restore`. Restoring inside the copy also keeps the lock files untouched.
- **Out of memory on a long-running machine** (Kris's, 2026-10-22 and 23): a session died at 21:50, and Claude Code
  stops idle background shells under memory pressure (a timed board check was killed twice). The causes were an
  ASUS screensaver that leaked about 6 GB (its process name ends in `.scr`, so `Get-Process -Name` without it finds
  nothing), Docker's VM holding about 8 GB for containers nobody used, and about 11 GB of kernel pool after eight
  days without a restart. Restart every few days, stop Docker when no container is needed (`docker desktop stop`),
  and never close another Claude session to free memory without asking: an idle one may be a Remote Control
  session in use.
- **Npgsql takes keyword strings, not URIs** (`Host=...;Username=...;Password=...`). Handed a `postgresql://` URI, it
  throws an `ArgumentException` that echoes the whole string, password included (2026-10-25, board #511). Build
  keyword strings, and mask the output of anything that holds one (`perf-big-db.mjs` does both).
- **`setup-dotnet` with a floating `10.0.x`** goes through aka.ms to `dotnetorigin.blob.core.windows.net`, which has
  answered 409 since 2026-10-25 ~19:00Z. An exact SDK version installs from `builds.dotnet.microsoft.com`. Locally,
  the Docker `mcr.microsoft.com/dotnet/sdk:10.0` image is unaffected.
