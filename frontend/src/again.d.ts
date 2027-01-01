// A second copy of a module in a file of its own, for when the first doesn't load (platform/appUpdates.ts).
declare module '*/core/updates?again' {
  export const createUpdater: typeof import('./core/updates').createUpdater;
  export const overBridge: typeof import('./core/updates').overBridge;
}
