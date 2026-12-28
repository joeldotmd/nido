import {
  Button,
  cn,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
  UiIcon,
} from "@nido/ui";
import { useRef, useState } from "react";
import { riskyModeWarning } from "../client/modes";
import type { AgentMode } from "../contract";
import { MenuSheet } from "./MenuSheet";

function ModeWords({ mode }: { mode: AgentMode }) {
  return (
    <span className="flex min-w-0 flex-col">
      <span className="truncate font-medium">{mode.name}</span>
      {mode.description ? (
        <span className="text-menu-sm text-muted-foreground">{mode.description}</span>
      ) : null}
    </span>
  );
}

/**
 * Hide the button until the agent reports its modes. Ask before switching to a risky
 * mode unless the user has already approved risky modes for this chat.
 */
export function ModeMenu({
  modes,
  mode,
  allowed,
  onChange,
  shortcut,
  phone = false,
  afterClose,
}: {
  modes: readonly AgentMode[];
  /** The current mode, or null when it isn't known. */
  mode: AgentMode | null;
  /** Whether the user has approved risky modes for this chat. */
  allowed: boolean;
  /** `allow` is true when the user just approved risky modes. */
  onChange(mode: AgentMode, allow: boolean): void;
  /** Shortcut for cycling through modes, shown in the desktop menu. */
  shortcut?: string;
  /** On phones, open a sheet from the bottom of the screen. */
  phone?: boolean;
  /** Restore focus to the message field on desktop. On phones, focus returns to the button. */
  afterClose?(): void;
}) {
  const buttonRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [asking, setAsking] = useState(false);
  // The dialog keeps its title while it closes.
  const [asked, setAsked] = useState<AgentMode | null>(null);
  // Let the dialog take focus before the menu finishes closing.
  const opensDialog = useRef(false);
  if (modes.length === 0) return null;

  const pick = (id: string) => {
    const picked = modes.find((each) => each.id === id);
    setOpen(false);
    if (!picked || picked.id === mode?.id) return;
    if (picked.risky && !allowed) {
      opensDialog.current = true;
      setAsked(picked);
      setAsking(true);
      return;
    }
    onChange(picked, false);
  };
  const focusNext = () => {
    if (phone || !afterClose) buttonRef.current?.focus();
    else afterClose();
  };
  const onMenuClosed = (event: Event) => {
    event.preventDefault();
    if (opensDialog.current) {
      opensDialog.current = false;
      return;
    }
    // Leave focus on any control the user clicked to dismiss the menu.
    const focused = document.activeElement;
    const elsewhere =
      focused !== null &&
      focused !== document.body &&
      focused.closest("[role='menu'], [role='dialog']") === null &&
      focused !== buttonRef.current;
    if (!elsewhere) focusNext();
  };

  const button = (
    <Button
      ref={buttonRef}
      variant="ghost"
      className={cn(
        "max-w-56 min-w-0 shrink rounded-full max-sm:size-(--control-height) max-sm:shrink-0 max-sm:p-0",
        mode?.risky
          ? "bg-status-warning text-status-warning-foreground hover:bg-status-warning/80 hover:text-status-warning-foreground dark:hover:bg-status-warning/80 aria-expanded:bg-status-warning/80 aria-expanded:text-status-warning-foreground"
          : "bg-foreground/8 hover:bg-foreground/12 dark:hover:bg-foreground/12 aria-expanded:bg-foreground/12",
      )}
      aria-label={mode ? `Mode, ${mode.name}` : "Mode"}
      {...(phone
        ? {
            "aria-haspopup": "dialog" as const,
            "aria-expanded": open,
            onClick: () => setOpen(true),
          }
        : {})}
    >
      <UiIcon icon={mode?.risky ? "ui.chats.mode.risky" : "ui.chats.mode"} />
      <span className="truncate max-sm:hidden">{mode?.name ?? "Mode"}</span>
    </Button>
  );
  return (
    <>
      {phone ? (
        <>
          {button}
          <MenuSheet
            open={open}
            onOpenChange={setOpen}
            onCloseAutoFocus={onMenuClosed}
            title="Mode"
            titleClassName="text-menu-sm text-muted-foreground px-2 pt-3 pb-1.5 font-normal"
          >
            {modes.map((each) => (
              <button
                key={each.id}
                type="button"
                aria-pressed={each.id === mode?.id}
                onClick={() => pick(each.id)}
                className="text-menu rounded-menu-item hover:bg-accent hover:text-accent-foreground focus-visible:ring-ring flex min-h-11 w-full items-center gap-2 px-2 py-2 text-left outline-none focus-visible:ring-(length:--focus-ring-width) focus-visible:ring-inset"
              >
                <ModeWords mode={each} />
                {each.id === mode?.id ? (
                  <UiIcon icon="ui.menu.checked" className="ml-auto size-4 shrink-0" />
                ) : null}
              </button>
            ))}
          </MenuSheet>
        </>
      ) : (
        <DropdownMenu modal={false} open={open} onOpenChange={setOpen}>
          <DropdownMenuTrigger asChild>{button}</DropdownMenuTrigger>
          <DropdownMenuContent
            side="top"
            align="start"
            className="w-[296px]"
            aria-label="Mode"
            onCloseAutoFocus={onMenuClosed}
          >
            <DropdownMenuLabel className="flex items-center justify-between">
              <span>Mode</span>
              {shortcut ? <span>{shortcut}</span> : null}
            </DropdownMenuLabel>
            <DropdownMenuRadioGroup value={mode?.id ?? ""} onValueChange={pick}>
              {modes.map((each) => (
                <DropdownMenuRadioItem key={each.id} value={each.id} indicator="check">
                  <ModeWords mode={each} />
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      <Dialog open={asking} onOpenChange={setAsking}>
        <DialogContent
          showCloseButton={false}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            focusNext();
          }}
        >
          <DialogHeader>
            <DialogTitle>{asked?.name}</DialogTitle>
            <DialogDescription>{riskyModeWarning}</DialogDescription>
          </DialogHeader>
          {/* On desktop, place Cancel to the left of Allow access. */}
          <DialogFooter className="sm:flex-row-reverse sm:justify-start">
            <Button
              onClick={() => {
                setAsking(false);
                if (asked) onChange(asked, true);
              }}
            >
              Allow access
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
