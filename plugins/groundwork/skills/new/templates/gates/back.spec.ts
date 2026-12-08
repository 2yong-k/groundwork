// Back navigation on a phone: an overlay (modal, sheet, drawer, full-screen panel) always has a way out and back closes
// it while the page stays; back, a reload or a revisit after a finishing flow (signup, login, logout, payment, password
// reset) never shows its form again or sends it twice.
// Add each overlay and finishing flow to OVERLAYS or FLOWS when it is built, by the rules of DESIGN.md 'Overlays and
// back'. No case skips: an entry this run cannot reach is a row of that section's table instead.
// An overlay with another closing control (Apply, Done) is listed once more with `close` set to that control.
// `fill` ends with any confirm overlay or menu that holds the finishing control already open; `back` is where the form
// page sends a finished user (a logout entry sets it to the login URL, allowing a query the guard adds, such as
// `?next=`).
// A flow reached by a link from another form sets `via`, which starts from a page before the first form (default START)
// and adds exactly one entry; more fails with 'a link between forms pushed an entry'.
// An overlay with a link or a save that leaves the page is also listed once as a flow: `form` is its page, `fill` opens
// it, `submit` follows the link, `back` is that page's URL and `unfinished` is the overlay.
// A `Where` function is the entry's prepare step (`Prepare`), not the package.json `prepare` script.
// `IGNORE_REQUESTS` holds telemetry paths only, never the flow's own endpoints.
// With Next.js `cacheComponents`, pages left by a soft navigation stay in the DOM, hidden: write locators with
// `getByRole` (which skips hidden elements) or add `.filter({ visible: true })`.
// If an opener is covered in a fresh context, an overlay opens by itself: make it a banner (`DESIGN.md` 'Overlays and
// back').
// Each prepare step makes its own account from testInfo plus a random part, with an @example.com address: workers run
// in parallel and the local database outlives a run. An entry that needs the database adds, first in the e2e list of
// scripts/check.json, the step that starts the local database the project's database tests use (with Supabase called
// directly, the db list's supabase start); CI then uses the runner's Docker.
// What this run cannot see:
// - the browser's own back skips entries pushed outside a user action and `goBack()` does not (the rule and the iOS
//   swipe check carry that)
// - Android back on a native `<dialog>` arrives as a close request (`cancel`), not as a history move
// - bfcache restores (`decideRestore`'s unit test and the hand check)
// - iOS swipe and Android hardware back (hand checks)
// - flows through an outside service (table rows)
// - an outside auth provider's own session (test mode has none)
// - a server that repeats a confirm on a GET return URL (the P1 server test)
// - an overlay that needs the provider SDK's wallet object (a row of the table)
// - a helper that does not drop its overlays on a route change (the next page keeps the scroll lock; the rule carries
//   that)
// - a finishing form submitted before hydration (a full-page POST that adds an entry even with
//   `redirect(url, 'replace')`; the form page's server-state check covers it)
import { devices, expect, type Locator, type Page, type TestInfo, test } from "@playwright/test";

type Prepare = (page: Page, testInfo: TestInfo) => Promise<string>; // the entry's prepare step: signs in through test mode or makes data, returns the URL
type Where = string | Prepare;               // a URL, or a prepare step
type Overlay = {
  name: string;
  at: Where;
  before?: (p: Page) => Promise<void>;        // opens the parent overlay
  opener: (p: Page) => Locator;
  overlay: (p: Page) => Locator;
  close: (p: Page) => Locator;
};
type Flow = {
  name: string;
  form: Where;                                // the form page (logout: a signed-in page with the logout control)
  start?: string;                             // the page opened before the form, a fixed path opened after `form` is resolved, so it shares its session; default START (logout: a second signed-in page)
  via?: (p: Page) => Promise<void>;           // clicks from start to the form
  fill?: (p: Page, testInfo: TestInfo) => Promise<void>; // earlier steps and the fields
  submit: (p: Page) => Promise<void>;         // the finishing action
  done: RegExp;                               // the URL after success
  back?: RegExp;                              // the URL back settles on; default: the URL recorded after goto(start)
  landed: (p: Page) => Locator;               // shown by the page back lands on
  unfinished: (p: Page) => Locator;           // shown only by the unfinished form (logout: only by a signed-in screen)
  revisited?: (p: Page) => Locator;           // shown when the form URL is opened again after success; absent = no revisit case
};

// A public page with no listed overlay or form.
const START = "/";
// Paths on this app's own origin that telemetry posts to, one comment each saying what posts there; case 6 does not
// count them.
const IGNORE_REQUESTS: RegExp[] = [];
// Each entry is added when the overlay or flow is built.
const OVERLAYS: Overlay[] = [];
const FLOWS: Flow[] = [];

test.use({ ...devices["Pixel 7"] });

type Mark = { url: string; length: number; index: number };

// The root layout sets data-hydrated once the page has hydrated; a click before that does nothing.
async function ready(page: Page): Promise<void> {
  await expect(
    page.locator("html[data-hydrated]"),
    "html[data-hydrated] is missing: the root layout sets data-hydrated on <html> in an effect once the page has hydrated",
  ).toBeAttached();
}

// The URL, the history length and the index of the current entry (Navigation API, read without its lib types).
async function mark(page: Page): Promise<Mark> {
  const read = await page.evaluate(() => ({
    length: history.length,
    index: (window as Window & { navigation?: { currentEntry: { index: number } | null } }).navigation?.currentEntry
      ?.index,
  }));
  if (read.index === undefined) throw new Error("navigation.currentEntry is missing: this spec runs in Chromium");
  return { url: page.url(), length: read.length, index: read.index };
}

// A prepare step runs once per case; its URL is reused for the rest of the case.
async function resolve(where: Where, page: Page, testInfo: TestInfo): Promise<string> {
  return typeof where === "string" ? where : where(page, testInfo);
}

// Opening the entry must add exactly one history entry after START (or the flow's start).
function oneEntry(before: Mark, after: Mark, label: "START" | "start", via: boolean): void {
  if (via && after.length > before.length + 1) throw new Error("a link between forms pushed an entry");
  if (after.url === before.url || after.length !== before.length + 1) {
    throw new Error(
      `${label} lands where this entry does, or opening the entry added no history entry: point ${label} at another page with no listed overlay or form`,
    );
  }
}

async function openOverlay(o: Overlay, page: Page, testInfo: TestInfo): Promise<{ start: Mark; at: Mark }> {
  const atUrl = await resolve(o.at, page, testInfo);
  await page.goto(START);
  await ready(page);
  const start = await mark(page);
  await page.goto(atUrl);
  await ready(page);
  let at = await mark(page);
  oneEntry(start, at, "START", false);
  if (o.before) {
    await o.before(page);
    await ready(page);
    at = await mark(page);
  }
  await ready(page);
  await o.opener(page).click();
  return { start, at };
}

async function finishFlow(f: Flow, page: Page, testInfo: TestInfo): Promise<{ start: Mark; formUrl: string }> {
  const formUrl = await resolve(f.form, page, testInfo);
  await page.goto(f.start ?? START);
  await ready(page);
  const start = await mark(page);
  if (f.via) {
    await f.via(page);
  } else {
    await page.goto(formUrl);
  }
  await ready(page);
  const form = await mark(page);
  oneEntry(start, form, f.start ? "start" : "START", f.via !== undefined);
  await f.fill?.(page, testInfo);
  const length = await page.evaluate(() => history.length);
  await ready(page);
  await f.submit(page);
  await expect(page).toHaveURL(f.done);
  await ready(page);
  if ((await page.evaluate(() => history.length)) !== length) {
    throw new Error("success pushed a history entry: navigate with replace");
  }
  return { start, formUrl };
}

// Cases 3 and 4: the overlay closes, nothing moves history a second time, and the next back leaves the page.
async function closesInPlace(o: Overlay, page: Page, testInfo: TestInfo, closeIt: () => Promise<void>): Promise<void> {
  const { start, at } = await openOverlay(o, page, testInfo);
  await expect(o.overlay(page)).toBeVisible();
  await closeIt();
  await expect(o.overlay(page)).toBeHidden();
  await page.waitForTimeout(500);
  const after = await mark(page);
  expect(after.index, "history index after closing: a second back would have left the page").toBe(at.index);
  expect(after.url).toBe(at.url);
  await page.goBack();
  await ready(page);
  if (o.before) {
    await page.goBack();
    await ready(page);
  }
  await expect(page).toHaveURL(start.url);
}

for (const o of OVERLAYS) {
  test(`1. Opens with a way out: ${o.name}`, async ({ page }, testInfo) => {
    await openOverlay(o, page, testInfo);
    const overlay = o.overlay(page);
    await expect(overlay).toBeVisible();
    const focusInside = () => overlay.evaluate((el) => el.contains(document.activeElement));
    await expect.poll(focusInside, { message: "focus is inside the overlay" }).toBe(true);
    const close = o.close(page);
    await expect(close).toBeVisible();
    await expect(close).toBeInViewport({ ratio: 1 });
    const box = await close.boundingBox();
    expect(box?.width ?? 0, "close button width").toBeGreaterThanOrEqual(44);
    expect(box?.height ?? 0, "close button height").toBeGreaterThanOrEqual(44);
  });

  test(`2. Back closes it, the page stays: ${o.name}`, async ({ page }, testInfo) => {
    const { at } = await openOverlay(o, page, testInfo);
    await expect(o.overlay(page)).toBeVisible();
    await page.goBack();
    await ready(page);
    await expect(o.overlay(page)).toBeHidden();
    expect((await mark(page)).index, "history index after back: back left the page").toBe(at.index);
    await expect(page).toHaveURL(at.url);
    await expect(o.opener(page)).toBeFocused();
    if (o.before) await expect(o.opener(page)).toBeVisible();
  });

  test(`3. The close button leaves no extra entry: ${o.name}`, async ({ page }, testInfo) => {
    await closesInPlace(o, page, testInfo, async () => {
      await ready(page);
      await o.close(page).click();
    });
  });

  test(`4. Escape closes it: ${o.name}`, async ({ page }, testInfo) => {
    await closesInPlace(o, page, testInfo, () => page.keyboard.press("Escape"));
  });
}

for (const f of FLOWS) {
  test(`5. Back after finishing does not show the form: ${f.name}`, async ({ page }, testInfo) => {
    const { start } = await finishFlow(f, page, testInfo);
    await page.goBack();
    await expect(page).toHaveURL(f.back ?? start.url);
    await ready(page);
    await expect(f.landed(page)).toBeVisible();
    await expect(f.unfinished(page)).toHaveCount(0);
  });

  test(`6. Reload after finishing sends nothing: ${f.name}`, async ({ page }, testInfo) => {
    await finishFlow(f, page, testInfo);
    const origin = new URL(page.url()).origin;
    const sent: string[] = [];
    page.on("request", (request) => {
      const url = new URL(request.url());
      if (request.method() === "GET" || url.origin !== origin) return;
      if (IGNORE_REQUESTS.some((path) => path.test(url.pathname))) return;
      sent.push(`${request.method()} ${url.pathname}`);
    });
    await page.reload();
    await ready(page);
    await page.waitForTimeout(3_000);
    expect(sent, "requests other than GET to this app after the reload").toEqual([]);
    await expect(page).toHaveURL(f.done);
  });

  if (f.revisited) {
    const revisited = f.revisited;
    test(`7. Revisit: ${f.name}`, async ({ page }, testInfo) => {
      const { formUrl } = await finishFlow(f, page, testInfo);
      await page.goto(formUrl);
      await ready(page);
      await expect(revisited(page)).toBeVisible();
      await expect(f.unfinished(page)).toHaveCount(0);
    });
  }
}
