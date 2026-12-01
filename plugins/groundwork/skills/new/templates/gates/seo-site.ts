// The search facts of this site, in one file: the robots, sitemap and metadata code and
// e2e/seo.spec.ts read them from here, so no value is written twice.
// The values come from the search-visibility ADR in docs/adr/; change the ADR first, then this file.
// Every public page type gets a row in PAGE_TYPES. `pattern` names its route with [param] or
// [...param] segments, and exactly one type is "home". `e2e: false` marks a type whose sample needs
// the database, which the e2e run does not have.
// AI_TRAINING.agents lists the robots tokens refused when `allow` is false.
// LOCALES stays empty while the site has one language.
// APP_LINKS is true only when a native app opens public paths of this site.
// isIndexableEnv gets APP_ENV at run time, never a value fixed at build time.

export type PageType = { type: string; pattern: string; sample: string; missingSample?: string; indexed: boolean; e2e: boolean };

export const SITE_ORIGIN: string = "https://www.example.com";

export const TRAILING_SLASH: boolean = false;

export const PAGE_TYPES: readonly PageType[] = [{ type: "home", pattern: "/", sample: "/", indexed: true, e2e: true }];

export const VERIFICATION_META: readonly { name: string; content: string }[] = [];

export const AI_TRAINING: { allow: boolean; agents: readonly string[] } = { allow: true, agents: [] };

export const LOCALES: readonly { code: string; sample: string }[] = [];

export const APP_LINKS: boolean = false;

export function isIndexableEnv(env: string | undefined): boolean {
  return env === "production";
}
