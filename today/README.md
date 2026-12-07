# Today

`@local/today` is the Today page of the sidebar (panel `workbench`): the day,
the inbox, capture, context, rooms and links, bookmarks, reminders, templates
and the journal. It is only the page: everything it reads and changes is served
by the core's `@local/workbench` bundle (`/api/workbench/*`), which also builds
the notification feed, the command palette, the chat menu rows (Download as
Markdown, Remind me), drafts and bookmarks on answers. Turning Today off hides
the page and its sidebar row; notifications, reminders and the apps go on.
