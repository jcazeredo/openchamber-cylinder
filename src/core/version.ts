// The version of this build. scripts/build.mjs injects it from package.json;
// tests run the TypeScript directly, where it is "dev".

declare const __OC_VERSION__: string;

export const VERSION: string = typeof __OC_VERSION__ === 'string' ? __OC_VERSION__ : 'dev';
