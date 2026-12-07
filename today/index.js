// The Today page is all in the browser (client.js). What it reads, the core
// serves: the feed, reminders, capture, rooms, bookmarks and the journal are
// routes of @local/workbench (/api/workbench/*), which also feed the
// notifications, the apps and the command palette, so they keep working when
// this page is turned off.
export const name = 'today';
export function apply() {}
