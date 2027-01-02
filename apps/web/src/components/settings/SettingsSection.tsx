import { useId, useState } from "react";
import { Collapsible, CollapsibleContent, CollapsibleTrigger, UiIcon } from "@nido/ui";
import { cn } from "@/lib/utils";
import type { SettingsBlock, SettingsSection as Section } from "./settings-categories";
import { ConnectedAppRows } from "./connected-apps/ConnectedAppRows";
import { DeviceRows } from "./devices/DeviceRows";
import { DictationSettings } from "./DictationSettings";
import { LayoutSetting } from "./LayoutSetting";
import { GlassTransparencySetting } from "./GlassTransparencySetting";
import { NumberSetting } from "./NumberSetting";
import { OpeningZoomSetting } from "./OpeningZoomSetting";
import { PatternListSetting } from "./PatternListSetting";
import { PreviewControlsSetting } from "./PreviewControlsSetting";
import { SimpleSetting } from "./SimpleSetting";
import { SortOrderSetting } from "./SortOrderSetting";
import { StyleTemplateSetting } from "./StyleTemplateSetting";
import { SwitchSetting } from "./SwitchSetting";
import { TrashRetentionSetting } from "./TrashRetentionSetting";
import { SectionDescriptionIdContext } from "./section-description-context";

type Subsection = Extract<SettingsBlock, { kind: "subsection" }>;

/** A collapsible subsection starts collapsed, and its content unmounts while closed. */
function SettingsSubsection({ block, nested }: { block: Subsection; nested: boolean }) {
  const headingId = useId();
  const [open, setOpen] = useState(false);
  const description = block.description && (
    <p className="nido-settings-description">{block.description}</p>
  );
  const content = (
    <>
      {block.Content && <block.Content labelledBy={headingId} />}
      {block.blocks && (
        <div className="pl-6">
          <SettingsBlocks blocks={block.blocks} />
        </div>
      )}
    </>
  );

  if (!block.collapsible) {
    return (
      <section aria-labelledby={headingId} className={cn("space-y-1 py-3", nested && "pl-6")}>
        <h6 id={headingId} className="nido-settings-row-title">
          {block.heading}
        </h6>
        {description}
        {content}
      </section>
    );
  }

  return (
    <Collapsible asChild open={open} onOpenChange={setOpen}>
      <section aria-labelledby={headingId} className={cn("space-y-1 py-3", nested && "pl-6")}>
        <h6 className="nido-settings-row-title">
          <CollapsibleTrigger
            id={headingId}
            className="rounded-control focus-visible:ring-ring -ml-(--section-toggle-padding-x) inline-flex items-center gap-(--section-toggle-gap) px-(--section-toggle-padding-x) outline-none focus-visible:ring-(length:--focus-ring-width)"
          >
            <UiIcon icon={open ? "ui.tree.expanded" : "ui.tree.collapsed"} size={16} />
            {block.heading}
          </CollapsibleTrigger>
        </h6>
        {description}
        <CollapsibleContent className="pt-2">{content}</CollapsibleContent>
      </section>
    </Collapsible>
  );
}

function SettingsGroup({ block }: { block: Extract<SettingsBlock, { kind: "group" }> }) {
  // The group's first row heads it; spacing sets the groups apart.
  return (
    <div className="pt-3">
      <SettingsBlocks blocks={block.blocks} nested />
    </div>
  );
}

function SettingsBlocks({
  blocks,
  nested = false,
}: {
  blocks: readonly SettingsBlock[];
  /** Inside a group: subsections are indented under the group's first row. */
  nested?: boolean;
}) {
  return blocks.map((block, index) => {
    switch (block.kind) {
      case "setting":
        return (
          <SimpleSetting
            key={block.setting}
            settingKey={block.setting}
            NoteAction={block.NoteAction}
          />
        );
      case "switch":
        return <SwitchSetting key={block.setting} settingKey={block.setting} />;
      case "pattern-list":
        return <PatternListSetting key={block.setting} settingKey={block.setting} />;
      case "number":
        return <NumberSetting key={block.setting} settingKey={block.setting} />;
      case "sort-order":
        return <SortOrderSetting key={block.setting} settingKey={block.setting} />;
      case "preview-controls":
        return <PreviewControlsSetting key="preview-controls" />;
      case "opening-zoom":
        return <OpeningZoomSetting key="opening-zoom" />;
      case "trash-retention":
        return <TrashRetentionSetting key="trash-retention" />;
      case "panel-layout":
        return <LayoutSetting key="panel-layout" />;
      case "style-template":
        return <StyleTemplateSetting key="style-template" />;
      case "glass-transparency":
        return <GlassTransparencySetting key="glass-transparency" />;
      case "devices":
        return <DeviceRows key="devices" />;
      case "connected-apps":
        return <ConnectedAppRows key="connected-apps" />;
      case "dictation":
        return <DictationSettings key="dictation" />;
      case "group":
        return <SettingsGroup key={index} block={block} />;
      case "subsection":
        return <SettingsSubsection key={index} block={block} nested={nested} />;
    }
  });
}

/** `headingRef` gets the section's heading, which the sidebar focuses when it jumps here. */
export function SettingsSection({
  section,
  headingRef,
}: {
  section: Section;
  headingRef: (element: HTMLElement | null) => void;
}) {
  const headingId = useId();
  const descriptionId = useId();
  return (
    <section aria-labelledby={headingId} className="scroll-mt-2">
      <div className="flex items-center justify-between gap-4 border-b pb-2">
        <h4 className="nido-settings-section-heading">
          <span ref={headingRef} id={headingId} tabIndex={-1} className="outline-none">
            {section.label}
          </span>
        </h4>
        {section.Action && <section.Action />}
      </div>
      {section.description && (
        <p id={descriptionId} className="nido-settings-description pt-3">
          {section.description}
        </p>
      )}
      <SectionDescriptionIdContext.Provider value={section.description ? descriptionId : undefined}>
        <SettingsBlocks blocks={section.blocks} />
      </SectionDescriptionIdContext.Provider>
    </section>
  );
}
