// Old builds leave after a deploy: the page sends its build in a header, a minimum above the build reloads the tab
// once and then shows the notice, and a data call the server refuses with 426 does the same. Fill the three
// constants once. A case that sees no version header or no minimum read fails; none of them skips.
import { expect, type Page, type Request, test } from "@playwright/test";

// This app's client id, from the project's shared list of client ids.
const CLIENT = "web";
// A page that calls the API through the client helper as it loads (a call other than the minimum read).
const DATA_ROUTE = "/";
// The full-page notice shown when the tab is still outdated after its one reload.
const NOTICE = '[data-testid="version-notice"]';

const HEADER = "x-client-version";
const ABOVE_ANY_BUILD = 9_999_999_999;

// The minimum read, matched on the end of its path so a prefix, a query or a trailing slash does not matter.
function isVersionRead(url: URL): boolean {
  return /\/client[-_]version\/?$/.test(url.pathname);
}

// Documents the tab loads. A reload counts even when it starts before the first page fired its load event.
function countDocuments(page: Page): () => number {
  let documents = 0;
  page.on("request", (request: Request) => {
    if (request.isNavigationRequest() && request.frame() === page.mainFrame() && !request.redirectedFrom()) {
      documents++;
    }
  });
  return () => documents;
}

function minimumRows(minJs: number): string {
  return JSON.stringify([{ client: CLIENT, min_build: 0, min_js: minJs }]);
}

function answer(status: number, body: string) {
  return { status, contentType: "application/json", headers: { "cache-control": "no-store" }, body };
}

test("the page sends the build id the server wrote into the HTML", async ({ page, request }) => {
  // Read from the raw HTML: Next.js removes data-dpl-id from the live page once it hydrates.
  const html = await (await request.get("/")).text();
  const id = /<html[^>]*\sdata-dpl-id="(\d+)"/.exec(html)?.[1];
  expect(id, "the raw HTML of / has no data-dpl-id: next.config sets no deploymentId").toBeDefined();
  expect(Number(id)).toBeGreaterThanOrEqual(1_000_000_000);
  const sent = page.waitForRequest((r) => r.headers()[HEADER] !== undefined, { timeout: 15_000 }).catch(() => null);
  await page.goto(DATA_ROUTE, { waitUntil: "commit" });
  const header = (await sent)?.headers()[HEADER];
  expect(header, `no request from ${DATA_ROUTE} carried ${HEADER}`).toBeDefined();
  const [, client, build, js] = /^([a-z0-9-]+)\/(\d+)\/(\d+)$/.exec(header ?? "") ?? [];
  expect({ client, build, js }).toEqual({ client: CLIENT, build: "0", js: id });
});

test("a minimum above this build reloads the tab once, then shows the notice", async ({ page }) => {
  const documents = countDocuments(page);
  let reads = 0;
  await page.route(isVersionRead, (route) => {
    reads++;
    return route.fulfill(answer(200, minimumRows(ABOVE_ANY_BUILD)));
  });
  await page.goto(DATA_ROUTE, { waitUntil: "commit" });
  const message = `${DATA_ROUTE} never read the minimum`;
  await expect.poll(() => reads, { message, timeout: 15_000 }).toBeGreaterThan(0);
  await expect(page.locator(NOTICE)).toBeVisible({ timeout: 15_000 });
  await page.waitForTimeout(3_000);
  expect(documents(), "documents loaded: the first and one reload").toBe(2);
  await expect(page.locator(NOTICE)).toBeVisible();
});

test("a data call refused with 426 reloads the tab once, then shows the notice", async ({ page }) => {
  const documents = countDocuments(page);
  let refused = 0;
  await page.route(
    () => true,
    (route) => {
      const sent = route.request();
      if (isVersionRead(new URL(sent.url()))) return route.fulfill(answer(200, minimumRows(0)));
      if (sent.headers()[HEADER] === undefined) return route.fallback();
      refused++;
      return route.fulfill(answer(426, '{"code":"client_outdated"}'));
    },
  );
  await page.goto(DATA_ROUTE, { waitUntil: "commit" });
  const message = `no data call from ${DATA_ROUTE} carried ${HEADER}`;
  await expect.poll(() => refused, { message, timeout: 15_000 }).toBeGreaterThan(0);
  await expect(page.locator(NOTICE)).toBeVisible({ timeout: 15_000 });
  await page.waitForTimeout(3_000);
  expect(documents(), "documents loaded: the first and one reload").toBe(2);
});
