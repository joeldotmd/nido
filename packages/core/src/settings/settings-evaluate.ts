import { parse, printParseErrorCode, type ParseError } from "jsonc-parser";
import { z } from "zod";
import { isIconRoleId } from "../icons/icon-roles.js";
import {
  defaultPanelLayout,
  sourceLimitProblem,
  sourceLimitRelation,
  type SourceLimitKey,
} from "./setting-choices.js";
import type { SettingSource, SettingsIssue } from "./settings-contract.js";
import {
  clientBlockKey,
  isClientOverridableKey,
  isSettingKey,
  NidoSettingsSchema,
  OLD_ACTIVITY_BAR_ORDER_KEY,
  OldActivityBarOrderSchema,
  SETTING_CLIENTS,
  SETTING_KEYS,
  settingSchema,
  type NidoSettings,
  type SettingClient,
  type SettingKey,
} from "./settings-keys.js";

export type EvaluatedSettings = {
  /** False when the text can't be used at all: a syntax error, or the top level isn't an object. */
  readable: boolean;
  values: NidoSettings;
  sources: Record<SettingKey, SettingSource>;
  issues: SettingsIssue[];
  /**
   * The Source mode limits as the file declares them, each valid value or its default, before
   * `values` replaces a crossed pair. Writes judge an edit's resulting pair on these.
   */
  declaredSourceLimits: SourceLimits;
};

export type SourceLimits = Record<SourceLimitKey, number>;

export const BYTE_ORDER_MARK = "\uFEFF";
export const PARSE_OPTIONS = { allowTrailingComma: true, allowEmptyContent: true };
const SourcesSchema = z.record(NidoSettingsSchema.keyof(), z.enum(["default", "file", "client"]));

function sourcesFor(
  sourceOf: (key: SettingKey) => SettingSource,
): Record<SettingKey, SettingSource> {
  return SourcesSchema.parse(Object.fromEntries(SETTING_KEYS.map((key) => [key, sourceOf(key)])));
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function lineAndColumn(text: string, offset: number): { line: number; column: number } {
  const before = text.slice(0, offset);
  return {
    line: before.split("\n").length,
    column: offset - (before.lastIndexOf("\n") + 1) + 1,
  };
}

// Use printed error names because the const enum can't be referenced across packages.
const SYNTAX_ERROR_WORDING: Record<ReturnType<typeof printParseErrorCode>, string> = {
  InvalidSymbol: "Unexpected character",
  InvalidNumberFormat: "Invalid number",
  PropertyNameExpected: "Missing setting name in double quotes",
  ValueExpected: "Missing value",
  ColonExpected: "Missing colon",
  CommaExpected: "Missing comma",
  CloseBraceExpected: "Missing closing }",
  CloseBracketExpected: "Missing closing ]",
  EndOfFileExpected: "Unexpected text after the closing }",
  InvalidCommentToken: "Invalid comment",
  UnexpectedEndOfComment: "Unclosed comment",
  UnexpectedEndOfString: "Unclosed string",
  UnexpectedEndOfNumber: "Incomplete number",
  InvalidUnicode: "Invalid Unicode escape",
  InvalidEscapeCharacter: "Invalid escape character",
  InvalidCharacter: "Invalid character in a string",
  "<unknown ParseErrorCode>": "Syntax error",
};

/** The first mistake in strict JSON, for a file that isn't settings. Null when there's none. */
export function findSyntaxError(text: string): { line: number; problem: string } | null {
  const errors: ParseError[] = [];
  parse(text, errors, { allowTrailingComma: false, disallowComments: true });
  const error = errors[0];
  if (!error) return null;
  const wording = SYNTAX_ERROR_WORDING[printParseErrorCode(error.error)];
  // What's missing belongs after the last text, and the error points at the text that follows.
  const isMissing = /^Missing (?:comma|colon|closing)/u.test(wording);
  const offset = isMissing ? text.slice(0, error.offset).trimEnd().length : error.offset;
  const problem = wording.charAt(0).toLowerCase() + wording.slice(1);
  return { line: lineAndColumn(text, offset).line, problem };
}

function syntaxErrorMessage(text: string, error: ParseError, line: number, column: number): string {
  const wording = SYNTAX_ERROR_WORDING[printParseErrorCode(error.error)];
  // Errors such as a missing value or closing brace point past the last character.
  const atEnd = text.slice(error.offset).trim() === "";
  return atEnd
    ? `${wording} at the end of the file.`
    : `${wording} on line ${line}, column ${column}.`;
}

function unknownIconRoleMessage(theme: string, role: string): string {
  return `Unknown icon role "${role}" in appearance.iconOverrides.${theme} is ignored.`;
}

/** Role IDs in `appearance.iconOverrides` that the icon role registry doesn't list. */
export function unknownIconRoles(
  overrides: NidoSettings["appearance.iconOverrides"],
): Array<{ theme: string; role: string }> {
  return Object.entries(overrides).flatMap(([theme, roles]) =>
    Object.keys(roles)
      .filter((role) => !isIconRoleId(role))
      .map((role) => ({ theme, role })),
  );
}

function withoutUnknownIconRoles(
  overrides: NidoSettings["appearance.iconOverrides"],
): NidoSettings["appearance.iconOverrides"] {
  return Object.fromEntries(
    Object.entries(overrides).map(([theme, roles]) => [
      theme,
      Object.fromEntries(Object.entries(roles).filter(([role]) => isIconRoleId(role))),
    ]),
  );
}

export function firstIssueMessage(error: z.ZodError): string {
  return error.issues[0]?.message ?? "Invalid value";
}

/** Defaults for every key, with the issues that made the text unusable. */
export function unreadableSettings(issues: SettingsIssue[]): EvaluatedSettings {
  return {
    readable: false,
    values: NidoSettingsSchema.parse({}),
    sources: sourcesFor(() => "default"),
    issues,
    declaredSourceLimits: sourceLimitsOf(NidoSettingsSchema.parse({})),
  };
}

/**
 * Report invalid values under the client-qualified label and return undefined so the caller can
 * fall back.
 */
function acceptedValue(
  key: SettingKey,
  value: unknown,
  label: string,
  fallback: string,
  issues: SettingsIssue[],
): unknown {
  const result = settingSchema(key).safeParse(value);
  if (!result.success) {
    // The only custom check is the `files.hide` pattern check.
    const badPattern = result.error.issues[0]?.code === "custom";
    issues.push({
      severity: "error",
      code: badPattern ? "invalid-pattern" : "invalid-value",
      key,
      message: `${label}: ${firstIssueMessage(result.error)}. ${fallback}`,
    });
    return undefined;
  }
  if (key !== "appearance.iconOverrides") return result.data;
  const overrides = NidoSettingsSchema.shape[key].parse(result.data);
  for (const { theme, role } of unknownIconRoles(overrides)) {
    issues.push({
      severity: "warning",
      code: "unknown-icon-role",
      key,
      message: unknownIconRoleMessage(theme, role),
    });
  }
  return withoutUnknownIconRoles(overrides);
}

/** Use the old order for the left panel and keep Details on the right. */
function acceptOldActivityBarOrder(
  value: unknown,
  accepted: Record<string, unknown>,
  issues: SettingsIssue[],
): void {
  const result = OldActivityBarOrderSchema.safeParse(value);
  if (result.success) {
    accepted["layout.views"] = { ...defaultPanelLayout(), left: result.data };
    return;
  }
  issues.push({
    severity: "error",
    code: "invalid-value",
    key: OLD_ACTIVITY_BAR_ORDER_KEY,
    message: `${OLD_ACTIVITY_BAR_ORDER_KEY}: ${firstIssueMessage(result.error)}. Using the default.`,
  });
}

function sourceLimitsOf(values: NidoSettings): SourceLimits {
  return {
    "source.warnAboveMB": values["source.warnAboveMB"],
    "source.downloadOnlyAboveMB": values["source.downloadOnlyAboveMB"],
  };
}

/**
 * Report crossed limits and use both defaults at runtime. Return the declared pair for validating
 * edits.
 */
function withoutCrossedSourceLimits(
  accepted: Record<string, unknown>,
  issues: SettingsIssue[],
): SourceLimits {
  const declared = sourceLimitsOf(NidoSettingsSchema.parse(accepted));
  const downloadOnly = declared["source.downloadOnlyAboveMB"];
  const problem = sourceLimitProblem("source.downloadOnlyAboveMB", downloadOnly, declared);
  if (problem) {
    delete accepted["source.warnAboveMB"];
    delete accepted["source.downloadOnlyAboveMB"];
    issues.push({
      severity: "error",
      code: "invalid-value",
      key: problem.key,
      message: `${problem.key}: ${downloadOnly} MB is ${sourceLimitRelation(problem)}. Both limits use their defaults.`,
    });
  }
  return declared;
}

function isClientBlockKey(key: string): boolean {
  return key.startsWith("[") && key.endsWith("]");
}

/** The usable values of one client block, such as `"[cli]"`. Other keys are reported and ignored. */
function clientBlockValues(
  block: string,
  value: unknown,
  issues: SettingsIssue[],
): Record<string, unknown> {
  if (!isPlainObject(value)) {
    issues.push({
      severity: "error",
      code: "invalid-value",
      key: block,
      message: `${block} must be an object. It is ignored.`,
    });
    return {};
  }
  const accepted: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (!isSettingKey(key)) {
      issues.push({
        severity: "warning",
        code: "unknown-key",
        key,
        message: `Unknown setting "${key}" in ${block} is ignored.`,
      });
    } else if (!isClientOverridableKey(key)) {
      issues.push({
        severity: "warning",
        code: "not-client-overridable",
        key,
        message: `${key} is the same for every client, so it is ignored in ${block}.`,
      });
    } else {
      const usable = acceptedValue(key, entry, `${block} ${key}`, "It is ignored.", issues);
      if (usable !== undefined) accepted[key] = usable;
    }
  }
  return accepted;
}

/**
 * Accepts JSON with comments. An invalid value falls back to its own key's default and leaves
 * the other keys alone. Unknown keys are reported, never removed. A client's block wins over the
 * shared values, one whole key at a time.
 */
export function evaluateSettingsText(
  rawText: string,
  client: SettingClient | null = null,
): EvaluatedSettings {
  const text = rawText.startsWith(BYTE_ORDER_MARK) ? rawText.slice(1) : rawText;
  const errors: ParseError[] = [];
  const parsed: unknown = parse(text, errors, PARSE_OPTIONS);
  const syntaxError = errors[0];
  if (syntaxError) {
    const { line, column } = lineAndColumn(text, syntaxError.offset);
    return unreadableSettings([
      {
        severity: "error",
        code: "syntax-error",
        line,
        column,
        message: syntaxErrorMessage(text, syntaxError, line, column),
      },
    ]);
  }

  const root = parsed === undefined ? {} : parsed;
  if (typeof root !== "object" || root === null || Array.isArray(root)) {
    return unreadableSettings([
      {
        severity: "error",
        code: "not-an-object",
        message: "settings.json must contain one JSON object.",
      },
    ]);
  }

  const issues: SettingsIssue[] = [];
  const accepted: Record<string, unknown> = {};
  let clientValues: Record<string, unknown> = {};
  const entries: Array<[string, unknown]> = Object.entries(root);
  for (const [key, value] of entries) {
    if (key === "$schema") continue;
    if (isClientBlockKey(key)) {
      const known = SETTING_CLIENTS.find((name) => clientBlockKey(name) === key);
      if (!known) {
        issues.push({
          severity: "warning",
          code: "unknown-client",
          key,
          message: `Unknown client block ${key} is ignored. Use [web] or [cli].`,
        });
        continue;
      }
      const values = clientBlockValues(key, value, issues);
      if (known === client) clientValues = values;
      continue;
    }
    if (key === OLD_ACTIVITY_BAR_ORDER_KEY && !Object.hasOwn(root, "layout.views")) {
      acceptOldActivityBarOrder(value, accepted, issues);
      continue;
    }
    if (!isSettingKey(key)) {
      issues.push({
        severity: "warning",
        code: "unknown-key",
        key,
        message: `Unknown setting "${key}" is ignored.`,
      });
      continue;
    }
    const usable = acceptedValue(key, value, key, "Using the default.", issues);
    if (usable !== undefined) accepted[key] = usable;
  }

  const declaredSourceLimits = withoutCrossedSourceLimits(accepted, issues);
  return {
    readable: true,
    values: NidoSettingsSchema.parse({ ...accepted, ...clientValues }),
    sources: sourcesFor((key) =>
      Object.hasOwn(clientValues, key)
        ? "client"
        : Object.hasOwn(accepted, key)
          ? "file"
          : "default",
    ),
    issues,
    declaredSourceLimits,
  };
}
