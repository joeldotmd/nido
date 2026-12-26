// Labels for the sidebar row buttons and their settings. The settings'
// titles, descriptions and choices are in Core's settings tables (`SETTING_TEXT`,
// `SETTING_CHOICES`). The "+" tooltip and its menu's rows are the New group's own labels.

/** The "⋯" tooltip, as on Contents cards and the Page bar. */
export const MORE_ACTIONS = "More actions";

/** The "⋯" name, for screen readers, as on Contents cards. */
export const moreActionsFor = (name: string) => `More actions for ${name}`;

/** The "+" name, for screen readers: its tooltip, such as "New page", and where. */
export const plusName = (action: string, name: string) => `${action} in ${name}`;

/** The "+" menu's two group headings. */
export const CREATE_HEADING = "Create";
export const UPLOAD_HEADING = "Upload";

/** The title and shared description for the three menus under General. */
export const SETTINGS_SECTION = "New items";
export const SETTINGS_HELP = 'What the "+" button on a page, folder, or project creates.';
