import { Alert, AlertDescription, Button, Tooltip, TooltipContent, TooltipTrigger } from "@nido/ui";
import type { SettingsSaveBlock } from "@/settings/settings-status";
import { InlineCodeText } from "@/components/nido/InlineCodeText";

/**
 * Why nothing can be saved (`block`, shown once by `SettingsBlockBanner`), or why one control's
 * last save failed (`error`, shown next to that control). `id` names the message text, for the
 * controls' `aria-describedby`.
 */
export function SettingsMessage({
  id,
  block = null,
  error = null,
}: {
  id: string;
  block?: SettingsSaveBlock | null;
  error?: string | null;
}) {
  const message = block?.reason ?? error;
  if (!message) return null;
  return (
    <Alert variant="destructive">
      <AlertDescription className="flex flex-wrap items-center gap-3">
        <p id={id}>
          <InlineCodeText message={message} />
        </p>
        {block?.brokenFile && (
          <Tooltip>
            <TooltipTrigger asChild>
              {/* A disabled button can't take focus or hover, so its wrapper carries the tooltip. */}
              <span
                tabIndex={0}
                className="rounded-control focus-visible:ring-ring outline-none focus-visible:ring-(length:--focus-ring-width)"
              >
                <Button variant="outline" size="sm" disabled>
                  Open settings.json
                </Button>
              </span>
            </TooltipTrigger>
            <TooltipContent>Available once Nido can edit files</TooltipContent>
          </Tooltip>
        )}
      </AlertDescription>
    </Alert>
  );
}
