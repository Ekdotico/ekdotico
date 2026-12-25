// The identifiers of the places the page of a document makes and the editor fills: the page is a server
// component and holds no connection, the editor holds it; neither imports the other, so both name them here.

// The row of the people present, in the header of the document (./people-row.tsx).
export const PEOPLE_SLOT = 'people-present';

// The "Table of contents" menu, first in the row under the title, where the box has no room or is folded
// (./contents.tsx).
export const CONTENTS_SLOT = 'contents-slot';

// The button that opens find and replace, in the row under the title (./find-bar.tsx).
export const FIND_SLOT = 'find-slot';

// The button that opens the inspector's dialog under 1100px, last in the same row (./inspector.tsx).
export const INSPECTOR_SLOT = 'inspector-slot';

// What the export says, between the title and the row under it (./export-draft.tsx).
export const EXPORT_SAYS = 'export-says';

// The status line at the foot of the window (D646), and its two places: the counts, then the status of the
// connection. It follows the people in the Tab order.
export const STATUS_LINE = 'status-line';
export const COUNTS_SLOT = 'document-counts';
export const STATUS_SLOT = 'sync-status';

// An empty box after the document, as high as the line, so that the end of the text can be scrolled clear of it.
export const STATUS_ROOM = 'status-room';
