import { useId, type ReactNode } from "react";
import { UiIcon } from "@nido/ui";
import { SidebarEntry } from "@/components/nido/SidebarEntry";
import {
  settingsGroups,
  type SettingsCategory,
  type SettingsCategoryId,
  type SettingsGroup,
  type SettingsSectionId,
} from "./settings-categories";

type SidebarProps = {
  selected: SettingsCategoryId;
  onSelectCategory: (id: SettingsCategoryId) => void;
  onSelectSection: (category: SettingsCategoryId, section: SettingsSectionId) => void;
};

function CategoryEntry({
  category,
  selected,
  onSelectCategory,
  onSelectSection,
}: Pick<SidebarProps, "onSelectCategory" | "onSelectSection"> & {
  category: SettingsCategory;
  selected: boolean;
}) {
  const sections = category.sections.filter(({ wholePage }) => !wholePage);
  return (
    <li>
      <SidebarEntry
        label={category.label}
        active={selected}
        aria-current={selected ? "page" : undefined}
        leadingIcon={<UiIcon icon={category.icon} />}
        onClick={() => onSelectCategory(category.id)}
      >
        {/* Only the selected category lists its sections. */}
        {selected && sections.length > 0 && (
          // Indented by the icon's width, so section labels line up under the category's label.
          <ul className="pt-(--nav-list-gap) pl-(--nav-icon-box)">
            {sections.map((section) => (
              <li key={section.id}>
                <SidebarEntry
                  label={section.label}
                  size="sm"
                  className="text-ui-sm font-normal"
                  onClick={() => onSelectSection(category.id, section.id)}
                />
              </li>
            ))}
          </ul>
        )}
      </SidebarEntry>
    </li>
  );
}

/** A group's plain label, naming the list of its categories under it. */
function GroupLabel({ label, children }: { label: string; children: ReactNode }) {
  const labelId = useId();
  return (
    <div className="pb-(--nav-group-gap)">
      {/* A plain label naming its list, not a control. */}
      <p
        id={labelId}
        className="text-ui-xs text-muted-foreground mb-(--nav-list-gap) flex min-h-(--nav-label-height) items-center px-(--nav-row-padding-x) py-(--nav-label-padding-y) font-semibold tracking-[0.08em] uppercase"
      >
        {label}
      </p>
      <ul aria-labelledby={labelId} className="space-y-(--nav-list-gap)">
        {children}
      </ul>
    </div>
  );
}

function GroupList({ group, ...props }: SidebarProps & { group: SettingsGroup }) {
  return (
    <GroupLabel label={group.label}>
      {group.categories.map((category) => (
        <CategoryEntry
          key={category.id}
          category={category}
          selected={category.id === props.selected}
          onSelectCategory={props.onSelectCategory}
          onSelectSection={props.onSelectSection}
        />
      ))}
    </GroupLabel>
  );
}

/**
 * On a phone, the Settings window's first screen. Each category's row has an arrow because it opens
 * its page in place of the list. Sections aren't listed; a page shows them all.
 */
export function SettingsCategoryList({ onSelectCategory }: Pick<SidebarProps, "onSelectCategory">) {
  return settingsGroups
    .filter((group) => group.categories.length > 0)
    .map((group) => (
      <GroupLabel key={group.id} label={group.label}>
        {group.categories.map((category) => (
          <li key={category.id}>
            <SidebarEntry
              label={
                <span className="flex items-center justify-between gap-(--nav-row-gap)">
                  {category.label}
                  <UiIcon icon="ui.tree.collapsed" size={16} className="text-muted-foreground" />
                </span>
              }
              data-category={category.id}
              rowClassName="min-h-(--touch-target-size)"
              className="min-h-(--touch-target-size) [&>span]:flex-1"
              leadingIcon={<UiIcon icon={category.icon} />}
              onClick={() => onSelectCategory(category.id)}
            />
          </li>
        ))}
      </GroupLabel>
    ));
}

/**
 * Only the selected category lists its sections, in page order. Choosing one jumps to it on the
 * category's page.
 */
export function SettingsSidebar(props: SidebarProps) {
  return settingsGroups
    .filter((group) => group.categories.length > 0)
    .map((group) => <GroupList key={group.id} group={group} {...props} />);
}
