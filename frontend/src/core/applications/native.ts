/**
 * Apps that come with every environment: always installed, always in the dock. The server adds them to the apps of an
 * environment (backend `NATIVE_APPS`). They still follow the rights of each group, and Files needs server access.
 */
const NATIVE_APPS: readonly string[] = ["graph", "folders", "sources"];

export const isNativeApp = (appId: string): boolean => NATIVE_APPS.includes(appId);
