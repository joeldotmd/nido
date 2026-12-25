// The languages code is colored in, with the names and aliases of `@codemirror/language-data`
// 6.5.2 (MIT), so a code block's language resolves as it does in the editor. Each grammar loads
// the first time a block needs it. Vue, Angular templates, Liquid, Jinja, LESS and WebAssembly
// text are left out, since their grammars come only with the editor's runtime (decided
// 2026-12-17): the chat colors them, and every other language only Shiki has, with Shiki
// (`shiki-fallback.ts`).
import type { Parser } from "@lezer/common";
import { StreamModeParser, type StreamMode } from "./stream-parser";

export type CodeLanguage = {
  name: string;
  /** Lowercase names a code block may give, besides `name`. */
  aliases: readonly string[];
  /** File extensions, matched after every name and alias. */
  extensions: readonly string[];
  load: () => Promise<Parser>;
};

function language(
  name: string,
  aliases: string,
  extensions: string,
  load: () => Promise<Parser>,
): CodeLanguage {
  const split = (list: string) => (list ? list.split(" ") : []);
  return { name, aliases: split(aliases), extensions: split(extensions), load };
}

function legacy(
  name: string,
  aliases: string,
  extensions: string,
  load: () => Promise<unknown>,
): CodeLanguage {
  return language(name, aliases, extensions, () =>
    load().then((mode) => new StreamModeParser(mode as StreamMode<unknown>)),
  );
}

const sql = (dialect: keyof typeof import("./sql/dialects")) => () =>
  import("./sql/dialects").then((m) => m[dialect]);

const javascript = (dialect: string) => () =>
  import("@lezer/javascript").then((m) => m.parser.configure({ dialect }));

/** HTML with the scripts, styles and `style`/`on*` attributes in it colored, as `@codemirror/lang-html` 6.4 nests them. */
async function loadHtml(dialect = ""): Promise<Parser> {
  const [html, js, css] = await Promise.all([
    import("@lezer/html"),
    import("@lezer/javascript"),
    import("@lezer/css"),
  ]);
  const script = (dialect: string) => js.parser.configure({ dialect });
  const nesting = [
    {
      tag: "script",
      attrs: (a: Record<string, string>) => a.type === "text/typescript" || a.lang === "ts",
      parser: script("ts"),
    },
    {
      tag: "script",
      attrs: (a: Record<string, string>) => a.type === "text/babel" || a.type === "text/jsx",
      parser: script("jsx"),
    },
    {
      tag: "script",
      attrs: (a: Record<string, string>) => a.type === "text/typescript-jsx",
      parser: script("jsx ts"),
    },
    {
      tag: "script",
      attrs: (a: Record<string, string>) =>
        /^(importmap|speculationrules|application\/(.+\+)?json)$/i.test(a.type ?? ""),
      parser: js.parser.configure({ top: "SingleExpression" }),
    },
    {
      tag: "script",
      attrs: (a: Record<string, string>) =>
        !a.type || /^(?:text|application)\/(?:x-)?(?:java|ecma)script$|^module$|^$/i.test(a.type),
      parser: js.parser,
    },
    {
      tag: "style",
      attrs: (a: Record<string, string>) =>
        (!a.lang || a.lang === "css") &&
        (!a.type || /^(text\/)?(x-)?(stylesheet|css)$/i.test(a.type)),
      parser: css.parser,
    },
  ];
  const events =
    "beforeunload copy cut dragstart dragover dragleave dragenter dragend drag paste focus blur " +
    "change click load mousedown mouseenter mouseleave mouseup keydown keyup resize scroll unload";
  const attributes = [
    { name: "style", parser: css.parser.configure({ top: "Styles" }) },
    ...events.split(" ").map((event) => ({ name: `on${event}`, parser: js.parser })),
  ];
  return html.parser.configure({ dialect, wrap: html.configureNesting(nesting, attributes) });
}

/** PHP between plain HTML, as `@codemirror/lang-php` reads a `.php` file. */
async function loadPhp(): Promise<Parser> {
  const [{ parser }, { parseMixed }, html] = await Promise.all([
    import("@lezer/php"),
    import("@lezer/common"),
    loadHtml("noMatch"),
  ]);
  return parser.configure({
    top: "Template",
    wrap: parseMixed((node) =>
      node.type.isTop ? { parser: html, overlay: (child) => child.name === "Text" } : null,
    ),
  });
}

/** Markdown as the editor's language list loads it: CommonMark, with HTML in it colored. */
async function loadMarkdown(): Promise<Parser> {
  const [{ parser, parseCode }, html] = await Promise.all([
    import("@lezer/markdown"),
    loadHtml("noMatch"),
  ]);
  return parser.configure(parseCode({ htmlParser: html }));
}

export const codeLanguages: readonly CodeLanguage[] = [
  language("C", "", "c h ino", () => import("@lezer/cpp").then((m) => m.parser)),
  language("C++", "cpp", "cpp c++ cc cxx hpp h++ hh hxx", () =>
    import("@lezer/cpp").then((m) => m.parser),
  ),
  language("CQL", "cassandra", "cql", sql("Cassandra")),
  language("CSS", "", "css", () => import("@lezer/css").then((m) => m.parser)),
  language("Go", "", "go", () => import("@lezer/go").then((m) => m.parser)),
  language("HTML", "xhtml", "html htm handlebars hbs", () => loadHtml()),
  language("Java", "", "java", () => import("@lezer/java").then((m) => m.parser)),
  language("JavaScript", "ecmascript js node", "js mjs cjs", javascript("")),
  language("JSON", "json5", "json map", () => import("@lezer/json").then((m) => m.parser)),
  language("JSX", "", "jsx", javascript("jsx")),
  language("MariaDB SQL", "", "", sql("MariaSQL")),
  language("Markdown", "", "md markdown mkd", loadMarkdown),
  language("MS SQL", "", "", sql("MSSQL")),
  language("MySQL", "", "", sql("MySQL")),
  language("PHP", "", "php php3 php4 php5 php7 phtml", loadPhp),
  language("PLSQL", "", "pls", sql("PLSQL")),
  language("PostgreSQL", "", "", sql("PostgreSQL")),
  language("Python", "", "BUILD bzl py pyw", () => import("@lezer/python").then((m) => m.parser)),
  language("Rust", "", "rs", () => import("@lezer/rust").then((m) => m.parser)),
  language("Sass", "", "sass", () =>
    import("@lezer/sass").then((m) => m.parser.configure({ dialect: "indented" })),
  ),
  language("SCSS", "", "scss", () => import("@lezer/sass").then((m) => m.parser)),
  language("SQL", "", "sql", sql("StandardSQL")),
  language("SQLite", "", "", sql("SQLite")),
  language("TSX", "", "tsx", javascript("jsx ts")),
  language("TypeScript", "ts", "ts mts cts", javascript("ts")),
  language("XML", "rss wsdl xsd", "xml xsl xsd svg", () =>
    import("@lezer/xml").then((m) => m.parser),
  ),
  language("YAML", "yml", "yaml yml", () =>
    import("@lezer/yaml").then((m) => m.parser.configure({ dialect: "coreSchema" })),
  ),
  legacy("APL", "", "dyalog apl", () =>
    import("@codemirror/legacy-modes/mode/apl").then((m) => m.apl),
  ),
  legacy("PGP", "asciiarmor", "asc pgp sig", () =>
    import("@codemirror/legacy-modes/mode/asciiarmor").then((m) => m.asciiArmor),
  ),
  legacy("ASN.1", "", "asn asn1", () =>
    import("@codemirror/legacy-modes/mode/asn1").then((m) => m.asn1({})),
  ),
  legacy("Asterisk", "", "", () =>
    import("@codemirror/legacy-modes/mode/asterisk").then((m) => m.asterisk),
  ),
  legacy("Brainfuck", "", "bf", () =>
    import("@codemirror/legacy-modes/mode/brainfuck").then((m) => m.brainfuck),
  ),
  legacy("Cobol", "", "cob cpy", () =>
    import("@codemirror/legacy-modes/mode/cobol").then((m) => m.cobol),
  ),
  legacy("C#", "csharp cs", "cs", () =>
    import("@codemirror/legacy-modes/mode/clike").then((m) => m.csharp),
  ),
  legacy("Clojure", "", "clj cljc cljx", () =>
    import("@codemirror/legacy-modes/mode/clojure").then((m) => m.clojure),
  ),
  legacy("ClojureScript", "", "cljs", () =>
    import("@codemirror/legacy-modes/mode/clojure").then((m) => m.clojure),
  ),
  legacy("Closure Stylesheets (GSS)", "", "gss", () =>
    import("@codemirror/legacy-modes/mode/css").then((m) => m.gss),
  ),
  legacy("CMake", "", "cmake cmake.in", () =>
    import("@codemirror/legacy-modes/mode/cmake").then((m) => m.cmake),
  ),
  legacy("CoffeeScript", "coffee coffee-script", "coffee", () =>
    import("@codemirror/legacy-modes/mode/coffeescript").then((m) => m.coffeeScript),
  ),
  legacy("Common Lisp", "lisp", "cl lisp el", () =>
    import("@codemirror/legacy-modes/mode/commonlisp").then((m) => m.commonLisp),
  ),
  legacy("Cypher", "", "cyp cypher", () =>
    import("@codemirror/legacy-modes/mode/cypher").then((m) => m.cypher),
  ),
  legacy("Cython", "", "pyx pxd pxi", () =>
    import("@codemirror/legacy-modes/mode/python").then((m) => m.cython),
  ),
  legacy("Crystal", "", "cr", () =>
    import("@codemirror/legacy-modes/mode/crystal").then((m) => m.crystal),
  ),
  legacy("D", "", "d", () => import("@codemirror/legacy-modes/mode/d").then((m) => m.d)),
  legacy("Dart", "", "dart", () =>
    import("@codemirror/legacy-modes/mode/clike").then((m) => m.dart),
  ),
  legacy("diff", "", "diff patch", () =>
    import("@codemirror/legacy-modes/mode/diff").then((m) => m.diff),
  ),
  legacy("Dockerfile", "", "", () =>
    import("@codemirror/legacy-modes/mode/dockerfile").then((m) => m.dockerFile),
  ),
  legacy("DTD", "", "dtd", () => import("@codemirror/legacy-modes/mode/dtd").then((m) => m.dtd)),
  legacy("Dylan", "", "dylan dyl intr", () =>
    import("@codemirror/legacy-modes/mode/dylan").then((m) => m.dylan),
  ),
  legacy("EBNF", "", "", () => import("@codemirror/legacy-modes/mode/ebnf").then((m) => m.ebnf)),
  legacy("ECL", "", "ecl", () => import("@codemirror/legacy-modes/mode/ecl").then((m) => m.ecl)),
  legacy("edn", "", "edn", () =>
    import("@codemirror/legacy-modes/mode/clojure").then((m) => m.clojure),
  ),
  legacy("Eiffel", "", "", () =>
    import("@codemirror/legacy-modes/mode/eiffel").then((m) => m.eiffel),
  ),
  legacy("Elm", "", "elm", () => import("@codemirror/legacy-modes/mode/elm").then((m) => m.elm)),
  legacy("Erlang", "", "erl", () =>
    import("@codemirror/legacy-modes/mode/erlang").then((m) => m.erlang),
  ),
  legacy("Esper", "", "", () => import("@codemirror/legacy-modes/mode/sql").then((m) => m.esper)),
  legacy("Factor", "", "factor", () =>
    import("@codemirror/legacy-modes/mode/factor").then((m) => m.factor),
  ),
  legacy("FCL", "", "", () => import("@codemirror/legacy-modes/mode/fcl").then((m) => m.fcl)),
  legacy("Forth", "", "forth fth 4th", () =>
    import("@codemirror/legacy-modes/mode/forth").then((m) => m.forth),
  ),
  legacy("Fortran", "", "f for f77 f90 f95", () =>
    import("@codemirror/legacy-modes/mode/fortran").then((m) => m.fortran),
  ),
  legacy("F#", "fsharp", "fs", () =>
    import("@codemirror/legacy-modes/mode/mllike").then((m) => m.fSharp),
  ),
  legacy("Gas", "", "", () => import("@codemirror/legacy-modes/mode/gas").then((m) => m.gas)),
  legacy("Gherkin", "", "feature", () =>
    import("@codemirror/legacy-modes/mode/gherkin").then((m) => m.gherkin),
  ),
  legacy("Groovy", "", "groovy gradle", () =>
    import("@codemirror/legacy-modes/mode/groovy").then((m) => m.groovy),
  ),
  legacy("Haskell", "", "hs", () =>
    import("@codemirror/legacy-modes/mode/haskell").then((m) => m.haskell),
  ),
  legacy("Haxe", "", "hx", () => import("@codemirror/legacy-modes/mode/haxe").then((m) => m.haxe)),
  legacy("HXML", "", "hxml", () =>
    import("@codemirror/legacy-modes/mode/haxe").then((m) => m.hxml),
  ),
  legacy("HTTP", "", "", () => import("@codemirror/legacy-modes/mode/http").then((m) => m.http)),
  legacy("IDL", "", "pro", () => import("@codemirror/legacy-modes/mode/idl").then((m) => m.idl)),
  legacy("JSON-LD", "jsonld", "jsonld", () =>
    import("@codemirror/legacy-modes/mode/javascript").then((m) => m.jsonld),
  ),
  legacy("Julia", "", "jl", () =>
    import("@codemirror/legacy-modes/mode/julia").then((m) => m.julia),
  ),
  legacy("Kotlin", "", "kt kts", () =>
    import("@codemirror/legacy-modes/mode/clike").then((m) => m.kotlin),
  ),
  legacy("LiveScript", "ls", "ls", () =>
    import("@codemirror/legacy-modes/mode/livescript").then((m) => m.liveScript),
  ),
  legacy("Lua", "", "lua", () => import("@codemirror/legacy-modes/mode/lua").then((m) => m.lua)),
  legacy("mIRC", "", "mrc", () => import("@codemirror/legacy-modes/mode/mirc").then((m) => m.mirc)),
  legacy("Mathematica", "", "nb wl wls", () =>
    import("@codemirror/legacy-modes/mode/mathematica").then((m) => m.mathematica),
  ),
  legacy("Modelica", "", "mo", () =>
    import("@codemirror/legacy-modes/mode/modelica").then((m) => m.modelica),
  ),
  legacy("MUMPS", "", "mps", () =>
    import("@codemirror/legacy-modes/mode/mumps").then((m) => m.mumps),
  ),
  legacy("Mbox", "", "mbox", () =>
    import("@codemirror/legacy-modes/mode/mbox").then((m) => m.mbox),
  ),
  legacy("Nginx", "", "", () => import("@codemirror/legacy-modes/mode/nginx").then((m) => m.nginx)),
  legacy("NSIS", "", "nsh nsi", () =>
    import("@codemirror/legacy-modes/mode/nsis").then((m) => m.nsis),
  ),
  legacy("NTriples", "", "nt nq", () =>
    import("@codemirror/legacy-modes/mode/ntriples").then((m) => m.ntriples),
  ),
  legacy("Objective-C", "objective-c objc", "", () =>
    import("@codemirror/legacy-modes/mode/clike").then((m) => m.objectiveC),
  ),
  legacy("Objective-C++", "objective-c++ objc++", "mm", () =>
    import("@codemirror/legacy-modes/mode/clike").then((m) => m.objectiveCpp),
  ),
  legacy("OCaml", "", "ml mli mll mly", () =>
    import("@codemirror/legacy-modes/mode/mllike").then((m) => m.oCaml),
  ),
  legacy("Octave", "", "", () =>
    import("@codemirror/legacy-modes/mode/octave").then((m) => m.octave),
  ),
  legacy("Oz", "", "oz", () => import("@codemirror/legacy-modes/mode/oz").then((m) => m.oz)),
  legacy("Pascal", "", "pas", () =>
    import("@codemirror/legacy-modes/mode/pascal").then((m) => m.pascal),
  ),
  legacy("Perl", "", "pl pm", () =>
    import("@codemirror/legacy-modes/mode/perl").then((m) => m.perl),
  ),
  legacy("Pig", "", "pig", () => import("@codemirror/legacy-modes/mode/pig").then((m) => m.pig)),
  legacy("PowerShell", "", "ps1 psd1 psm1", () =>
    import("@codemirror/legacy-modes/mode/powershell").then((m) => m.powerShell),
  ),
  legacy("Properties files", "ini properties env", "properties ini", () =>
    import("@codemirror/legacy-modes/mode/properties").then((m) => m.properties),
  ),
  legacy("ProtoBuf", "", "proto", () =>
    import("@codemirror/legacy-modes/mode/protobuf").then((m) => m.protobuf),
  ),
  legacy("Pug", "jade", "pug jade", () =>
    import("@codemirror/legacy-modes/mode/pug").then((m) => m.pug),
  ),
  legacy("Puppet", "", "pp", () =>
    import("@codemirror/legacy-modes/mode/puppet").then((m) => m.puppet),
  ),
  legacy("Q", "", "q", () => import("@codemirror/legacy-modes/mode/q").then((m) => m.q)),
  legacy("R", "rscript", "r R", () => import("@codemirror/legacy-modes/mode/r").then((m) => m.r)),
  legacy("RPM Changes", "", "", () =>
    import("@codemirror/legacy-modes/mode/rpm").then((m) => m.rpmChanges),
  ),
  legacy("RPM Spec", "", "spec", () =>
    import("@codemirror/legacy-modes/mode/rpm").then((m) => m.rpmSpec),
  ),
  legacy("Ruby", "jruby macruby rake rb rbx", "rb", () =>
    import("@codemirror/legacy-modes/mode/ruby").then((m) => m.ruby),
  ),
  legacy("SAS", "", "sas", () => import("@codemirror/legacy-modes/mode/sas").then((m) => m.sas)),
  legacy("Scala", "", "scala", () =>
    import("@codemirror/legacy-modes/mode/clike").then((m) => m.scala),
  ),
  legacy("Scheme", "", "scm ss", () =>
    import("@codemirror/legacy-modes/mode/scheme").then((m) => m.scheme),
  ),
  legacy("Shell", "bash sh zsh", "sh ksh bash", () =>
    import("@codemirror/legacy-modes/mode/shell").then((m) => m.shell),
  ),
  legacy("Sieve", "", "siv sieve", () =>
    import("@codemirror/legacy-modes/mode/sieve").then((m) => m.sieve),
  ),
  legacy("Smalltalk", "", "st", () =>
    import("@codemirror/legacy-modes/mode/smalltalk").then((m) => m.smalltalk),
  ),
  legacy("Solr", "", "", () => import("@codemirror/legacy-modes/mode/solr").then((m) => m.solr)),
  legacy("SML", "", "sml sig fun smackspec", () =>
    import("@codemirror/legacy-modes/mode/mllike").then((m) => m.sml),
  ),
  legacy("SPARQL", "sparul", "rq sparql", () =>
    import("@codemirror/legacy-modes/mode/sparql").then((m) => m.sparql),
  ),
  legacy("Spreadsheet", "excel formula", "", () =>
    import("@codemirror/legacy-modes/mode/spreadsheet").then((m) => m.spreadsheet),
  ),
  legacy("Squirrel", "", "nut", () =>
    import("@codemirror/legacy-modes/mode/clike").then((m) => m.squirrel),
  ),
  legacy("Stylus", "", "styl", () =>
    import("@codemirror/legacy-modes/mode/stylus").then((m) => m.stylus),
  ),
  legacy("Swift", "", "swift", () =>
    import("@codemirror/legacy-modes/mode/swift").then((m) => m.swift),
  ),
  legacy("sTeX", "", "", () => import("@codemirror/legacy-modes/mode/stex").then((m) => m.stex)),
  legacy("LaTeX", "tex", "ltx tex", () =>
    import("@codemirror/legacy-modes/mode/stex").then((m) => m.stex),
  ),
  legacy("SystemVerilog", "", "sv svh", () =>
    import("@codemirror/legacy-modes/mode/verilog").then((m) => m.verilog),
  ),
  legacy("Tcl", "", "tcl", () => import("@codemirror/legacy-modes/mode/tcl").then((m) => m.tcl)),
  legacy("Textile", "", "textile", () =>
    import("@codemirror/legacy-modes/mode/textile").then((m) => m.textile),
  ),
  legacy("TiddlyWiki", "", "", () =>
    import("@codemirror/legacy-modes/mode/tiddlywiki").then((m) => m.tiddlyWiki),
  ),
  legacy("Tiki wiki", "", "", () =>
    import("@codemirror/legacy-modes/mode/tiki").then((m) => m.tiki),
  ),
  legacy("TOML", "", "toml", () =>
    import("@codemirror/legacy-modes/mode/toml").then((m) => m.toml),
  ),
  legacy("Troff", "", "", () => import("@codemirror/legacy-modes/mode/troff").then((m) => m.troff)),
  legacy("TTCN", "", "ttcn ttcn3 ttcnpp", () =>
    import("@codemirror/legacy-modes/mode/ttcn").then((m) => m.ttcn),
  ),
  legacy("TTCN_CFG", "", "", () =>
    import("@codemirror/legacy-modes/mode/ttcn-cfg").then((m) => m.ttcnCfg),
  ),
  legacy("Turtle", "", "ttl", () =>
    import("@codemirror/legacy-modes/mode/turtle").then((m) => m.turtle),
  ),
  legacy("Web IDL", "", "webidl", () =>
    import("@codemirror/legacy-modes/mode/webidl").then((m) => m.webIDL),
  ),
  legacy("VB.NET", "", "vb", () => import("@codemirror/legacy-modes/mode/vb").then((m) => m.vb)),
  legacy("VBScript", "", "vbs", () =>
    import("@codemirror/legacy-modes/mode/vbscript").then((m) => m.vbScript),
  ),
  legacy("Velocity", "", "vtl", () =>
    import("@codemirror/legacy-modes/mode/velocity").then((m) => m.velocity),
  ),
  legacy("Verilog", "", "", () =>
    import("@codemirror/legacy-modes/mode/verilog").then((m) => m.verilog),
  ),
  legacy("VHDL", "", "vhd vhdl", () =>
    import("@codemirror/legacy-modes/mode/vhdl").then((m) => m.vhdl),
  ),
  legacy("XQuery", "", "xy xquery xq xqm xqy", () =>
    import("@codemirror/legacy-modes/mode/xquery").then((m) => m.xQuery),
  ),
  legacy("Yacas", "", "ys", () =>
    import("@codemirror/legacy-modes/mode/yacas").then((m) => m.yacas),
  ),
  legacy("Z80", "", "z80", () => import("@codemirror/legacy-modes/mode/z80").then((m) => m.z80)),
  legacy("MscGen", "", "mscgen mscin msc", () =>
    import("@codemirror/legacy-modes/mode/mscgen").then((m) => m.mscgen),
  ),
  legacy("Xù", "", "xu", () => import("@codemirror/legacy-modes/mode/mscgen").then((m) => m.xu)),
  legacy("MsGenny", "", "msgenny", () =>
    import("@codemirror/legacy-modes/mode/mscgen").then((m) => m.msgenny),
  ),
];

// Left out above, because they'd color ordinary blocks wrongly: `text` (LaTeX's), the single
// letters and digits of rare languages, and `in` and `cfg`, which mean any config file.
let lookup: Map<string, CodeLanguage> | null = null;

/** The language a code block names, by name, alias or file extension, case ignored. */
export function findCodeLanguage(name: string | undefined): CodeLanguage | null {
  if (!name) return null;
  if (!lookup) {
    lookup = new Map();
    for (const lang of codeLanguages) {
      for (const key of [lang.name, ...lang.aliases]) {
        if (!lookup.has(key.toLowerCase())) lookup.set(key.toLowerCase(), lang);
      }
    }
    for (const lang of codeLanguages) {
      for (const key of lang.extensions) {
        if (!lookup.has(key.toLowerCase())) lookup.set(key.toLowerCase(), lang);
      }
    }
  }
  return lookup.get(name.trim().toLowerCase()) ?? null;
}
