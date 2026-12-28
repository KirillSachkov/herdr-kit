# Workspaces preview on macOS

English · [Русский](workspaces.ru.md)

## A local trial

Use a disposable profile, a separate session host, test repositories and a Codex configuration with no external tools. Build the matching engine with `cargo build --release --locked` and check the window with `herdr-app check herdr/mods/kit`. For a separate Snow copy follow [Snow and Dot](snow.md).

In a new chat, open the project menu and choose **New workspace…**. Give it a name, enter a primary checkout and up to two other folders, or choose them on disk. An empty alias uses the folder name. The first two rows allow writing by default. The third starts read-only. Review the choices, add shared instructions and press **Create workspace** or Enter. Choose Codex and an explicit mode. Pick an ordinary project to leave the workspace.

## Scope

The engine stores versioned definitions in `workspaces.json` beside the chats. Each chat keeps the ID and revision alongside the usual paths. Directories must be separate and available. Preparing a new agent ahead of time is disabled for workspace drafts. A workspace does not change the list of added or hidden projects.

The Codex adapter requests a named profile, checks the returned permissions before sending and supplies the resource map on start and resume. Plan is read-only. Edits allows writes only to the selected writable roots in the tested shell sandbox. Requests for more access are declined. Codex can still read outside these folders. The preview does not confine independent terminals, external services, user file operations or other processes. Use only trusted disposable data.

Ask, full access, an implicit mode, disabled resources, linked worktrees, other adapters, copying, switching agents, resuming in a terminal, transfers and delegation are unavailable for these chats. Files and Changes still follow the primary folder. The workspace definition cannot yet be edited. Start another chat to change the mode or use a different group. Old messages remain in the earlier session. Keep a backup of the entire test profile before changing versions. An earlier engine does not enforce the new metadata, so never open these chats under an older build.
