/**
 * Centering would move the buttons up by half the height of the error line and its gap.
 * Shift the dialog down by that much without a transition so the buttons stay put.
 */
export const KEEP_BUTTONS_IN_PLACE =
  "transition-none has-[[data-dialog-error]]:mt-[calc((var(--dialog-footer-gap)+1.25rem)/2)]";

export function DialogError({ message, className = "" }: { message: string; className?: string }) {
  return (
    <p
      role="alert"
      data-dialog-error
      className={`text-ui-sm text-destructive-text h-5 text-center leading-5 ${className}`}
    >
      {message}
    </p>
  );
}
