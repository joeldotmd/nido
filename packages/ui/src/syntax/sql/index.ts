/**
 * SQL's parsers from `@codemirror/lang-sql`, without the editor, so SQL can be colored where no
 * editor is loaded. Kept apart from `@nido/ui/syntax` so they load only when SQL is shown.
 */
export {
  Cassandra,
  MariaSQL,
  MSSQL,
  MySQL,
  PLSQL,
  PostgreSQL,
  SQLite,
  StandardSQL,
} from "./dialects";
