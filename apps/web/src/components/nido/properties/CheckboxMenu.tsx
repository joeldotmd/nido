import { Checkbox, UiIcon } from "@nido/ui";
import { useRef } from "react";
import { cn } from "@/lib/utils";
import { couldnt, saving } from "../collection/field-sentences";
import { ignoreHeldEnter } from "../collection/held-enter";
import type { SaveResult } from "../collection/use-item-saves";
import { ValueTip } from "../collection/ValueTip";
import { useValueMenu } from "./use-value-menu";
import { ValuePanel } from "./ValuePanel";

const CHOICES = [
  { checked: true, label: "Checked" },
  { checked: false, label: "Not checked" },
];

/** A checkbox and its name. A click opens a menu that checks it or not, which closes it. */
export function CheckboxMenu({
  label,
  checked: saved,
  tip,
  className,
  onSave,
}: {
  label: string;
  /** Null when the page doesn't have it. */
  checked: boolean | null;
  tip: string;
  className: string;
  onSave(checked: boolean): Promise<SaveResult>;
}) {
  const menu = useValueMenu<boolean, boolean | null>({
    failed: couldnt(saving(label)),
    value: saved,
  });
  const first = useRef<HTMLButtonElement>(null);
  const checked = menu.sent ? menu.sent.value : saved;
  return (
    <>
      <ValueTip tip={tip} open={menu.open}>
        <button
          ref={menu.button}
          type="button"
          aria-label={`${label}: ${checked ? "Checked" : "Not checked"}`}
          aria-haspopup="dialog"
          aria-expanded={menu.open}
          className={cn(
            className,
            menu.open && "ring-ring ring-(length:--focus-ring-width) ring-inset",
          )}
          onKeyDown={ignoreHeldEnter}
          onClick={menu.toggle}
        >
          <Drawn checked={checked === true} />
          <span className="truncate">{label}</span>
        </button>
      </ValueTip>
      {menu.open ? (
        <ValuePanel
          anchor={menu.button}
          leaving={menu.leaving}
          label={label}
          named
          initialFocus={first}
          className="w-52 p-(--menu-padding)"
          onClose={menu.close}
        >
          {CHOICES.map((choice) => (
            <button
              key={choice.label}
              ref={choice.checked === (checked === true) ? first : undefined}
              type="button"
              aria-current={choice.checked === (checked === true) || undefined}
              className="text-menu rounded-menu-item hover:bg-accent focus-visible:bg-accent flex min-h-9 w-full items-center gap-2.5 px-3 text-left outline-none max-sm:min-h-11"
              onKeyDown={ignoreHeldEnter}
              onClick={() => {
                menu.close(false);
                if (choice.checked !== checked) menu.send(choice.checked, onSave(choice.checked));
              }}
            >
              <Drawn checked={choice.checked} />
              {choice.label}
              {choice.checked === (checked === true) ? (
                <UiIcon icon="ui.menu.checked" className="ml-auto" />
              ) : null}
            </button>
          ))}
        </ValuePanel>
      ) : null}
    </>
  );
}

/** Only a picture: the button around it is what's pressed. */
function Drawn({ checked }: { checked: boolean }) {
  return (
    <Checkbox checked={checked} tabIndex={-1} aria-hidden="true" className="pointer-events-none" />
  );
}
