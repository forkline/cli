# Forkline CLI changelog

User-facing changes to the Forkline command-line tool, newest first.

## 0.111.0 - 2026-12-28
### Fixed
- A runner you stop no longer has its task start again on another runner
### Improved
- `forkline runners stop` says before you confirm that any task the runner is working on is cancelled, and that stopping a Foreman's own runner stops the Foreman until you wake it

## 0.110.0 - 2026-12-28
### Improved
- For a routine without `timeoutMinutes`, `forkline routines run` and `forkline routines backtest` show runner time as an estimate that assumes 2 hours a run, not as a maximum

## 0.109.2 - 2026-12-28
No user-facing changes.

## 0.109.1 - 2026-12-28
### Fixed
- Version 0.109.0 was not published on npm: npm users get the OpenCode plugin and the other changes of 0.109.0 with this version

## 0.109.0 - 2026-12-28
### Added
- New OpenCode plugin `@forkline/opencode-plugin`: type `/cloud <task>` in OpenCode 2.4.5 or newer to continue your work on a Forkline runner, and get the result back in the same session
- In the terminal, OpenCode's sidebar lists the unfinished tasks you started from OpenCode for the repository
- The agent in OpenCode can hand work over with the `forkline_cloud` tool, and you see the task and decide whether it starts
- `forkline setup` offers to add the plugin to OpenCode 2
- `forkline cloud show` prints how a task stands and what it answered, without fetching or changing anything
- Name a task started from this computer by the first 8 characters of its id in `forkline cloud open`, `send`, `pull` and `show`
- `forkline cloud --include-local --expect-snapshot` sends your local work only if it has not changed since an earlier `--json` run
- `--json` output of `forkline cloud` has new fields for scripts, such as whether a fix in the browser can be waited for and what a task was asked
### Fixed
- A repository you removed from Forkline is offered for restoring in `forkline setup` and `forkline cloud`, instead of waiting for access
- `forkline repo restore owner/name` works for removed repositories
- `forkline cloud pull` lists the two ways to check out a branch as separate choices
- `forkline cloud pull` says when it fast-forwarded the branch you have checked out, and with `--switch` that it switched

## 0.108.0 - 2026-12-28
### Added
- `forkline cloud` sends the work in your checkout to a runner and starts a task on it, asking before it pushes your local work
- `forkline cloud list`, `open`, `send` and `pull` follow the tasks you started from this computer, continue them and fetch their branch
- Connect gitlab.com or codeberg.org from the terminal with an access token, in `forkline setup` and `forkline cloud`
- `forkline cloud` offers to create a private repository for a checkout without a remote, with `gh`, `glab` or `fj`
- `forkline runner view` and `--json` output show whether a run reads a pull request from a fork
### Fixed
- Questions no longer take an Enter that was typed before they were shown, and a yes or no needs its own Enter
- Ctrl-C while typing a hidden key or token turns the terminal's echo back on
### Improved
- `forkline setup` without a terminal no longer waits for a browser: it exits with code 12 and prints the reason and the link
- Enter alone is now no when asked to activate or restore a repository, or to copy an OpenCode setup
- The command line no longer follows a redirect to another server, so `--api-url` needs the final address

## 0.107.1 - 2026-12-27
No user-facing changes.

## 0.107.0 - 2026-12-27
### Added
- `forkline knowledge list-effective` shows whether each shared knowledge source can be used, in a new `STATUS` column and a `status` JSON field
- A runner's details list the shared knowledge sources it started without, and why

## 0.106.1 - 2026-12-27
No user-facing changes.

## 0.106.0 - 2026-12-26
### Added
- `forkline runner triggers` shows when a task's comment is not posted yet, and why one was not posted
### Improved
- `forkline routines tasks` shows `not yet` for a finished task whose comment is still waiting to be posted

## 0.105.2 - 2026-12-26
No user-facing changes.

## 0.105.1 - 2026-12-26
No user-facing changes.

## 0.105.0 - 2026-12-26
### Added
- Keep your PC reachable after a restart with `forkline remote service install`, on Linux and macOS (macOS is not yet tested on real Macs)
- Publish routines that start from Linear events, and see which Linear team or repository keeps one from receiving them
### Fixed
- A busy PC stays online while OpenCode is slow to respond
- A sign-in that cannot be saved keeps the one you had before

## 0.104.0 - 2026-12-24
### Fixed
- An unknown profile or a config file that does not load is now an error, with exit code 2, instead of silently using production
- A stored token is only sent to the server it was issued for, and you may be asked to sign in again
- `--config` now also selects the file that is written, not only the one that is read

## 0.103.0 - 2026-12-24
No user-facing changes.

## 0.102.0 - 2026-12-23
No user-facing changes.

## 0.101.1 - 2026-12-23
No user-facing changes.

## 0.101.0 - 2026-12-22
No user-facing changes.

## 0.100.0 - 2026-12-21
No user-facing changes.

## 0.99.0 - 2026-12-21
No user-facing changes.

## 0.98.1 - 2026-12-20
No user-facing changes.

## 0.98.0 - 2026-12-19
No user-facing changes.

## 0.97.1 - 2026-12-19
### Added
- Add organizations (alpha)
### Fixed
- Accept ci.succeeded, task.completed, task.failed and task.cancelled in routine events

## 0.97.0 - 2026-12-19
No user-facing changes.

## 0.96.0 - 2026-12-18
No user-facing changes.

## 0.95.0 - 2026-12-18
No user-facing changes.

## 0.94.2 - 2026-12-17
### Improved
- Check repository secret names before saving, with a clear message about the allowed format

## 0.94.1 - 2026-12-17
No user-facing changes.

## 0.94.0 - 2026-12-17
No user-facing changes.

## 0.93.0 - 2026-12-17
### Added
- Sync Claude Agent provider logins

## 0.92.2 - 2026-12-15
No user-facing changes.

## 0.92.1 - 2026-12-15
No user-facing changes.

## 0.92.0 - 2026-12-15
### Fixed
- Importing credentials from OpenCode no longer fails when Forkline already holds a newer sign-in

## 0.91.0 - 2026-12-13
### Added
- See what a routine did with `forkline routines tasks` (its tasks and what each posted) and `forkline routines stats` (counts and totals per revision, day or week)

## 0.90.1 - 2026-12-12
No user-facing changes.

## 0.90.0 - 2026-12-11
### Added
- Follow what happens to your tasks and runners with `forkline events`, and run a command for each new event with `forkline events watch`
- Trigger a routine when a task completes, fails or is cancelled
- Let a routine delegate with a `foreman` block: its run starts worker tasks and is woken as each one ends
### Improved
- A run that arrives while another on the same pull request or issue is busy joins its next turn instead of replacing it, so `onConflict: replace` is gone from routine specs and `merge` is the default there
- `forkline routines push` reports validation warnings with the file and line, not only blocking issues
- Update dependencies with security fixes

## 0.89.0 - 2026-12-09
No user-facing changes.

## 0.88.0 - 2026-12-09
### Added
- Run `forkline remote --foreground` to serve a registered machine under a service manager such as a systemd user unit

## 0.87.0 - 2026-12-07
No user-facing changes.

## 0.86.1 - 2026-12-07
No user-facing changes.

## 0.86.0 - 2026-12-07
### Fixed
- Read an OpenCode 1.x provider's `api` address as its base URL when `options.baseURL` is empty, in `forkline setup` and `forkline import opencode`
- Stop with an "update forkline" message, instead of importing nothing, when `opencode auth export` prints credentials in a layout forkline does not know
- Leave out OpenCode credential entries that carry no key or token
- Keep `forkline remote` working with the renamed sign-in settings of the Forkline service
### Improved
- Keep a model already chosen on Forkline unless you tick it, instead of replacing it, in `forkline setup` and `forkline import opencode`
- Skip the wait for a repository that is already active when you run `forkline setup` again

## 0.85.0 - 2026-12-06
### Added
- Set up Forkline from your machine with `forkline setup`: your OpenCode credentials, models and providers, the git forge and the current repository
- Connect MCP servers that have no OAuth sign-in with an API key, custom headers or no authentication
- Replace or test the stored key of an MCP connection with `forkline mcp connections set-secret` and `forkline mcp connections test`

## 0.84.0 - 2026-12-06
### Added
- Grant an MCP connection to all repositories or to a rule of name patterns with `forkline mcp bind`
- See which repositories an MCP connection reaches, and which are held back or skipped, with `forkline mcp access`
- Allow or hold back a rule-granted MCP binding on repositories that anyone can trigger
### Improved
- Confirm before a custom MCP URL sends you to another domain's sign-in service

## 0.83.0 - 2026-12-05
No user-facing changes.

## 0.82.0 - 2026-12-05
No user-facing changes.

## 0.81.0 - 2026-12-05
### Added
- Manage saved OAuth clients with `forkline mcp clients`
- Connect MCP servers whose sign-in service supports neither client ID metadata documents nor dynamic client registration with `forkline mcp connect --client-id`, `--issuer`, `--use-saved-client` and `--automatic`

## 0.80.0 - 2026-12-05
No user-facing changes.

## 0.79.0 - 2026-12-05
No user-facing changes.

## 0.78.1 - 2026-12-05
No user-facing changes.

## 0.78.0 - 2026-12-04
No user-facing changes.

## 0.77.1 - 2026-12-04
No user-facing changes.

## 0.77.0 - 2026-12-04
No user-facing changes.

## 0.76.1 - 2026-12-03
No user-facing changes.

## 0.76.0 - 2026-12-03
No user-facing changes.

## 0.75.0 - 2026-12-03
### Added
- Sort `forkline repositories list` by when you last started a runner with `--sort last_runner`
