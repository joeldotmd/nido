import { languages } from "monaco-editor/editor/editor.api";
// Keep in step with the unit tests' Monaco list in vite.config.ts, which pre-bundles these.
import "monaco-editor/languages/definitions/css/register";
import "monaco-editor/languages/definitions/html/register";
import "monaco-editor/languages/definitions/javascript/register";
import "monaco-editor/languages/definitions/markdown/register";
import "monaco-editor/languages/definitions/python/register";
import "monaco-editor/languages/definitions/shell/register";
import "monaco-editor/languages/definitions/sql/register";
import "monaco-editor/languages/definitions/typescript/register";

languages.register({
  id: "json",
  extensions: [".json"],
  aliases: ["JSON", "json"],
  mimetypes: ["application/json"],
});

languages.setMonarchTokensProvider("json", {
  tokenizer: {
    root: [
      [/[{}[\]]/, "@brackets"],
      [/[,:]/, "delimiter"],
      [/"([^"\\]|\\.)*"(?=\s*:)/, "string.key"],
      [/"([^"\\]|\\.)*"/, "string.value"],
      [/-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/, "number"],
      [/\b(?:true|false|null)\b/, "keyword"],
      [/\/\/.*$/, "comment"],
      [/\/\*/, "comment", "@comment"],
    ],
    comment: [
      [/[^/*]+/, "comment"],
      [/\*\//, "comment", "@pop"],
      [/[/*]/, "comment"],
    ],
  },
});
languages.setLanguageConfiguration("json", {
  comments: {
    lineComment: "//",
    blockComment: ["/*", "*/"],
  },
  brackets: [
    ["{", "}"],
    ["[", "]"],
  ],
  autoClosingPairs: [
    { open: "{", close: "}" },
    { open: "[", close: "]" },
    { open: '"', close: '"', notIn: ["string"] },
  ],
});
