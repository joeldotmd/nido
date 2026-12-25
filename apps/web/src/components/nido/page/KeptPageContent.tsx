import type { ItemSummary, PageDocument } from "@nido/core/content-contract";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { contentKeys } from "@/api/content-queries";
import { useWorkspace } from "../workspace-context";
import { keptContent } from "./kept-page";
import { PageEditor } from "./PageEditor";
import { usePageLinks } from "./use-page-links";

/**
 * Shows what the editor last had, unsaved text included. It's read-only and never read again: the
 * Page's file is gone.
 */
export function KeptPageContent({ item }: { item: ItemSummary }) {
  const { nest } = useWorkspace();
  const queryClient = useQueryClient();
  const links = usePageLinks();
  const [content] = useState(() =>
    keptContent(
      { nestId: nest.id, id: item.id, path: item.path },
      queryClient.getQueryData<PageDocument>(contentKeys.pageDocument(nest.id, item.path)),
      links,
    ),
  );
  if (content === null) return null;
  return (
    <div className="nido-markdown">
      <PageEditor content={content} tabKey={item.id ?? item.path} saving={null} />
    </div>
  );
}
