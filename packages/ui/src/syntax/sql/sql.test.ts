import { describe, expect, it } from "bun:test";
import * as original from "@codemirror/lang-sql";
import { highlightCode } from "@lezer/highlight";
import type { LRParser } from "@lezer/lr";
import { syntaxClass, syntaxHighlighter } from "../highlighter";
import * as copy from "./index";

const dialects = [
  "StandardSQL",
  "PostgreSQL",
  "MySQL",
  "MariaSQL",
  "MSSQL",
  "SQLite",
  "Cassandra",
  "PLSQL",
] as const;

const samples: Record<string, string> = {
  query: `-- Top customers this year
SELECT c.id, c."Full Name", count(*) AS orders, sum(o.total)::numeric(10, 2)
FROM sales.customers AS c
JOIN sales.orders o ON o.customer_id = c.id
WHERE o.created_at >= DATE '2026-01-01' AND o.status IN ('paid', 'shipped')
GROUP BY 1, 2
HAVING sum(o.total) > 1.5e3
ORDER BY orders DESC
LIMIT 10;`,
  schema: `CREATE TABLE IF NOT EXISTS notes (
  id bigint PRIMARY KEY,
  title varchar(200) NOT NULL DEFAULT '',
  body text,
  flags bit(4) DEFAULT b'1010',
  hash binary(16) DEFAULT x'00ff',
  created timestamp DEFAULT current_timestamp
);
/* An index /* nested */ on title */
CREATE INDEX notes_title ON notes (title);`,
  changes: `INSERT INTO notes (id, title) VALUES (1, 'It''s here'), (2, E'tab\\there');
UPDATE notes SET title = upper(title) WHERE id = ? OR id = :id OR id = @id OR id = $1;
DELETE FROM notes WHERE title IS NULL OR title = "quoted" OR flag = true;`,
  dialects: `# hash comment
// slash comment
SELECT \`odd name\`, [bracket name], 0x1F, 0b101, .5, N'national', _utf8'text', q'[it's]'
FROM a.b.c;
CREATE FUNCTION f() RETURNS int AS $$ SELECT 1 $$ LANGUAGE sql;
DECLARE @total money = 0; SET @total = @@rowcount;
SELECT {fn now()}, arr[1], value::jsonb -> 'key' ->> 'name' FROM t;`,
  unfinished: `SELECT 'an unclosed string
FROM t /* and an unclosed comment`,
  empty: "",
};

type Span = [text: string, classes: string];

/** The code as colored spans, joining neighbours of the same color. */
function colorSpans(parser: LRParser, code: string): Span[] {
  const spans: Span[] = [];
  highlightCode(
    code,
    parser.parse(code),
    syntaxHighlighter,
    (text, classes) => {
      const last = spans.at(-1);
      if (last && last[1] === classes) last[0] += text;
      else spans.push([text, classes]);
    },
    () => spans.push(["\n", ""]),
  );
  return spans;
}

describe("SQL parser copy", () => {
  for (const dialect of dialects) {
    const copied = copy[dialect];
    const parser = original[dialect].language.parser;
    for (const [name, code] of Object.entries(samples)) {
      it(`colors the ${name} sample like the original in ${dialect}`, () => {
        expect(colorSpans(copied, code)).toEqual(colorSpans(parser, code));
        expect(copied.parse(code).toString()).toBe(parser.parse(code).toString());
      });
    }
  }

  it("colors every start of a sample like the original, as when it streams in", () => {
    const code = samples.dialects ?? "";
    const parser = original.PostgreSQL.language.parser;
    for (let end = 0; end <= code.length; end++) {
      const part = code.slice(0, end);
      expect(colorSpans(copy.PostgreSQL, part)).toEqual(colorSpans(parser, part));
    }
  });

  it("gives SQL its code colors", () => {
    expect(colorSpans(copy.StandardSQL, "SELECT 'a', 1 -- b")).toEqual([
      ["SELECT", syntaxClass("keyword")],
      [" ", ""],
      ["'a'", syntaxClass("string")],
      [",", syntaxClass("punctuation")],
      [" ", ""],
      ["1", syntaxClass("constant")],
      [" ", ""],
      ["-- b", syntaxClass("comment")],
    ]);
  });
});
