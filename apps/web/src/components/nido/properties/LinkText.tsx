import { linkText } from "./shown-value";

/** A link as the app draws one. `opens` makes it work, where a click doesn't change it. */
export function LinkText({ url, opens = false }: { url: string; opens?: boolean }) {
  const className = "text-link underline underline-offset-3";
  return opens ? (
    <a href={url} target="_blank" rel="noopener noreferrer" className={className}>
      {linkText(url)}
    </a>
  ) : (
    <span className={className}>{linkText(url)}</span>
  );
}
