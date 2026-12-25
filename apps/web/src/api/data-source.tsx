import { createContext, useContext, type ReactNode } from "react";

/** Where the page's Nest content comes from. */
export type DataSource = {
  /** Whether the Nest's change feed refreshes what's shown. Off for `/demo` and stories. */
  liveChanges: boolean;
  /**
   * Whether Preview runs HTML files as sealed pages. Only the local API can serve them with their
   * policy, so `/demo` and stories show the file card instead.
   */
  sealedHtml: boolean;
  /**
   * Whether items can be renamed, moved and uploaded, and folders downloaded as zips. `/demo` and
   * stories can't change files or make zips.
   */
  moves: boolean;
};

const DataSourceContext = createContext<DataSource>({
  liveChanges: true,
  sealedHtml: true,
  moves: true,
});

export function DataSourceProvider({
  liveChanges,
  sealedHtml,
  moves,
  children,
}: DataSource & { children: ReactNode }) {
  return (
    <DataSourceContext value={{ liveChanges, sealedHtml, moves }}>{children}</DataSourceContext>
  );
}

export const useDataSource = () => useContext(DataSourceContext);
