# Release

Check the release target and After the merge setting against the assignment. Use the project's release commands only for an authorized release. If the target is ambiguous, clarify it first. Another session is releasing → wait and check whether it delivered your commit before starting another release.

1. **Choose** the newest commit of the main branch that contains yours and has passed its checks. It carries every commit since the last release: name them in the report. One of them has an Issue whose release waits → ask first. A red night run touches this area → explain it first.
2. **See what it will change** in stored data, every line a release script stops at. People's data is removed, renamed or overwritten and the owner did not know, or you cannot tell → set `waiting` and ask. The data stays whole, as with a lifted constraint → pass the script's key yourself and report what was lifted and whether the previous version works without it.
3. **Release.** Look first at what already fails there: that is not this release's fault.
4. **Check** the version and the changed place where people use it. Real accounts and payments are the owner's.
5. **Something broke** → bring the previous version back once, by the settings, reopen the Issue, mend it as a new round and report. The release changed stored data or lifted a constraint → ask before that: the program returns, the data does not.
