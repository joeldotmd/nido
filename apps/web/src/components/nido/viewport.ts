/** The centered column, without its top and bottom space. */
export const columnClass = "mx-auto w-full max-w-[1120px] px-10 max-md:px-6";

/** The centered column of a workspace view that isn't a page, a file or a folder. */
export const viewportClass = `${columnClass} pt-10 pb-10`;

/**
 * The column Page, Contents, Collection and Source share, so content stays in place between them.
 * With a mouse, from 768 px wide, its sides have room for the "+" and handle beside a page's blocks.
 * The extra width keeps the content as wide as other views'.
 */
export const pageViewportClass = `${viewportClass} md:not-pointer-coarse:max-w-[1152px] md:not-pointer-coarse:px-14`;
