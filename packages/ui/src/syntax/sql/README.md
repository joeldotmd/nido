# SQL parser

SQL's Lezer parser from [`@codemirror/lang-sql`](https://github.com/codemirror/lang-sql) 6.10.0, without the editor parts, so SQL can be colored where no editor is loaded. The package itself pulls in CodeMirror's editor and autocompletion: about 98 KB gzipped with this parser, against about 29 KB for this copy (all eight dialects, with `@lezer/lr`, `@lezer/highlight` and `syntaxHighlighter`, minified by Bun).

- `terms.ts` and the parse tables in `parser.ts` are lezer-generator's output, as published in the package's `dist/index.js`.
- `tokens.ts` is the package's `src/tokens.ts`, with types that don't need `any`.
- `parser.ts` adds the package's highlighting tags, without its indentation and folding.
- `dialects.ts` holds the package's dialects from `src/sql.ts`, each a parser rather than an editor language.
- `LICENSE-codemirror-lang-sql.md` is the package's MIT license, which covers these files.

`sql.test.ts` checks that the copy colors and parses a set of samples exactly like the package, in every dialect. The package is a dev dependency for that test only.

## Updating

When `@codemirror/lang-sql` changes, update the dev dependency, copy the changed parts again from its `src/` and `dist/index.js` at the same version, update the version in each file's first line and here, and run `bun test packages/ui/src/syntax`. Update `LICENSE-codemirror-lang-sql.md` if the license changes.
