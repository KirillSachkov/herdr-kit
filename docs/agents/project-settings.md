# Project settings

The `pipeline` skill holds the order of work. Here is what this project decides.

| Question | Here |
| --- | --- |
| Merge | Waits for the owner's «вливай» |
| After the merge | [Release](#release) at once |
| Delivery | Main: a task branch, then `git push origin HEAD:main` as a fast-forward. The work goes on with [installing and releasing](#release) |
| Workplace | A worktree `~/Worktrees/herdr-kit/<task>` from fresh `origin/main` |
| Checks | [One line](#checks) for every change, more for some places |
| CI | `Test`, 5–7 minutes: `test` on Linux and `native-windows`. macOS is tested only by you: run the checks on this Mac before every push to `main`, a contributor's PR included. `Mobile` runs when `mobile/`, `ru.js` or `choice.js` changes. Follow it: `gh run watch --exit-status $(gh run list --workflow Test --commit $(git rev-parse HEAD) --json databaseId -q '.[0].databaseId')` |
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

- `install.sh`, `install.ps1`, `INSTALL.md`, `docs/windows.md`: people and their agents read them from `main`, so the push is their release;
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

Installing and releasing by the section below need no question.

## Release

A change that people will notice is done when it is released. It is released once at the end of the assignment, for all its commits, under the permission to merge ([decision](../decisions.md#scope)). A change nobody will notice ends on `main`.

**Install** into the owner's Herdr first, with CI green: in your worktree, clean and at `origin/main`, `./install.sh`, then `herdr-app status` has empty `errors`. It refuses when it would cut off agents at work: wait for them; `--now` needs the owner's yes. The busy one is you when you run in a chat of Herdr → go on with the release and end the report with the install command for the owner. A branch the owner has agreed to try is installed the same way from its worktree; turned down → `./install.sh` in a worktree at `origin/main` takes it back.

**Release**: a tag `vX.Y.Z` runs `Release`, which tests on Linux and Windows, builds six archives and publishes them. The install line and the updates in the window take the latest one.

1. What will change: `git log --oneline $(gh release view --json tagName -q .tagName)..origin/main`
2. The commit of the version: `Cargo.toml`, `cargo build --release` for `Cargo.lock`, and in `CHANGELOG.md` and `CHANGELOG.ru.md` Unreleased becomes `## [X.Y.Z] - date` with its link at the end. Fixes alone raise the last number, anything new the middle one. It is a commit of its own after the installation, or without it when the busy one is you, on the documents route.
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
