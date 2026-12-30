# Project settings

The `pipeline` skill holds the order of work. Here is what this project decides.

| Question | Here |
| --- | --- |
| Merge | By default show the checked result and evidence, set [`waiting` with a comment](issue-tracker.md) and stop before merging. An explicit merge request authorizes the checked change without another question |
| After the merge | Follow CI on `main` and stop there by default. [Installation, release and deployment](#release) each need an explicit request for the target ([decision](../decisions.md#scope)) |
| Delivery | Main: a task branch, then `git push origin HEAD:main` as a fast-forward |
| Workplace | A worktree `~/Worktrees/herdr-kit/<task>` from fresh `origin/main` |
| Checks | [One line](#checks) for every change, more for some places |
| CI | `Test`, 5–7 minutes: `test` on Linux and `native-windows`. macOS is tested only by you. Run the checks on this Mac before every push to `main`, a contributor's PR included. After the push, run `gh run list --workflow Test --branch main --event push --commit "$(git rev-parse HEAD)" --json databaseId -q '.[0].databaseId'`. Wait for an ID before running `gh run watch --exit-status <id>`. For changes to `mobile/`, `ru.js`, `choice.js` or [the Mobile workflow](../../.github/workflows/mobile.yml), repeat for `Mobile` using `--workflow Mobile` in the list command. |
| Verification | `verify-app` with [verify.md](verify.md) |
| Tests | [testing.md](testing.md) |
| Shared between sessions | The installed Herdr and herdr-kit, with `~/.config/herdr-app` and `~/.local/state/herdr-kit`, are the owner's and run all day, often with you inside: they change only by [installing](#release). The bench without a name of its own is one for all, and `up` throws away what runs there: take `BENCH=kit-<task>` |

## Checks

```sh
cargo build --release --locked && cargo test --release --locked && bun test tests/*.test.ts && bun tests/threads.ts && bun tests/acp.ts && bun tests/load.ts && bun tests/install.ts && shellcheck install.sh .github/pack.sh
```

No accounts and no network; two to five minutes once the engine is built. `bun` not found → `~/.bun/bin` is missing from `PATH`. The other rows of [docs/testing.md](../testing.md) by what you touched:

- `mobile/`, `ru.js`, `choice.js` → the row of the phone;
- the talk with the real agents (`claude.rs`, `codex.rs`, `src/acp/`) → the part of `live-*` that covers it: it spends the owner's limits, so once, at the end;
- `herdr/mods/kit/` → `herdr-app check herdr/mods/kit`; `bench/bench push` runs it too;
- `setup.rs`, `windows.rs`, `install.sh`, the table of keys → `gh workflow run windows.yml` after the push.

## Routes

Always full here, besides the common list:

- `install.sh`, `install.ps1`, `INSTALL.md`, `docs/windows.md` and their translations. People read these directly from `main`. The push publishes them immediately. If release is excluded, stop before pushing.
- `src/setup.rs`, `src/update.rs`: they write and delete files in a person's home;
- `src/relay.rs`, `src/proc.rs` and what decides when an engine or an agent stops: a mistake cuts off or repeats somebody's running work;
- what the engine keeps in its state folder and the window in `shared.json`: threads, queues, `src/acp/journal.rs`. Folders of older versions stay readable;
- what an agent may do without asking, the pairing and the keys of `mobile/`.

Contracts other programs rely on are here the commands and options of `kit` and `herdr-kitd`, “Tabs of other mods” in [architecture](../architecture.md#tabs-of-other-mods), the messages between the phone and a computer, the names of the files in a release.

## The owner decides also

- a change of what [docs/decisions.md](../decisions.md) says;
- a new dependency on an outside service;
- a change of the repository's settings;
- deleting anything in `~/.local/state/herdr-kit` or `~/.config/herdr-app`;
- which pull request of a contributor is taken up. Read its whole diff before anything of it runs on this Mac. It goes the full route, with every check run here on its branch merged with `main`, and is merged into `main` by hand like a task.

## Release

**Install** into the owner's Herdr when requested, with CI green. In your clean worktree at `origin/main`, run `./install.sh` and check for empty `errors` in `herdr-app status`. If installation would interrupt other agents, wait. `--now` needs the owner's yes. If your own Herdr chat blocks installation, leave the install command for the owner. Continue with a release only if requested. A branch the owner has agreed to try is installed the same way from its worktree. If rejected, `./install.sh` in a worktree at `origin/main` takes it back.

**Release**. Pushing `vX.Y.Z` runs `Release`, which tests on Linux and Windows, builds six archives and publishes them. The install line and the updates in the window take the latest one. A manual run on a branch publishes a prerelease for that channel.

1. What will change: `git log --oneline $(gh release view --json tagName -q .tagName)..origin/main`
2. Make a separate version commit on the documents route. If installation was also requested, do it first unless your own Herdr chat blocks it. Update `Cargo.toml`, run `cargo build --release` for `Cargo.lock`, and replace Unreleased with `## [X.Y.Z] - date` in `CHANGELOG.md` and `CHANGELOG.ru.md`, adding its link at the end. Fixes alone raise the last number, anything new the middle one.
3. With CI green: `git tag vX.Y.Z <commit> && git push origin vX.Y.Z`, then `gh run watch --exit-status $(gh run list --workflow Release --branch vX.Y.Z --json databaseId -q '.[0].databaseId')`. “Not acquired by Runner” means GitHub had no free Mac: `gh run rerun <id> --failed`. Until it is green nothing is published and the tag stays: the next release carries what it had. No Mac after the third try → tell the owner.
4. Check: `gh release view vX.Y.Z` lists six archives and `SHA256SUMS`, and the install line of the README puts that version on a clean Linux with Herdr: a bench by [verify.md](verify.md), then

   ```sh
   bench/bench sh 'herdr-kitd remove --all --now; curl -fsSL https://raw.githubusercontent.com/KirillSachkov/herdr-kit/main/install.sh | sh && herdr-kitd version'
   ```

5. Previous version back: `gh release edit v<previous> --latest` gives it to new installations. Whoever has updated keeps the new one until the next release or **Roll back** in Kit updates. A published version stays as it is; its mistake is fixed by the next one. A fault in `install.sh` needs a revert on `main` instead. The relay of the phone is updated on its server by hand: [docs/mobile.md](../mobile.md#troubleshooting-and-updates).

## Clean up

- Your bench: `BENCH=kit-<task> bench/bench down all`. Without `BENCH` it would take the common build cache.
- `bun tests/threads.ts` may leave an engine behind: `pkill -f "herdr-kit/<task>/target/release/herdr-kitd"`. The path keeps the installed one and other sessions out of it.
- From the main checkout: `git pull --ff-only`, `git worktree remove ~/Worktrees/herdr-kit/<task>`, `git branch -d <branch>`. The build folder, `.evidence/` and `bench/shots/` go with the worktree.
