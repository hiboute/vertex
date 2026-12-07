# project-settings

The Claude app's Project settings dialog for a harness project, opened from the gear in the
project chat's header (web), the gear of the project screen (iPhone, iPad, Mac), or
`window.__vxProjectSettings(projectId, tab)`.

- **General**: name and icon, "What do you want to work on?" (the project description, 8,000
  characters), the coordinator's model ("Use default"), the threads' model and effort, continue
  threads when usage limits reset, archive, delete.
- **Memory**: project instructions (16,000 characters); auto memory: MEMORY.md (the pinned
  memories, read by every thread, "Over limit" past 8 notes or 9,000 characters) and the other
  memories as files, each with a detail view; export (Markdown or the harness JSON package) and
  import (Markdown: our export, a Claude memory folder's files, or notes; JSON: the package, its
  memories wait for review); "Tell the coordinator what to change or remove" goes to the
  project chat.
- **Environment**: the cloud environment (project-memory `environmentId`; Edit opens the
  environments dialog), repositories in every thread, your computer (Vertex for Mac runners) and
  the folders threads may use there.
- **Usage**: threads done, pull requests, code changes (GitHub, through git-pr-status), artifacts,
  files; tokens of the project chat, threads and recurring runs (gate
  `/__harness/api/usage/sessions`, cache write counted since 6 Dec 2026); recurring tasks
  (automations with this `projectId`) with their switch; threads by tokens.
- **Advanced**: pause, restart the coordinator (project-threads `coordinator.restart`), debug
  access for another project.

Settings this bundle keeps (project-threads reads them through the `projectSettings` service):
`coordinatorModel`, `threadModel` (`{provider, model}` or null), `threadEffort`,
`continueOnReset`, `paused`, `repos`, `computer {on, folders}`, `debugAccess`. State:
`$DSH_HOME/project-settings/state.json`. Routes: see index.js.
