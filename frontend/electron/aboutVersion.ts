// The version About Multiscale shows: the day the running web bundle was built, as Settings and the update toast say it
// (core/updates.ts buildVersion, which aboutVersion.test.ts keeps it the same as). A copy, since the web app's update code
// is no part of the main process.

export const buildVersion = (build: number): string => new Date(build * 1000).toISOString().slice(0, 10).replaceAll('-', '.');
