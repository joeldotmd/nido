/**
 * Git can return a normal exit code after skipping an unreadable `.gitignore`. Check stderr
 * for missed rules. A symlink warning is harmless because Git never follows linked `.gitignore`
 * files. Git must run with `LC_ALL=C`, or its messages may be translated.
 */
export function missedRules(stderr: string): boolean {
  return [...stderr.matchAll(/unable to access '.*': (.*)$/gmu)].some(
    ([, reason = ""]) => !/symbolic link/iu.test(reason),
  );
}
