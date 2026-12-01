// Search checks on what the server sends: HTTP status, headers and the raw HTML, read through the
// request fixture with no JavaScript run, the way a crawler that runs no script sees the site.
// Each page is fetched as a browser, as Googlebot and as an HTML-limited bot, because Next.js
// places metadata, and can pick the status, by user agent.
// Checked elsewhere, not here: accessibility (e2e/a11y.spec.ts); heading counts, headers on the
// production host and whether structured data matches the visible text (the groundwork:seo skill's
// audits and launch checklist).
import { expect, test, type APIRequestContext } from "@playwright/test";
import {
  AI_TRAINING,
  APP_LINKS,
  isIndexableEnv,
  LOCALES,
  PAGE_TYPES,
  SITE_ORIGIN,
  TRAILING_SLASH,
  VERIFICATION_META,
  type PageType,
} from "../src/seo/site";
// Add every public page type to PAGE_TYPES in src/seo/site.ts; if the registry lives elsewhere, change the import above.

const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36";
// Google's Googlebot smartphone string. Next.js serves anything holding the Googlebot token as a bot
// that runs scripts, so request-time metadata streams into the body for it as for a browser.
const GOOGLEBOT_UA =
  "Mozilla/5.0 (Linux; Android 6.0.1; Nexus 5X Build/MMB29P) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Mobile Safari/537.36 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)";
// Google-InspectionTool (URL Inspection, Rich Results Test) is on Next.js's list of HTML-limited bots,
// which get the metadata in the head and can get another status than Googlebot.
const HTML_LIMITED_UA = "Mozilla/5.0 (compatible; Google-InspectionTool/1.0)";
const UAS = [
  { name: "browser", ua: BROWSER_UA },
  { name: "Googlebot", ua: GOOGLEBOT_UA },
  { name: "HTML-limited bot", ua: HTML_LIMITED_UA },
] as const;

const CHECKED = PAGE_TYPES.filter((t) => t.e2e);
const INDEXED = CHECKED.filter((t) => t.indexed);
const MISSING = CHECKED.flatMap((t) => (t.missingSample === undefined ? [] : [t.missingSample]));
const ORIGIN = originOf(SITE_ORIGIN);
const BASE = "http://e2e.invalid";

type Answer = { status: number; headers: { [name: string]: string }; body: string };
type Attrs = { [name: string]: string | undefined };

// One request, never following a redirect, so a redirect shows as its own status and location.
async function get(
  request: APIRequestContext,
  path: string,
  ua: string,
  headers: { [name: string]: string } = {},
): Promise<Answer> {
  const response = await request.get(path, { headers: { ...headers, "user-agent": ua }, maxRedirects: 0 });
  return { status: response.status(), headers: response.headers(), body: await response.text() };
}

// A path in the registry's slash style. The root keeps its slash, and a last segment holding a dot
// (a file name such as /sitemap.xml) never gets one, as Next.js answers in both slash modes.
function styled(path: string): string {
  if (path === "/") return path;
  const bare = path.replace(/\/+$/, "");
  if (bare === "") return "/";
  if (bare.slice(bare.lastIndexOf("/") + 1).includes(".")) return bare;
  return TRAILING_SLASH ? `${bare}/` : bare;
}

function otherSlashForm(path: string): string {
  const canonical = styled(path);
  return canonical.endsWith("/") ? canonical.slice(0, -1) : `${canonical}/`;
}

// URLs compare after the WHATWG parse, with every percent escape in upper case, so a sample written
// with a non-ASCII slug equals the percent-encoded form Next.js prints in a canonical or a sitemap.
function urlKey(url: string): string {
  return new URL(url).href.replace(/%[0-9a-f]{2}/gi, (hex) => hex.toUpperCase());
}

function sameUrl(a: string, b: string): boolean {
  try {
    return urlKey(a) === urlKey(b);
  } catch {
    return false;
  }
}

function pathKey(path: string): string {
  return new URL(path, BASE).pathname.replace(/%[0-9a-f]{2}/gi, (hex) => hex.toUpperCase());
}

function pageKey(path: string): string {
  return pathKey(styled(path));
}

function originOf(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    return "";
  }
}

// [param] is one segment, [...param] one or more.
function patternRegExp(pattern: string): RegExp {
  const segments = pathKey(pattern)
    .split("/")
    .filter((s) => s !== "");
  const parts = segments.map((s) => {
    if (/^\[\.\.\.[^\]/]+\]$/.test(s)) return "[^/]+(?:/[^/]+)*";
    if (/^\[[^\]/]+\]$/.test(s)) return "[^/]+";
    return s.replace(/[.*+?^$()|[\]\\]/g, "\\$&");
  });
  return parts.length === 0 ? /^\/$/ : new RegExp(`^/${parts.join("/")}/?$`);
}

function matchesPattern(path: string, pattern: string): boolean {
  return patternRegExp(pattern).test(pathKey(path));
}

const ENTITIES: { [name: string]: string } = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

function decode(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (whole: string, name: string) => {
    if (name.startsWith("#")) {
      const code = /^#x/i.test(name) ? Number.parseInt(name.slice(2), 16) : Number.parseInt(name.slice(1), 10);
      return Number.isFinite(code) && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    }
    return ENTITIES[name.toLowerCase()] ?? whole;
  });
}

function withoutElements(html: string, names: readonly string[]): string {
  let out = html.replace(/<!--[\s\S]*?-->/g, " ");
  for (const name of names) out = out.replace(new RegExp(`<${name}\\b[\\s\\S]*?<\\/${name}\\s*>`, "gi"), " ");
  return out;
}

// Tags outside scripts and styles: the framework's script payload repeats metadata as data, not as tags.
function markup(html: string): string {
  return withoutElements(html, ["script", "style"]);
}

function attributes(source: string): Attrs {
  const attrs: Attrs = {};
  for (const m of source.matchAll(/([^\s"'=<>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g)) {
    const key = (m[1] ?? "").toLowerCase();
    if (attrs[key] === undefined) attrs[key] = decode(m[2] ?? m[3] ?? m[4] ?? "");
  }
  return attrs;
}

function tags(html: string, name: string): Attrs[] {
  const re = new RegExp(`<${name}\\b((?:[^>"']|"[^"]*"|'[^']*')*)>`, "gi");
  return [...html.matchAll(re)].map((m) => attributes(m[1] ?? ""));
}

function relHas(attrs: Attrs, token: string): boolean {
  return (attrs.rel ?? "").toLowerCase().split(/\s+/).includes(token);
}

// The document before the first </head>; empty when there is none.
function head(html: string): string {
  const end = html.search(/<\/head\s*>/i);
  return end === -1 ? "" : html.slice(0, end);
}

// The first title wherever it sits: request-time pages stream their metadata into the body.
function titleOf(html: string): string {
  const m = /<title\b[^>]*>([\s\S]*?)<\/title\s*>/i.exec(withoutElements(html, ["script", "style", "svg"]));
  return decode(m?.[1] ?? "")
    .replace(/\s+/g, " ")
    .trim();
}

function metaContent(html: string, key: string): string {
  const found = tags(markup(html), "meta").find((a) =>
    [a.name, a.property].some((v) => (v ?? "").toLowerCase() === key.toLowerCase()),
  );
  return (found?.content ?? "").trim();
}

function canonicals(html: string): string[] {
  return tags(markup(html), "link")
    .filter((a) => relHas(a, "canonical"))
    .map((a) => a.href ?? "");
}

// Contents of robots metas, the general one and Googlebot's own.
function robotsMetas(html: string): string[] {
  return tags(markup(html), "meta")
    .filter((a) => ["robots", "googlebot"].includes((a.name ?? "").toLowerCase()))
    .map((a) => a.content ?? "");
}

// "noindex" or "none", alone or after a "<bot>:" prefix as an X-Robots-Tag header may write it.
function holdsNoindex(value: string): boolean {
  return value.split(/[,\n]/).some((part) => {
    const directive = part
      .trim()
      .toLowerCase()
      .replace(/^(?!max-)[a-z0-9_-]+:\s*/, "");
    return directive === "noindex" || directive === "none";
  });
}

function jsonLd(html: string): string[] {
  const re = /<script\b((?:[^>"']|"[^"]*"|'[^']*')*)>([\s\S]*?)<\/script\s*>/gi;
  return [...html.replace(/<!--[\s\S]*?-->/g, " ").matchAll(re)]
    .filter((m) => (attributes(m[1] ?? "").type ?? "").trim().toLowerCase() === "application/ld+json")
    .map((m) => m[2] ?? "");
}

function anchors(html: string): string[] {
  return tags(markup(html), "a").flatMap((a) => (a.href === undefined ? [] : [a.href]));
}

// Page keys of the links that stay on the site's origin.
function linkedPages(html: string, from: string): string[] {
  const keys: string[] = [];
  for (const href of anchors(html)) {
    try {
      const url = new URL(href, `${SITE_ORIGIN}${styled(from)}`);
      if (url.origin === ORIGIN) keys.push(pageKey(url.pathname));
    } catch {
      // not a URL: no page to count
    }
  }
  return keys;
}

// Visible text of the body: no scripts, styles, templates or drawings, no title (Next.js streams the
// title into the body on request-time pages, and it is not page text), no tags, whitespace collapsed.
function bodyText(html: string): string {
  const start = html.search(/<body\b/i);
  const body = start === -1 ? html.slice(head(html).length) : html.slice(start);
  return decode(withoutElements(body, ["script", "style", "template", "svg", "title"]).replace(/<[^>]*>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

function parseJson(text: string): { ok: true; value: unknown } | { ok: false } {
  try {
    const value: unknown = JSON.parse(text);
    return { ok: true, value };
  } catch {
    return { ok: false };
  }
}

function isRecord(value: unknown): value is { [key: string]: unknown } {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// The objects of one JSON-LD block: the block itself, the elements of an array, or the nodes of an
// @graph, each node taking the outer @context unless it names its own.
function jsonLdItems(value: unknown): unknown[] {
  return (Array.isArray(value) ? value : [value]).flatMap((item) => {
    const graph = isRecord(item) ? item["@graph"] : undefined;
    if (!isRecord(item) || !Array.isArray(graph)) return [item];
    const context = item["@context"];
    return graph.map((node: unknown) =>
      isRecord(node) && node["@context"] === undefined ? { ...node, "@context": context } : node,
    );
  });
}

function hasType(item: { [key: string]: unknown }, type: string): boolean {
  const value = item["@type"];
  return value === type || (Array.isArray(value) && value.includes(type));
}

function filled(value: unknown): boolean {
  return typeof value === "string" && value.trim() !== "";
}

function robotsGroups(text: string): { agents: string[]; disallowsAll: boolean }[] {
  const groups: { agents: string[]; disallowsAll: boolean }[] = [];
  let current: { agents: string[]; disallowsAll: boolean } | undefined;
  let inRules = false;
  for (const raw of text.split(/\r?\n/)) {
    const m = /^([a-z-]+)[ \t]*:[ \t]*(.*)$/i.exec(raw.replace(/#.*/, "").trim());
    if (!m) continue;
    const key = (m[1] ?? "").toLowerCase();
    const value = (m[2] ?? "").trim();
    if (key === "user-agent") {
      if (current === undefined || inRules) {
        current = { agents: [], disallowsAll: false };
        groups.push(current);
        inRules = false;
      }
      current.agents.push(value.toLowerCase());
    } else if (key === "allow" || key === "disallow" || key === "crawl-delay") {
      inRules = true;
      if (current !== undefined && key === "disallow" && (value === "/" || value === "/*")) current.disallowsAll = true;
    }
  }
  return groups;
}

function locs(xml: string): string[] {
  return [...xml.matchAll(/<loc>([\s\S]*?)<\/loc>/gi)].map((m) => decode(m[1] ?? "").trim());
}

function homeSample(): string {
  const home = PAGE_TYPES.find((t) => t.type === "home");
  expect(home, 'PAGE_TYPES has a "home" type').toBeDefined();
  return home?.sample ?? "/";
}

// In the slash style, so the slash redirect does not answer before the 404.
function unknownPath(): string {
  return styled(`/e2e-no-such-page-${Date.now()}`);
}

function samplesOf(types: readonly PageType[]): string[] {
  return types.map((t) => t.sample);
}

test("the route registry is filled in", () => {
  expect(SITE_ORIGIN, "SITE_ORIGIN is an https origin with no path").toMatch(/^https:\/\/[a-z0-9.-]+(:\d+)?$/);
  expect(SITE_ORIGIN, "SITE_ORIGIN is the production origin from the ADR").not.toBe("https://www.example.com");
  const names = PAGE_TYPES.map((t) => t.type);
  expect(new Set(names).size, "page type names are unique").toBe(names.length);
  for (const name of names) expect(name, "a page type name").toMatch(/^[a-z0-9-]+$/);
  const homes = PAGE_TYPES.filter((t) => t.type === "home");
  expect(homes.length, 'exactly one page type is "home"').toBe(1);
  expect(homes.every((t) => t.indexed && t.e2e), "home is indexed and checked in e2e").toBe(true);
  for (const t of PAGE_TYPES) {
    for (const path of t.missingSample === undefined ? [t.sample] : [t.sample, t.missingSample]) {
      expect(path.startsWith("/"), `${t.type}: ${path} starts with /`).toBe(true);
      expect(path, `${t.type}: ${path} is in the slash style`).toBe(styled(path));
      expect(matchesPattern(path, t.pattern), `${t.type}: ${path} matches ${t.pattern}`).toBe(true);
    }
    // A page type with a [param] segment needs a missing record to probe, or its 404 goes unchecked.
    if (t.e2e && t.pattern.includes("[")) {
      expect(t.missingSample, `${t.type}: a dynamic type checked in e2e has a missingSample`).toBeDefined();
    }
  }
  expect(INDEXED.length, "at least one indexed type is checked in e2e").toBeGreaterThan(0);
  expect(AI_TRAINING.allow, "AI_TRAINING refuses agents exactly when allow is false").toBe(
    AI_TRAINING.agents.length === 0,
  );
  const checked = CHECKED.map((t) => pathKey(t.sample));
  for (const locale of LOCALES) {
    expect(checked, `${locale.code}: its sample is the sample of a type checked in e2e`).toContain(
      pathKey(locale.sample),
    );
  }
  expect(LOCALES.length === 0 || LOCALES.length >= 2, "LOCALES is empty or lists at least two languages").toBe(true);
  // A near miss in production shows as noindex, which the launch checklist catches; never as an indexed staging site.
  expect(isIndexableEnv("production")).toBe(true);
  for (const env of [undefined, "", "Production", "prod", "staging", "preview", "test"]) {
    expect(isIndexableEnv(env), `isIndexableEnv(${JSON.stringify(env)})`).toBe(false);
  }
});

test("indexed pages answer 200 HTML with no redirect, the same for every user agent", async ({ request }) => {
  for (const sample of samplesOf(INDEXED)) {
    const seen: { status: number; title: string; canonicals: string[] }[] = [];
    for (const { name, ua } of UAS) {
      const page = await get(request, styled(sample), ua);
      expect(page.status, `${sample} (${name}) status`).toBe(200);
      expect(page.headers["content-type"] ?? "", `${sample} (${name}) content-type`).toContain("text/html");
      expect(page.headers.location, `${sample} (${name}) location`).toBeUndefined();
      seen.push({ status: page.status, title: titleOf(page.body), canonicals: canonicals(page.body) });
    }
    for (const other of seen.slice(1)) expect(other, `${sample}: status, title and canonical per user agent`).toEqual(seen[0]);
  }
});

test("every page has a unique title and description, in the head for HTML-limited bots", async ({ request }) => {
  const titles = new Map<string, string>();
  const descriptions = new Map<string, string>();
  for (const sample of samplesOf(CHECKED)) {
    const page = await get(request, styled(sample), BROWSER_UA);
    const title = titleOf(page.body);
    const description = metaContent(page.body, "description");
    expect(title, `${sample} title`).not.toBe("");
    expect(description, `${sample} description`).not.toBe("");
    expect(titles.get(title), `${sample} title is also the title of`).toBeUndefined();
    expect(descriptions.get(description), `${sample} description is also the description of`).toBeUndefined();
    titles.set(title, sample);
    descriptions.set(description, sample);
    const limited = head((await get(request, styled(sample), HTML_LIMITED_UA)).body);
    expect(titleOf(limited), `${sample} (HTML-limited bot) title in the head`).not.toBe("");
    expect(metaContent(limited, "description"), `${sample} (HTML-limited bot) description in the head`).not.toBe("");
  }
});

test("indexed pages have one canonical on the production origin", async ({ request }) => {
  for (const sample of samplesOf(INDEXED)) {
    const found = canonicals((await get(request, styled(sample), BROWSER_UA)).body);
    expect(found.length, `${sample}: canonical links`).toBe(1);
    const expected = `${SITE_ORIGIN}${styled(sample)}`;
    expect(sameUrl(found[0] ?? "", expected), `${sample}: canonical ${found[0]} is ${expected}`).toBe(true);
  }
});

test("only the page types marked not indexed carry a noindex robots meta", async ({ request }) => {
  for (const t of CHECKED) {
    for (const { name, ua } of UAS) {
      const metas = robotsMetas((await get(request, styled(t.sample), ua)).body);
      expect(metas.some(holdsNoindex), `${t.sample} (${name}) has a noindex robots meta`).toBe(!t.indexed);
    }
  }
});

test("every page has text and a plain link to another registered page in its server HTML", async ({ request }) => {
  for (const sample of samplesOf(CHECKED)) {
    const page = await get(request, styled(sample), BROWSER_UA);
    expect(bodyText(page.body), `${sample}: text in the body`).not.toBe("");
    const self = pageKey(sample);
    const others = linkedPages(page.body, sample).filter(
      (key) => key !== self && PAGE_TYPES.some((t) => matchesPattern(key, t.pattern)),
    );
    expect(others.length, `${sample}: <a href> links to another registered page`).toBeGreaterThan(0);
    const hashRoutes = anchors(page.body).filter((href) => href.startsWith("#/") || href.startsWith("#!"));
    expect(hashRoutes, `${sample}: links that route by #`).toEqual([]);
  }
});

test("every JSON-LD block parses and names its context and type", async ({ request }) => {
  for (const sample of samplesOf(CHECKED)) {
    for (const block of jsonLd((await get(request, styled(sample), BROWSER_UA)).body)) {
      const parsed = parseJson(block);
      expect(parsed.ok, `${sample}: JSON-LD parses: ${block.slice(0, 80)}`).toBe(true);
      if (!parsed.ok) continue;
      for (const item of jsonLdItems(parsed.value)) {
        const named = isRecord(item) && item["@context"] !== undefined && item["@type"] !== undefined;
        expect(named, `${sample}: JSON-LD object has @context and @type: ${block.slice(0, 80)}`).toBe(true);
      }
    }
  }
});

test("indexed pages carry Open Graph and Twitter card tags", async ({ request }) => {
  for (const sample of samplesOf(INDEXED)) {
    const page = await get(request, styled(sample), BROWSER_UA);
    for (const key of ["og:title", "og:type", "og:url", "twitter:card"]) {
      expect(metaContent(page.body, key), `${sample}: ${key}`).not.toBe("");
    }
    expect(metaContent(page.body, "og:image"), `${sample}: og:image is an absolute https URL`).toMatch(/^https:\/\//);
  }
});

test("the home page has WebSite data, a non-SVG icon and the verification tags in its head", async ({ request }) => {
  const page = await get(request, styled(homeSample()), BROWSER_UA);
  const items = jsonLd(page.body).flatMap((block) => {
    const parsed = parseJson(block);
    return parsed.ok ? jsonLdItems(parsed.value) : [];
  });
  const website = items.some((item) => isRecord(item) && hasType(item, "WebSite") && filled(item.name) && filled(item.url));
  expect(website, "home: WebSite JSON-LD with name and url").toBe(true);
  const icons = tags(markup(page.body), "link").filter(
    (a) =>
      relHas(a, "icon") &&
      !/\.svg$/i.test((a.href ?? "").split(/[?#]/)[0] ?? "") &&
      (a.type ?? "").toLowerCase() !== "image/svg+xml",
  );
  expect(icons.length, "home: an icon link that is not SVG").toBeGreaterThan(0);
  const metas = tags(markup(head(page.body)), "meta");
  for (const v of VERIFICATION_META) {
    const found = metas.some((a) => a.name === v.name && a.content === v.content);
    expect(found, `home: verification meta ${v.name} in the head`).toBe(true);
  }
});

test("robots.txt names the sitemap, blocks no search engine and follows the AI training choice", async ({ request }) => {
  for (const { name, ua } of UAS) {
    const robots = await get(request, "/robots.txt", ua);
    expect(robots.status, `robots.txt (${name}) status`).toBe(200);
    expect(robots.headers["content-type"] ?? "", `robots.txt (${name}) content-type`).toContain("text/plain");
    expect(robots.headers.location, `robots.txt (${name}) location`).toBeUndefined();
    const sitemaps = robots.body
      .split(/\r?\n/)
      .flatMap((line) => {
        const m = /^sitemap[ \t]*:[ \t]*(.*)$/i.exec(line.trim());
        return m ? [(m[1] ?? "").trim()] : [];
      });
    expect(sitemaps, `robots.txt (${name}) Sitemap line`).toContain(`${SITE_ORIGIN}/sitemap.xml`);
    const groups = robotsGroups(robots.body);
    for (const agent of ["*", "googlebot", "bingbot", "yeti", "yandex", "baiduspider", "seznambot", "daum"]) {
      const blocked = groups.some((g) => g.agents.includes(agent) && g.disallowsAll);
      expect(blocked, `robots.txt (${name}) disallows / for ${agent}`).toBe(false);
    }
    for (const agent of AI_TRAINING.agents) {
      const own = groups.filter((g) => g.agents.includes(agent.toLowerCase()));
      if (AI_TRAINING.allow) {
        expect(own.some((g) => g.disallowsAll), `robots.txt (${name}) disallows / for ${agent}`).toBe(false);
      } else {
        expect(own.some((g) => g.disallowsAll), `robots.txt (${name}) has a Disallow: / group for ${agent}`).toBe(true);
      }
    }
  }
});

test("the sitemap index lists the static and database sitemaps, and the static one every indexed sample", async ({
  request,
}) => {
  const index = await get(request, "/sitemap.xml", BROWSER_UA);
  expect(index.status, "sitemap.xml status").toBe(200);
  expect(index.headers["content-type"] ?? "", "sitemap.xml content-type").toContain("application/xml");
  expect(index.headers.location, "sitemap.xml location").toBeUndefined();
  expect(index.body, "sitemap.xml is a sitemap index").toMatch(/<sitemapindex\b[\s\S]*<\/sitemapindex\s*>/);
  const children = locs(index.body);
  const staticChild = `${SITE_ORIGIN}/sitemaps/static/sitemap.xml`;
  expect(children.some((loc) => sameUrl(loc, staticChild)), `sitemap.xml lists ${staticChild}`).toBe(true);
  for (const t of PAGE_TYPES.filter((p) => p.indexed && !p.e2e)) {
    const prefix = `${SITE_ORIGIN}/sitemaps/${t.type}/`;
    expect(children.some((loc) => loc.startsWith(prefix)), `sitemap.xml lists a sitemap under ${prefix}`).toBe(true);
  }
  const child = await get(request, "/sitemaps/static/sitemap.xml", BROWSER_UA);
  expect(child.status, "static sitemap status").toBe(200);
  expect(child.body, "static sitemap is a urlset").toMatch(/<urlset\b[\s\S]*<\/urlset\s*>/);
  const listed = locs(child.body);
  for (const sample of samplesOf(INDEXED)) {
    const expected = `${SITE_ORIGIN}${styled(sample)}`;
    expect(listed.some((loc) => sameUrl(loc, expected)), `static sitemap lists ${expected}`).toBe(true);
  }
  const hidden = PAGE_TYPES.filter((t) => !t.indexed);
  for (const loc of listed) {
    expect(originOf(loc), `${loc} is on SITE_ORIGIN`).toBe(ORIGIN);
    const path = originOf(loc) === "" ? "" : new URL(loc).pathname;
    expect(path, `${loc} is in the slash style`).toBe(styled(path));
    const match = hidden.find((t) => matchesPattern(path, t.pattern));
    expect(match?.type, `${loc} belongs to a type that is not indexed`).toBeUndefined();
  }
});

test("an unknown path answers 404", async ({ request }) => {
  const path = unknownPath();
  expect((await get(request, path, BROWSER_UA)).status, `${path} status`).toBe(404);
});

test("a missing record answers 404, or 200 with a noindex robots meta", async ({ request }) => {
  test.skip(MISSING.length === 0, "no page type checked in e2e has a missingSample in src/seo/site.ts");
  for (const sample of MISSING) {
    for (const { name, ua } of UAS) {
      const page = await get(request, styled(sample), ua);
      // Next.js may print two robots metas on a not-found page; one noindex is what counts.
      const hidden = page.status === 404 || (page.status === 200 && robotsMetas(page.body).some(holdsNoindex));
      expect(hidden, `${sample} (${name}) answers 404, or 200 with noindex (got ${page.status})`).toBe(true);
    }
  }
});

test("outside production every response carries a noindex X-Robots-Tag header", async ({ request }) => {
  for (const path of [styled(homeSample()), unknownPath(), "/robots.txt", "/sitemap.xml"]) {
    const answer = await get(request, path, BROWSER_UA);
    expect(holdsNoindex(answer.headers["x-robots-tag"] ?? ""), `${path} X-Robots-Tag holds noindex`).toBe(true);
  }
});

test("the other slash form of a page answers one 308 to the canonical form", async ({ request }) => {
  for (const sample of samplesOf(CHECKED).filter((s) => s !== "/")) {
    const other = otherSlashForm(sample);
    const answer = await get(request, other, BROWSER_UA);
    expect(answer.status, `${other} status`).toBe(308);
    const target = new URL(answer.headers.location ?? "", `${BASE}${other}`);
    expect(pathKey(target.pathname), `${other} redirects to ${styled(sample)}`).toBe(pageKey(sample));
  }
});

test("a tracking query keeps the clean canonical", async ({ request }) => {
  for (const sample of samplesOf(INDEXED)) {
    const path = `${styled(sample)}${sample.includes("?") ? "&" : "?"}utm_source=e2e`;
    const page = await get(request, path, BROWSER_UA);
    expect(page.status, `${path} status`).toBe(200);
    const found = canonicals(page.body);
    const expected = `${SITE_ORIGIN}${styled(sample)}`;
    expect(found.length === 1 && sameUrl(found[0] ?? "", expected), `${path}: canonical is ${expected}`).toBe(true);
  }
});

test("language versions link each other, and the language never moves robots or sitemaps", async ({ request }) => {
  if (LOCALES.length === 0) {
    const home = await get(request, styled(homeSample()), BROWSER_UA);
    const hreflang = tags(markup(home.body), "link").filter((a) => a.hreflang !== undefined);
    expect(hreflang, "a one-language site has no hreflang link").toEqual([]);
    return;
  }
  for (const locale of LOCALES) {
    const page = await get(request, styled(locale.sample), BROWSER_UA);
    expect(tags(page.body, "html")[0]?.lang, `${locale.sample}: <html lang>`).toBe(locale.code);
    const linked = linkedPages(page.body, locale.sample);
    for (const other of LOCALES.filter((l) => l !== locale)) {
      expect(linked, `${locale.sample} links ${other.sample}`).toContain(pageKey(other.sample));
    }
  }
  const second = LOCALES[1]?.code ?? "";
  const plain = await get(request, "/", BROWSER_UA);
  const answers = [
    { name: `accept-language ${second}`, answer: await get(request, "/", BROWSER_UA, { "accept-language": second }) },
    { name: "Googlebot", answer: await get(request, "/", GOOGLEBOT_UA) },
  ];
  for (const { name, answer } of answers) {
    expect([answer.status, answer.headers.location ?? ""], `/ (${name}) answers as / with no language`).toEqual([
      plain.status,
      plain.headers.location ?? "",
    ]);
  }
  for (const path of ["/robots.txt", "/sitemap.xml"]) {
    const answer = await get(request, path, BROWSER_UA, { "accept-language": second });
    expect(answer.status, `${path} (accept-language ${second}) status`).toBe(200);
    expect(answer.headers.location, `${path} (accept-language ${second}) location`).toBeUndefined();
  }
});

test("app association files answer 200 JSON with no redirect", async ({ request }) => {
  test.skip(!APP_LINKS, "APP_LINKS is false in src/seo/site.ts");
  for (const path of ["/.well-known/apple-app-site-association", "/.well-known/assetlinks.json"]) {
    const answer = await get(request, path, BROWSER_UA);
    expect(answer.status, `${path} status`).toBe(200);
    expect(answer.headers["content-type"] ?? "", `${path} content-type`).toContain("application/json");
    expect(answer.headers.location, `${path} location`).toBeUndefined();
    expect(parseJson(answer.body).ok, `${path} parses as JSON`).toBe(true);
  }
});
