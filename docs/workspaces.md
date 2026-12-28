# Workspaces preview on macOS

English · [Русский](workspaces.ru.md)

## Try a workspace

Use a disposable profile with separate app and engine homes, sockets and test repositories. Use a separate Codex configuration without external tools. Build the matching engine with `cargo build --release --locked` and check the window with `herdr-app check herdr/mods/kit`. For a separate Snow copy follow [Snow and Dot](snow.md).

Press **+** next to **Workspaces**. Name the group and enter the primary checkout in the first row. Add the other folders, files and documents under **Resources**. Empty aliases use the last part of the path. Use **↑** to move a writable folder into the first position. The first two empty rows initially allow edits. Review every resource in **Permissions**. Shared instructions apply to the group. Documents are data. Add only trusted material.

Press **+** on the group to start a Codex chat. Choose Edits or Plan explicitly. The menu beside the project can exclude optional resources for that draft. Type `@bot/shared.txt` to search by alias. In Files and Changes choose the checkout above the tree or diff. The terminal button cycles through folders. Each repository keeps its own branch and index. An independent terminal and other applications have their own permissions.

## Changes and recovery

Use **…** to edit the group, pin or archive it, reconnect a folder, review threads or remove the definition. Saving stops affected turns and unloads the old sessions. Start a new chat to use the updated revision. Earlier messages and files stay on disk. A new chat does not inherit the earlier conversation. Transferring to another Codex chat in the same workspace can carry a brief, a snapshot ending at the selected message, or a child task. These actions send context to the agent.

The engine stores definitions in versioned, atomically replaced `workspaces.json` beside the chat metadata. Existing projects and chats need no conversion. Back up the entire stopped test profile before changing versions. Use a fresh profile for an earlier engine. It would ignore workspace permissions. Restore only a matching engine and profile together.

## Limits

Use separate, available directories and a writable primary checkout. Files and documents are read-only. Codex CLI 0.180.0 was tested on macOS. The adapter requests a minimal filesystem profile plus the selected paths and the Codex executable. Shell writes to additional folders require explicit permission. Plan is read-only. Workspace drafts skip speculative startup. The engine rejects unknown or incompatible permission profiles. The map is applied at session start and resume. Already disclosed information remains in the original transcript.

The preview blocks nested roots, linked worktrees, workspace worktree creation, implicit access, Ask, Full, terminal continuation of an agent session and unsupported agents. Choose a separate ordinary project to work outside this scope. The sandbox does not restrict other applications. No isolation guarantee covers system paths, external tools or existing background processes outside Codex. PDF and DOCX previews do not guarantee an agent can extract text. That depends on a compatible reader within its sandbox.
