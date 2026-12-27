import { Button } from "@nido/ui";

/**
 * Explain how to move a view into the empty panel. On phones, offer to restore both panels.
 */
export function EmptyPanel({ onRestore }: { onRestore?(): void }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col items-center justify-center overflow-y-auto px-(--panel-padding-x) py-6 text-center">
      <h2 className="text-ui-base font-semibold">This panel is empty</h2>
      {onRestore ? (
        <Button variant="outline" className="mt-3" onClick={onRestore}>
          Restore default views
        </Button>
      ) : (
        <p className="text-ui-sm text-muted-foreground mt-2 max-w-64 text-balance">
          To bring a view here, open its icon menu in the other panel&apos;s activity bar and choose
          “Move to…”.
        </p>
      )}
    </div>
  );
}
