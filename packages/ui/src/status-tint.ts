/**
 * How much of a status color's text color a button on that color takes while hovered and while
 * pressed, in percent, mixed in sRGB. `surface-contrast.test.ts` reads these, so a stronger tint
 * that loses contrast fails it.
 */
export const STATUS_BUTTON_TINT = { hover: 10, pressed: 16 } as const;
