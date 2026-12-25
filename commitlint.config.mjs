export default {
  extends: ["@commitlint/config-conventional"],

  /*
   * Conventional Commit shape:
   *
   *   type(scope): subject
   *
   * Examples:
   *   feat(cli): add setup command
   *   fix(core): preserve backup paths
   *   docs: update setup guide
   *   chore(tooling): add commitlint
   *
   * Allowed types from @commitlint/config-conventional:
   *
   *   build     → changes to the build system, build tooling, or dependencies
   *   chore     → maintenance work that does not fit another type
   *   ci        → CI/CD configuration and workflow changes
   *   docs      → documentation-only changes
   *   feat      → a new feature or user-facing capability
   *   fix       → a bug fix
   *   perf      → a performance improvement
   *   refactor  → code restructuring without changing behavior
   *   revert    → reverts a previous commit
   *   style     → formatting/style-only changes with no logic change
   *   test      → adding or changing tests only
   *
   * Scope:
   *   - optional
   *   - not restricted to a fixed list by default
   *   - describes the affected area/package
   *
   * Common Nido scopes:
   *   cli       → apps/cli
   *   core      → packages/core
   *   api       → apps/api
   *   mcp       → apps/mcp
   *   web       → apps/web
   *   tooling   → repo tooling/configuration
   *   docs      → repository/project documentation
   *
   * Subject:
   *   - required
   *   - concise description of the change
   *   - no trailing period
   *
   * Header:
   *   - max 100 characters by default
   *
   * Body/footer:
   *   - optional
   *   - blank line before body/footer
   *
   * Breaking changes:
   *
   *   feat!: remove legacy setup API
   *
   * or:
   *
   *   feat(core): replace setup contract
   *
   *   BREAKING CHANGE: old setup consumers must migrate.
   */
};
