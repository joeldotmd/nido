import type { PageFieldsAnswer } from "@nido/core/fields-contract";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { pageFieldsQuery } from "@/api/page-field-queries";

/**
 * The properties of the page `id` at `path`, or none for a null path. A page that moves keeps the
 * ones it had while they're read at its new path.
 */
export function usePageProperties(nestId: string, id: string | null, path: string | null) {
  const read = useQuery({ ...pageFieldsQuery(nestId, path ?? ""), enabled: path !== null });
  const page = path === null ? null : (id ?? path);
  const [last, setLast] = useState<{ page: string; data: PageFieldsAnswer } | null>(null);
  if (page !== null && read.data && last?.data !== read.data) setLast({ page, data: read.data });
  const kept = last !== null && last.page === page ? last.data : undefined;
  const data = read.data ?? kept;
  return {
    data,
    isPending: path !== null && read.isPending && data === undefined,
    error: data === undefined ? read.error : null,
    refetch: read.refetch,
  };
}
