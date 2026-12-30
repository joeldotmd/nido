const HEIGHT = 300;

/** Simulate a phone keyboard by shrinking the visual viewport. */
export function fakeKeyboard() {
  let viewport = Object.assign(new EventTarget(), { height: 0, scale: 1, offsetTop: 0 });
  const resize = (height: number) => {
    viewport.height = height;
    viewport.dispatchEvent(new Event("resize"));
  };
  return {
    /** Use in `beforeEach`. The cleanup function restores the original viewport. */
    fake() {
      const real = Object.getOwnPropertyDescriptor(window, "visualViewport");
      viewport = Object.assign(new EventTarget(), {
        height: window.innerHeight,
        scale: 1,
        offsetTop: 0,
      });
      Object.defineProperty(window, "visualViewport", { value: viewport, configurable: true });
      return () => {
        if (real) Object.defineProperty(window, "visualViewport", real);
        else Reflect.deleteProperty(window, "visualViewport");
      };
    },
    // Read the height on each call because the window can resize mid-story.
    open: () => resize(window.innerHeight - HEIGHT),
    close: () => resize(window.innerHeight),
    /** Distance from the top of the window to the open keyboard. */
    top: () => window.innerHeight - HEIGHT,
  };
}
