import path from "node:path";

const APP_PAGE = path.join(import.meta.dirname, "../index.html");

export const isAppPage = (filename: string) => path.resolve(filename) === APP_PAGE;
