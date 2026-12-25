// A story's `waitFor` and `findBy…` give up after 1s by default. On a busy CI machine, a page in
// a story can take longer to show, so a story failed on a wait that would have passed. Give them
// 4s, as `src/test/setup.ts` gives the unit tests.
export const storyWait = 4000;

// A whole-app story takes about 4s on an idle machine, but some ran past 30s on a CI machine
// shared with another job. Give each story 60s on CI, and 30s elsewhere so a stuck story still
// fails fast on a developer's machine.
export function storyTimeout(env: { CI?: string }) {
  return env.CI ? 60_000 : 30_000;
}
