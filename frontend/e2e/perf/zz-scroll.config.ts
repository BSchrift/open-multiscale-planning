import base from './playwright.config';
const angle = process.env.ANGLE;
export default { ...base, testMatch: 'zz-scroll.spec.ts', outputDir: '../../test-results/perf/zz', projects: base.projects!.filter((p) => p.name === 'web-phone').map((p) => ({ ...p, testMatch: 'zz-scroll.spec.ts', use: { ...p.use, launchOptions: { args: [...(p.use!.launchOptions!.args ?? []), ...(angle ? [`--use-angle=${angle}`, '--enable-gpu'] : [])] } } })) };
