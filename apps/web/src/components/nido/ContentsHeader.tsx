import { ItemIcon } from "./ItemIcon";
import { PageTitle } from "./PageTitle";
import { useWorkspace } from "./workspace-context";

/**
 * Contents mode's header: the folder's title, with the Nest's icon at the Nest's top folder
 * (`top`). While the folder loads, `title` is null and a placeholder `titleLength` characters long
 * takes its place.
 */
export function ContentsHeader({
  title,
  titleLength,
  top,
}: {
  title: string | null;
  titleLength: number;
  top: boolean;
}) {
  const { nest } = useWorkspace();
  return (
    <div className="mb-6 flex items-center justify-between gap-4">
      <PageTitle
        title={title}
        length={titleLength}
        className="flex min-w-0 items-center gap-(--page-title-icon-gap)"
      >
        {top ? (
          // Icons are 1.4em of their text, which is taller than the line at the title's size, so
          // draw this one at 1.05em.
          <span className="flex text-[0.75em]">
            <ItemIcon kind="container" path="." ownIcon={nest.icon} size="text" />
          </span>
        ) : null}
      </PageTitle>
    </div>
  );
}
