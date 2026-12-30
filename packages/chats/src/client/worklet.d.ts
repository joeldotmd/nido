/** Vite bundles the worklet separately and returns its URL. */
declare module "*?worker&url" {
  const url: string;
  export default url;
}
