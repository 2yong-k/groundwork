// Same-origin crawler for the groundwork:seo skill: walks <a href> links in the raw HTML (no scripts run) on the
// start URL's scheme, host and port, one request at a time, honouring robots.txt, and reports what search engines
// would trip on. Node 22 built-ins only, one file; the syntax stays parseable by Node 18 so that an older Node
// reaches the version check at the top of main and prints one line instead of a syntax error.
//   node "<skill-dir>/crawl.mjs" <start-url> [--max 500] [--delay 500] [--sitemap <url>] [--json <file>] [--compare-ua]
// Exit 0 when the crawl ran (findings are data), 2 on bad input or an unreachable start, 3 on Node older than 22.
import { randomBytes } from 'node:crypto';
import { realpathSync, writeFileSync } from 'node:fs';
import { get as httpGet } from 'node:http';
import { get as httpsGet } from 'node:https';
import { relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';

export const USAGE = 'usage: node "<skill-dir>/crawl.mjs" <start-url> [--max 500] [--delay 500] [--sitemap <url>] [--json <file>] [--compare-ua]';

// The crawler's own agent, and the two Google agents --compare-ua imitates: Googlebot smartphone (Chrome major of the
// day it was checked) and Google-InspectionTool, which Next.js treats as HTML-limited and serves metadata in <head>.
export const UA = {
  own: 'groundwork-seo-crawl/1',
  googlebot: 'Mozilla/5.0 (Linux; Android 6.0.1; Nexus 5X Build/MMB29P) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Mobile Safari/537.36 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
  htmlLimited: 'Mozilla/5.0 (compatible; Google-InspectionTool/1.0)',
};
const ROBOTS_TOKEN = 'groundwork-seo-crawl';

const MIB = 1024 * 1024;
export const LIMITS = {
  max: { min: 1, max: 50000, default: 500 },
  delay: { min: 0, max: 60000, default: 500 },
  timeoutMs: 10000,
  pageBytes: 4 * MIB,
  pageWarnBytes: MIB,
  robotsBytes: 512000,
  robotsHops: 5,
  sitemapBytes: 10 * MIB,
  sitemapFiles: 50,
  sitemapUrls: 50000,
  redirectHops: 10,
  chainWarnHops: 3,
};

export const CODES = {
  error: ['robots-unreachable', 'fetch-failed', 'status-5xx', 'status-4xx', 'redirect-loop', 'soft-404-site',
    'sitemap-too-big', 'start-redirects-away'],
  warn: ['redirect-chain', 'soft-404-hint', 'noindex', 'canonical-elsewhere', 'canonical-multiple', 'title-missing',
    'title-duplicate', 'description-missing', 'description-duplicate', 'html-large', 'html-over-cap', 'jsonld-error',
    'hash-route', 'ua-differs', 'sitemap-unreached', 'sitemap-redirect', 'sitemap-error', 'sitemap-noindex',
    'sitemap-canonical-elsewhere', 'sitemap-unreadable', 'robots-large'],
  info: ['robots-missing', 'robots-blocked', 'redirect-offorigin', 'internal-redirect', 'canonical-missing',
    'metadata-in-body', 'sitemap-missing', 'sitemap-offorigin', 'page-cap'],
};

export class InputError extends Error {
  constructor(message) {
    super(message);
    this.name = 'InputError';
  }
}

// --- Command line ---

function intFlag(name, raw, bounds) {
  if (raw === undefined || !/^[0-9]+$/.test(raw)) throw new InputError(`--${name} needs a whole number`);
  const n = Number(raw);
  if (n < bounds.min || n > bounds.max) throw new InputError(`--${name} must be ${bounds.min} to ${bounds.max}`);
  return n;
}

function checkedUrl(raw, what) {
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new InputError(`${what} is not a URL: ${raw}`);
  }
  const why = refusal(url);
  if (why === 'scheme') throw new InputError(`${what} must be http or https: ${raw}`);
  if (why === 'credentials') throw new InputError(`${what} must not hold a user name or password`);
  return url;
}

/**
 * @param {string[]} argv the arguments after the script path
 * @returns {{start: string, max: number, delay: number, sitemap: string|null, json: string|null, compareUa: boolean}}
 */
export function parseCli(argv) {
  const out = { start: null, max: LIMITS.max.default, delay: LIMITS.delay.default, sitemap: null, json: null, compareUa: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--max') out.max = intFlag('max', argv[++i], LIMITS.max);
    else if (arg === '--delay') out.delay = intFlag('delay', argv[++i], LIMITS.delay);
    else if (arg === '--sitemap' || arg === '--json') {
      const value = argv[++i];
      if (value === undefined || value === '') throw new InputError(`${arg} needs a value`);
      out[arg.slice(2)] = value;
    } else if (arg === '--compare-ua') out.compareUa = true;
    else if (arg.startsWith('-')) throw new InputError(`unknown flag ${arg}`);
    else if (out.start !== null) throw new InputError(`one start URL only, got a second: ${arg}`);
    else out.start = arg;
  }
  if (out.start === null) throw new InputError('no start URL');
  const start = checkedUrl(out.start, 'the start URL');
  out.start = keyOf(start.href);
  if (out.sitemap !== null) {
    const sm = checkedUrl(out.sitemap, '--sitemap');
    if (sm.origin !== start.origin) throw new InputError(`--sitemap must be on ${start.origin}: ${out.sitemap}`);
    out.sitemap = keyOf(sm.href);
  }
  return out;
}

// --- URLs ---

/** Why a URL is never requested: a scheme other than http(s), or a user name or password in it. */
export function refusal(url) {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return 'scheme';
  if (url.username !== '' || url.password !== '') return 'credentials';
  return null;
}

export function sameOrigin(url, origin) {
  try {
    return new URL(url).origin === new URL(origin).origin;
  } catch {
    return false;
  }
}

const upperEscapes = (s) => s.replace(/%[0-9a-f]{2}/gi, (m) => m.toUpperCase());

/**
 * The page key of a link: absolute, fragment dropped, percent-escapes upper-cased (non-ASCII is percent-encoded by
 * URL itself), so a raw slug, its encoding and its lower-case encoding are one page.
 * @returns {{kind: 'url', url: string}|{kind: 'hash-route'}|{kind: 'skip'}}
 */
export function resolveLink(href, base) {
  // The lookbehind starts the trailing match only at the head of a run, so a long inner run is not rescanned.
  const h = String(href).replace(/^[\t\n\f\r ]+|(?<![\t\n\f\r ])[\t\n\f\r ]+$/g, '');
  if (h === '') return { kind: 'skip' };
  let url;
  try {
    url = new URL(h, base);
  } catch {
    return { kind: 'skip' };
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return { kind: 'skip' };
  if (url.hash.startsWith('#/') || url.hash.startsWith('#!')) return { kind: 'hash-route' };
  url.hash = '';
  return { kind: 'url', url: upperEscapes(url.href) };
}

const keyOf = (absolute) => resolveLink(absolute, absolute).url;

// --- robots.txt ---

/** Groups and Sitemap lines of a robots.txt; bytes past 512000 are ignored, as Google ignores them. */
export function parseRobots(text) {
  let body = String(text);
  if (Buffer.byteLength(body) > LIMITS.robotsBytes) body = Buffer.from(body).subarray(0, LIMITS.robotsBytes).toString('utf8');
  body = body.replace(/^\uFEFF/, '');
  const groups = [];
  const sitemaps = [];
  let group = null;
  let agentLine = false;
  for (const raw of body.split(/\r\n|\r|\n/)) {
    const line = raw.replace(/#.*$/, '').trim();
    const colon = line.indexOf(':');
    if (colon < 0) continue;
    const key = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();
    if (key === 'user-agent') {
      if (group === null || !agentLine) {
        group = { agents: [], rules: [] };
        groups.push(group);
      }
      group.agents.push(value.toLowerCase());
      agentLine = true;
      continue;
    }
    agentLine = false;
    if (key === 'sitemap') {
      if (value !== '') sitemaps.push(value);
    } else if ((key === 'allow' || key === 'disallow') && group !== null && value !== '') {
      group.rules.push({ allow: key === 'allow', pattern: value });
    }
  }
  return { groups, sitemaps };
}

// A rule pattern in the form paths take: non-ASCII percent-encoded, escapes upper-cased.
function normPattern(pattern) {
  let out = '';
  for (const ch of pattern) out += ch.charCodeAt(0) > 0x7f ? encodeURIComponent(ch) : ch;
  return upperEscapes(out);
}

// A pattern is literal parts between '*'; a final '$' anchors the end. Each middle part is found leftmost from where
// the last one ended (an indexOf scan, no backtracking), and the last part is checked at the end when anchored.
const patternParts = new Map();
function ruleMatches(pattern, pathQuery) {
  let rule = patternParts.get(pattern);
  if (rule === undefined) {
    const p = normPattern(pattern);
    const anchored = p.endsWith('$');
    rule = { parts: (anchored ? p.slice(0, -1) : p).split('*'), anchored };
    patternParts.set(pattern, rule);
  }
  const { parts, anchored } = rule;
  if (!pathQuery.startsWith(parts[0])) return false;
  if (parts.length === 1) return !anchored || pathQuery.length === parts[0].length;
  let at = parts[0].length;
  for (const part of parts.slice(1, -1)) {
    const found = pathQuery.indexOf(part, at);
    if (found < 0) return false;
    at = found + part.length;
  }
  const last = parts[parts.length - 1];
  return anchored ? pathQuery.length - last.length >= at && pathQuery.endsWith(last) : pathQuery.includes(last, at);
}

/**
 * Whether robots lets the token fetch a path (with its query). The token's own groups are used when any names it,
 * else the '*' groups, never both; the longest matching pattern wins and allow wins a tie. /robots.txt is always open.
 */
export function robotsAllows(robots, token, pathQuery) {
  if (pathQuery === '/robots.txt') return true;
  const name = (agent) => agent.split('/')[0].trim();
  const own = token.toLowerCase();
  let groups = robots.groups.filter((g) => g.agents.some((a) => name(a) === own));
  if (groups.length === 0) groups = robots.groups.filter((g) => g.agents.includes('*'));
  let best = null;
  for (const group of groups) {
    for (const rule of group.rules) {
      if (!ruleMatches(rule.pattern, pathQuery)) continue;
      const len = normPattern(rule.pattern).length;
      if (best === null || len > best.len || (len === best.len && rule.allow)) best = { len, allow: rule.allow };
    }
  }
  return best === null ? true : best.allow;
}

// --- HTML ---

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
function decode(s) {
  return s.replace(/&(#[xX][0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);/g, (m, e) => {
    if (e[0] === '#') {
      const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : m;
    }
    const v = ENTITIES[e.toLowerCase()];
    return v === undefined ? m : v;
  });
}

// A raw '<' ends an unquoted attribute run, so an unclosed tag fails at the next '<' and the scan stays linear.
const TAG = /<([a-zA-Z][a-zA-Z0-9:-]*)((?:[^<>"']|"[^"]*"|'[^']*')*)>/g;
const ATTR = /([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;

function attrsOf(text) {
  const attrs = {};
  for (const m of text.matchAll(ATTR)) {
    const name = m[1].toLowerCase();
    if (!(name in attrs)) attrs[name] = decode(m[2] ?? m[3] ?? m[4] ?? '');
  }
  return attrs;
}

const words = (s) => s.toLowerCase().split(/[\t\n\f\r ]+/).filter((w) => w !== '');
const textOf = (s) => decode(s.replace(/<[^<>]*>/g, '')).replace(/[\t\n\f\r ]+/g, ' ').trim();

/**
 * What a crawler reads from one HTML page, wherever the tags sit (Next.js may stream them into <body>): links (page
 * keys), hash-route hrefs, canonicals, robots metas (robots and googlebot), title, description, h1 count, hreflang
 * pairs, JSON-LD parse errors, and whether any of that metadata sits after the head.
 */
export function extractPage(html, pageUrl) {
  const jsonLdErrors = [];
  // Comments first, then script and style bodies (JSON-LD is parsed before it is blanked).
  let doc = String(html).replace(/<!--[\s\S]*?(?:-->|$)/g, ' ');
  doc = doc.replace(/<(script|style)\b((?:[^<>"']|"[^"]*"|'[^']*')*)>([\s\S]*?)(?:<\/\1\s*>|$)/gi, (m, tag, attrs, body) => {
    if (tag.toLowerCase() === 'script' && (attrsOf(attrs).type ?? '').trim().toLowerCase() === 'application/ld+json') {
      try {
        JSON.parse(body);
      } catch (err) {
        jsonLdErrors.push(err.message);
      }
    }
    return ' ';
  });
  const headEnd = [/<\/head\s*>/i, /<body[\s>/]/i].map((re) => doc.search(re)).filter((i) => i >= 0);
  const bodyAt = headEnd.length === 0 ? Infinity : Math.min(...headEnd);
  const out = {
    links: [], hashRoutes: [], canonical: [], metaRobots: [], title: null, description: null, h1Count: 0, hreflang: [],
    jsonLdErrors, metaInBody: false,
  };
  const resolved = (href) => {
    const r = resolveLink(href, pageUrl);
    return r.kind === 'url' ? r.url : href;
  };
  const seen = new Set();
  const title = /<title\b(?:[^<>"']|"[^"]*"|'[^']*')*>([\s\S]*?)(?:<\/title\s*>|$)/i.exec(doc);
  if (title !== null) {
    out.title = textOf(title[1]);
    if (title.index > bodyAt) out.metaInBody = true;
  }
  for (const m of doc.matchAll(TAG)) {
    const tag = m[1].toLowerCase();
    if (tag === 'h1') out.h1Count += 1;
    if (tag !== 'a' && tag !== 'link' && tag !== 'meta') continue;
    const a = attrsOf(m[2]);
    if (tag === 'a') {
      if (a.href === undefined) continue;
      const r = resolveLink(a.href, pageUrl);
      if (r.kind === 'hash-route') out.hashRoutes.push(a.href);
      else if (r.kind === 'url' && !seen.has(r.url)) {
        seen.add(r.url);
        out.links.push(r.url);
      }
      continue;
    }
    let meta = false;
    if (tag === 'link') {
      const rel = words(a.rel ?? '');
      if (rel.includes('canonical') && a.href !== undefined) {
        out.canonical.push(resolved(a.href));
        meta = true;
      }
      if (rel.includes('alternate') && a.hreflang !== undefined && a.href !== undefined) {
        out.hreflang.push({ lang: a.hreflang.trim(), href: resolved(a.href) });
      }
    } else {
      const name = (a.name ?? '').trim().toLowerCase();
      if ((name === 'robots' || name === 'googlebot') && a.content !== undefined) {
        out.metaRobots.push(a.content.trim());
        meta = true;
      } else if (name === 'description' && a.content !== undefined) {
        if (out.description === null) out.description = a.content.replace(/[\t\n\f\r ]+/g, ' ').trim();
        meta = true;
      }
    }
    if (meta && m.index > bodyAt) out.metaInBody = true;
  }
  return out;
}

// --- Sitemaps ---

/**
 * A sitemap file (gzip when it starts 1f 8b). Over 10 MiB compressed or unpacked is overCap and yields no locs;
 * unpacking stops one byte past the cap, so a small gzip cannot grow without bound.
 * @returns {{kind: 'urlset'|'index'|'invalid', locs: string[], bytes: number, gzip: boolean, overCap: boolean}}
 */
export function readSitemap(body) {
  const gzip = body.length >= 2 && body[0] === 0x1f && body[1] === 0x8b;
  const fail = (bytes, overCap) => ({ kind: 'invalid', locs: [], bytes, gzip, overCap });
  if (body.length > LIMITS.sitemapBytes) return fail(body.length, true);
  let xml = body;
  if (gzip) {
    try {
      xml = gunzipSync(body, { maxOutputLength: LIMITS.sitemapBytes + 1 });
    } catch (err) {
      return fail(body.length, err && err.code === 'ERR_BUFFER_TOO_LARGE');
    }
    if (xml.length > LIMITS.sitemapBytes) return fail(xml.length, true);
  }
  const text = xml.toString('utf8').replace(/^\uFEFF/, '');
  // An unclosed declaration, comment or <loc> runs to the end of the file, so no scan restarts at each opener.
  // Locs are read from the same stripped text, so a <loc> inside a comment is not a sitemap URL.
  const bare = text.replace(/<\?[\s\S]*?(?:\?>|$)|<!--[\s\S]*?(?:-->|$)/g, '');
  const root = /<(urlset|sitemapindex)\b/.exec(bare);
  if (root === null) return fail(xml.length, false);
  const locs = [];
  for (const m of bare.matchAll(/<loc\s*>([\s\S]*?)(<\/loc\s*>|$)/g)) {
    if (m[2] === '') continue;
    const cdata = /^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/.exec(m[1]);
    locs.push((cdata === null ? decode(m[1]) : cdata[1]).trim());
  }
  return { kind: root[1] === 'urlset' ? 'urlset' : 'index', locs, bytes: xml.length, gzip, overCap: false };
}

// --- Findings ---

const SEVERITY = new Map(Object.entries(CODES).flatMap(([sev, codes]) => codes.map((c) => [c, sev])));
const RANK = { error: 0, warn: 1, info: 2 };

/** Most severe first, then most URLs, then code. */
export function rankFindings(findings) {
  return [...findings].sort((a, b) => RANK[a.severity] - RANK[b.severity] || b.urls.length - a.urls.length
    || (a.code < b.code ? -1 : a.code > b.code ? 1 : 0));
}

const MESSAGES = {
  'fetch-failed': 'No response within the time limit, or the connection failed',
  'status-5xx': 'Linked URL answers 5xx',
  'status-4xx': 'Linked URL answers 4xx',
  'redirect-loop': 'Redirect returns into its own chain',
  'sitemap-too-big': 'Sitemap file over 50,000 URLs or 10 MiB; not used',
  'redirect-chain': 'More than 3 redirect hops (the crawl follows 10 at most)',
  'soft-404-hint': 'A 200 page that reads as not found or is empty',
  noindex: 'Robots meta or X-Robots-Tag says noindex',
  'canonical-elsewhere': 'Canonical names another URL',
  'canonical-multiple': 'More than one canonical',
  'title-missing': 'No title',
  'description-missing': 'No meta description',
  'html-large': 'HTML of 1 MiB or more',
  'html-over-cap': 'HTML over the read cap; read only up to it',
  'jsonld-error': 'JSON-LD that does not parse',
  'hash-route': 'Links to #/ or #! routes, which are not pages',
  'ua-differs': 'Googlebot or the HTML-limited agent got another status, title, canonical or robots',
  'sitemap-unreached': 'In the sitemap, not reached by links',
  'sitemap-redirect': 'Sitemap URL redirects',
  'sitemap-error': 'Sitemap URL fails or does not answer 2xx',
  'sitemap-noindex': 'Sitemap URL is noindex',
  'sitemap-canonical-elsewhere': 'Sitemap URL canonicalises elsewhere',
  'sitemap-unreadable': 'Sitemap file did not answer 2xx or is not sitemap XML',
  'robots-large': 'robots.txt over 500 KiB; the rest is ignored',
  'robots-blocked': 'robots.txt disallows these for groundwork-seo-crawl; not fetched',
  'redirect-offorigin': 'Redirect to another origin, not followed',
  'internal-redirect': 'Internal link to a redirect',
  'canonical-missing': 'No canonical on an indexable page',
  'metadata-in-body': 'Title, description, robots or canonical after the head',
  'sitemap-missing': 'Linked indexable page not in the sitemap',
  'sitemap-offorigin': 'Sitemap or sitemap URL on another origin, not fetched',
};

// --- Fetching: one request at a time, manual redirects, no cookies ---

const REDIRECTS = new Set([301, 302, 303, 307, 308]);
const sleep = (ms) => new Promise((wake) => setTimeout(wake, ms));
const mediaType = (value) => (value === null ? null : value.split(';')[0].trim().toLowerCase() || null);
const isHtml = (type) => type === 'text/html' || type === 'application/xhtml+xml';
const ok2xx = (status) => status !== null && status >= 200 && status < 300;
const pathQuery = (url) => {
  const u = new URL(url);
  return `${u.pathname}${u.search}`;
};

function reasonOf(err) {
  if (err && (err.name === 'TimeoutError' || err.name === 'AbortError')) return 'timed out';
  const cause = err && err.cause;
  return (cause && (cause.code || cause.message)) || (err && err.message) || String(err);
}

// Reads at most cap bytes of a body and cancels the rest of the stream.
async function readCapped(body, cap) {
  if (body === null) return { buf: Buffer.alloc(0), truncated: false };
  const reader = body.getReader();
  const parts = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return { buf: Buffer.concat(parts), truncated: false };
    if (size + value.length > cap) {
      parts.push(value.subarray(0, cap - size));
      await reader.cancel().catch(() => {});
      return { buf: Buffer.concat(parts), truncated: true };
    }
    parts.push(value);
    size += value.length;
  }
}

// One more GET of url for its X-Robots-Tag lines, which node:http keeps apart where fetch joins them. The body is
// never read: the response is destroyed once its head is in. Resolves to the lines ([] when there are none), or to
// null when the request fails or no head comes within timeoutMs.
function headerLines(url, agent, timeoutMs) {
  return new Promise((resolve) => {
    const get = new URL(url).protocol === 'https:' ? httpsGet : httpGet;
    const req = get(url, { headers: { 'user-agent': agent, accept: '*/*' }, signal: AbortSignal.timeout(timeoutMs) }, (res) => {
      resolve(res.headersDistinct['x-robots-tag'] ?? []);
      res.destroy();
    });
    req.on('error', () => resolve(null));
  });
}

class Fetcher {
  constructor(delay, timeoutMs) {
    this.delay = delay;
    this.timeoutMs = timeoutMs;
    this.requests = 0;
  }

  // One GET, awaited to the end of its body before the next starts. fetch keeps no cookie jar and no Cookie header
  // is set, so a Set-Cookie never comes back; redirects are returned, not followed.
  async get(url, agent, cap) {
    if (this.requests > 0 && this.delay > 0) await sleep(this.delay);
    this.requests += 1;
    // A body left unread is cancelled and its request aborted too: Node 22.0.0's fetch keeps the connection open
    // after a cancel alone. The timeout reaches stop through a listener, which keeps the timeout signal alive; inside
    // AbortSignal.any, garbage collection could drop it (Node 22.0.0, 22.12.0), and a stalled request waited 300 s.
    const stop = new AbortController();
    const timeout = AbortSignal.timeout(this.timeoutMs);
    timeout.addEventListener('abort', () => stop.abort(timeout.reason), { once: true });
    const { signal } = stop;
    let res;
    try {
      res = await fetch(url, { redirect: 'manual', signal, headers: { 'user-agent': agent, accept: '*/*' } });
    } catch (err) {
      return { status: null, location: null, contentType: null, xRobotsTag: [], buf: Buffer.alloc(0), truncated: false, error: reasonOf(err) };
    }
    const tag = res.headers.get('x-robots-tag');
    const out = {
      status: res.status, location: res.headers.get('location'), contentType: mediaType(res.headers.get('content-type')),
      xRobotsTag: tag === null ? [] : [tag], buf: Buffer.alloc(0), truncated: false,
    };
    if (REDIRECTS.has(res.status) && out.location !== null) {
      if (res.body !== null) await res.body.cancel().catch(() => {});
      stop.abort();
      return out;
    }
    try {
      Object.assign(out, await readCapped(res.body, cap));
    } catch (err) {
      out.error = reasonOf(err);
    }
    if (out.truncated) stop.abort();
    // fetch joins several X-Robots-Tag lines with ', ', so a line's directive reads as bound to an agent named on the
    // line before it. When a part with no agent follows an agent's, one more request reads the lines apart; they
    // replace the value only when they join back to it, so a changed answer, or none, keeps the joined value.
    if (tag !== null && out.error === undefined && joinMayBind(tag)) {
      if (this.delay > 0) await sleep(this.delay);
      this.requests += 1;
      const lines = await headerLines(url, agent, this.timeoutMs);
      if (lines !== null && lines.join(', ') === tag) out.xRobotsTag = lines;
    }
    return out;
  }
}

// What the crawl keeps of a response: no body, only what was read from it.
function kept(r, url) {
  const html = ok2xx(r.status) && r.error === undefined && isHtml(r.contentType);
  return {
    status: r.status, location: r.location, contentType: r.contentType, xRobotsTag: r.xRobotsTag, bytes: r.buf.length,
    truncated: r.truncated, error: r.error, extract: html ? extractPage(r.buf.toString('utf8'), url) : null,
  };
}

const NOINDEX = new Set(['noindex', 'none']);
// Directives that carry a value after a colon (such as ai-training:disallow), not agent names.
const NOT_AGENTS = new Set([
  'unavailable_after', 'max-snippet', 'max-image-preview', 'max-video-preview', 'ai-training', 'ai-grounding',
]);
// Whether joining lines can change whose directive is whose: a part with no agent that follows an "agent: directive"
// part reads as that agent's, though it may come from a later line that binds every agent.
function joinMayBind(value) {
  let named = false;
  return value.split(',').some((part) => {
    const m = /^\s*([^:\s]+)\s*:/.exec(part);
    if (m !== null && !NOT_AGENTS.has(m[1].toLowerCase())) {
      named = true;
      return false;
    }
    return named;
  });
}
function saysNoindex(p) {
  if (p.metaRobots.some((c) => c.split(',').some((d) => NOINDEX.has(d.trim().toLowerCase())))) return true;
  // An "agent: directive" header part binds that agent, and so does every unprefixed part after it until the next
  // agent; Googlebot's and the crawler's own count.
  return p.xRobotsTag.some((v) => {
    let agent = null;
    return v.split(',').some((part) => {
      let directive = part;
      const m = /^\s*([^:\s]+)\s*:\s*(.*)$/.exec(part);
      if (m !== null && !NOT_AGENTS.has(m[1].toLowerCase())) {
        agent = m[1].toLowerCase();
        directive = m[2];
      }
      const ours = agent === null || agent === 'googlebot' || agent === ROBOTS_TOKEN;
      return ours && NOINDEX.has(directive.trim().toLowerCase());
    });
  });
}

const SOFT_404 = /\b(not found|404|page missing|no longer available)\b/i;

/**
 * Crawls one origin from opts.start. Never requests a URL on another scheme, host or port, one with credentials, or
 * one robots.txt disallows for groundwork-seo-crawl. timeoutMs and pageBytes exist for tests.
 * @returns {Promise<object>} the report written as JSON by --json
 */
export async function crawl(opts) {
  const startUrl = checkedUrl(opts.start, 'the start URL');
  const origin = startUrl.origin;
  const start = keyOf(startUrl.href);
  const max = opts.max ?? LIMITS.max.default;
  const delay = opts.delay ?? LIMITS.delay.default;
  const pageBytes = opts.pageBytes ?? LIMITS.pageBytes;
  const net = new Fetcher(delay, opts.timeoutMs ?? LIMITS.timeoutMs);
  const report = {
    tool: 'groundwork-seo-crawl', version: 1, origin, start,
    options: { max, delay, sitemap: opts.sitemap ?? null, compareUa: opts.compareUa === true },
    stopped: 'done', requests: 0, robots: { status: null, sitemaps: [] }, pages: [], sitemaps: [], findings: [],
  };
  const buckets = new Map();
  const custom = new Map();
  const extra = [];
  const mark = (code, url, message) => {
    if (!SEVERITY.has(code)) throw new Error(`unknown finding code ${code}`);
    if (!buckets.has(code)) buckets.set(code, new Set());
    buckets.get(code).add(url);
    if (message !== undefined) custom.set(code, message);
  };
  const finish = () => {
    for (const [code, urls] of buckets) {
      report.findings.push({ severity: SEVERITY.get(code), code, message: custom.get(code) ?? MESSAGES[code], urls: [...urls] });
    }
    report.findings = rankFindings([...report.findings, ...extra]);
    report.requests = net.requests;
    return report;
  };

  // robots.txt: same-origin redirects up to 5 hops; 5xx, 429 or no response stops the crawl; other failures mean
  // no rules.
  const robotsUrl = `${origin}/robots.txt`;
  const cache = new Map();
  let robots = { groups: [], sitemaps: [] };
  let hop = robotsUrl;
  let res;
  for (let hops = 0; ; hops += 1) {
    const raw = await net.get(hop, UA.own, LIMITS.robotsBytes + 1);
    res = kept(raw, hop);
    // A hop read with the robots.txt cap stands in for the page only when it was read whole.
    if (!raw.truncated && raw.buf.length <= pageBytes) cache.set(hop, res);
    if (!REDIRECTS.has(raw.status) || raw.location === null) {
      if (ok2xx(raw.status) && raw.error === undefined) {
        if (raw.buf.length > LIMITS.robotsBytes) mark('robots-large', robotsUrl);
        robots = parseRobots(raw.buf.toString('utf8'));
      }
      break;
    }
    const next = resolveLink(raw.location, hop);
    const onOrigin = next.kind === 'url' && sameOrigin(next.url, origin) && refusal(new URL(next.url)) === null;
    if (!onOrigin) mark('redirect-offorigin', robotsUrl);
    if (!onOrigin || hops >= LIMITS.robotsHops || cache.has(next.url)) break;
    hop = next.url;
  }
  report.robots = { status: res.status, sitemaps: robots.sitemaps };
  const allowed = (url) => robotsAllows(robots, ROBOTS_TOKEN, pathQuery(url));

  const pages = report.pages;
  const byKey = new Map();
  const fetchKey = async (key) => {
    let r = cache.get(key);
    if (r === undefined) {
      r = kept(await net.get(key, UA.own, pageBytes), key);
      cache.set(key, r);
    }
    return r;
  };
  // Follows same-origin redirects of one URL: at most 10 hops, never into its own chain, never off origin.
  const follow = async (key) => {
    const chain = [];
    const inChain = new Set();
    let cur = key;
    for (;;) {
      if (!allowed(cur)) return { chain, finalUrl: cur, result: null, error: 'robots-blocked' };
      inChain.add(cur);
      const r = await fetchKey(cur);
      if (r.status === null || r.error !== undefined) return { chain, finalUrl: cur, result: r, error: 'fetch-failed' };
      if (!REDIRECTS.has(r.status) || r.location === null) return { chain, finalUrl: cur, result: r };
      chain.push({ url: cur, status: r.status });
      const next = resolveLink(r.location, cur);
      if (next.kind !== 'url') return { chain, finalUrl: r.location, result: r, error: 'redirect-offorigin' };
      if (!sameOrigin(next.url, origin) || refusal(new URL(next.url)) !== null) {
        return { chain, finalUrl: next.url, result: r, error: 'redirect-offorigin' };
      }
      if (inChain.has(next.url)) return { chain, finalUrl: next.url, result: r, error: 'redirect-loop' };
      if (chain.length >= LIMITS.redirectHops) return { chain, finalUrl: next.url, result: r, error: 'redirect-limit' };
      cur = next.url;
    }
  };
  const record = (key, depth, f) => {
    const r = f.result;
    const final = r !== null && (f.error === undefined || f.error === 'fetch-failed') ? r : null;
    const ex = final !== null ? final.extract : null;
    const page = {
      url: key, depth, status: r === null ? (f.chain.length > 0 ? f.chain[f.chain.length - 1].status : null) : r.status,
      chain: f.chain, finalUrl: f.finalUrl, contentType: final === null ? null : final.contentType,
      bytes: final === null ? 0 : final.bytes, truncated: final === null ? false : final.truncated,
      canonical: ex === null ? [] : ex.canonical, metaRobots: ex === null ? [] : ex.metaRobots,
      xRobotsTag: final === null ? [] : final.xRobotsTag, title: ex === null ? null : ex.title,
      description: ex === null ? null : ex.description, h1Count: ex === null ? 0 : ex.h1Count,
      hreflang: ex === null ? [] : ex.hreflang, jsonLdErrors: ex === null ? [] : ex.jsonLdErrors, inlinks: 0,
      outlinks: ex === null ? 0 : ex.links.length, inSitemap: false,
    };
    if (f.error !== undefined) page.error = f.error;
    pages.push(page);
    byKey.set(key, page);
    return page;
  };

  if (res.status === null || res.error !== undefined || res.status === 429 || res.status >= 500) {
    mark('robots-unreachable', robotsUrl, `robots.txt answered ${res.status === null ? 'nothing' : res.status}; the crawl stopped, as Google's does`);
    report.stopped = 'robots-unreachable';
    if (start === robotsUrl) record(start, 0, await follow(start));
    return finish();
  }
  if (!ok2xx(res.status)) mark('robots-missing', robotsUrl, `robots.txt answered ${res.status}: no rules apply`);
  if (!allowed(start)) {
    mark('robots-blocked', start);
    report.stopped = 'start-blocked';
    return finish();
  }

  // One made-up path: a 2xx there means unknown URLs never answer 404.
  if (max > 1) {
    const probe = `${origin}/__groundwork-seo-404-${randomBytes(8).toString('hex')}`;
    if (allowed(probe)) {
      const p = await net.get(probe, UA.own, 0);
      if (ok2xx(p.status)) mark('soft-404-site', probe, `A made-up path answered ${p.status}, so unknown URLs do not answer 404`);
    }
  }

  // Breadth-first over <a href> links, first in first out.
  const queue = [{ key: start, depth: 0 }];
  const seen = new Set([start]);
  const inlinks = new Map();
  const expanded = new Set();
  const discover = (link, from, depth) => {
    if (!sameOrigin(link, origin) || refusal(new URL(link)) !== null) return;
    if (link !== from) inlinks.set(link, (inlinks.get(link) ?? 0) + 1);
    if (seen.has(link)) return;
    seen.add(link);
    if (!allowed(link)) {
      mark('robots-blocked', link);
      return;
    }
    queue.push({ key: link, depth });
  };
  let head = 0;
  while (head < queue.length) {
    if (pages.length >= max) {
      report.stopped = 'page-cap';
      break;
    }
    const { key, depth } = queue[head];
    head += 1;
    const f = await follow(key);
    const page = record(key, depth, f);
    if (key === start) {
      if (f.error === 'redirect-offorigin') {
        mark('start-redirects-away', start, `The start URL redirects to ${f.finalUrl}, another origin; not followed`);
        report.stopped = 'start-redirects-away';
        return finish();
      }
      if (page.status === null) {
        mark('fetch-failed', start);
        report.stopped = 'start-unreachable';
        return finish();
      }
    }
    if (f.error === undefined && f.result.extract !== null && !expanded.has(f.finalUrl)) {
      expanded.add(f.finalUrl);
      for (const link of f.result.extract.links) discover(link, f.finalUrl, depth + 1);
    }
  }
  const unvisited = queue.slice(head).map((q) => q.key);

  // Sitemaps: --sitemap, else robots.txt's Sitemap lines, else /sitemap.xml; indexes and gzip, 50 files at most.
  const listedUrls = new Set();
  let sitemapsWhole = true;
  if (max > 1) {
    const files = [];
    const fileSeen = new Set();
    const addFile = (url) => {
      if (!fileSeen.has(url)) {
        fileSeen.add(url);
        files.push(url);
      }
    };
    const declared = opts.sitemap ? [opts.sitemap] : robots.sitemaps;
    for (const s of declared) {
      const r = resolveLink(s, robotsUrl);
      if (r.kind !== 'url') continue;
      if (!sameOrigin(r.url, origin) || refusal(new URL(r.url)) !== null) mark('sitemap-offorigin', r.url);
      else addFile(r.url);
    }
    const guessed = declared.length === 0;
    if (guessed) addFile(`${origin}/sitemap.xml`);
    for (let i = 0; i < files.length; i += 1) {
      const url = files[i];
      if (i >= LIMITS.sitemapFiles) {
        // A crawler limit, not a site error: say which files were left unread.
        extra.push({ severity: 'info', code: 'page-cap', message: `Read ${LIMITS.sitemapFiles} sitemap files; these were not read, so sitemap findings are partial`, urls: files.slice(i) });
        sitemapsWhole = false;
        break;
      }
      const entry = { url, status: null, kind: 'invalid', urls: 0, bytes: 0, gzip: false };
      report.sitemaps.push(entry);
      if (!allowed(url)) {
        mark('robots-blocked', url);
        sitemapsWhole = false;
        continue;
      }
      const r = await net.get(url, UA.own, LIMITS.sitemapBytes + 1);
      entry.status = r.status;
      entry.bytes = r.buf.length;
      if (!ok2xx(r.status) || r.error !== undefined) {
        if (!(guessed && r.status === 404)) {
          mark('sitemap-unreadable', url);
          sitemapsWhole = false;
        }
        continue;
      }
      const sm = readSitemap(r.buf);
      Object.assign(entry, { kind: sm.kind, urls: sm.locs.length, bytes: sm.bytes, gzip: sm.gzip });
      if (sm.overCap || sm.locs.length > LIMITS.sitemapUrls) {
        mark('sitemap-too-big', url);
        sitemapsWhole = false;
        continue;
      }
      if (sm.kind === 'invalid') {
        mark('sitemap-unreadable', url);
        sitemapsWhole = false;
        continue;
      }
      for (const loc of sm.locs) {
        const k = resolveLink(loc, url);
        if (k.kind !== 'url') continue;
        if (!sameOrigin(k.url, origin) || refusal(new URL(k.url)) !== null) mark('sitemap-offorigin', k.url);
        else if (sm.kind === 'index') addFile(k.url);
        else listedUrls.add(k.url);
      }
    }
  }

  // Sitemap URLs no link reached are fetched too (within --max), so their status can be judged.
  const reached = new Set(pages.filter((p) => p.error === undefined).map((p) => p.finalUrl));
  if (report.stopped === 'done') {
    for (const k of listedUrls) {
      if (byKey.has(k) || reached.has(k)) continue;
      if (!allowed(k)) {
        mark('robots-blocked', k);
        continue;
      }
      if (pages.length >= max) {
        report.stopped = 'page-cap';
        unvisited.push(k);
        continue;
      }
      record(k, null, await follow(k));
    }
  }
  if (report.stopped === 'page-cap') {
    mark('page-cap', unvisited[0], `Stopped at --max ${max}; these were not visited and orphans were not judged`);
    for (const u of unvisited) buckets.get('page-cap').add(u);
  }

  // One page per final URL carries the content findings.
  const finals = new Map();
  for (const p of pages) {
    p.inlinks = inlinks.get(p.url) ?? 0;
    p.inSitemap = listedUrls.has(p.url);
    if (p.error === undefined && p.status !== null && !finals.has(p.finalUrl)) finals.set(p.finalUrl, p);
  }

  if (opts.compareUa === true) {
    const view = (status, ex, xRobotsTag) => ({
      status, title: ex === null ? null : ex.title, canonical: ex === null ? [] : ex.canonical,
      robots: [...(ex === null ? [] : ex.metaRobots), ...xRobotsTag],
    });
    for (const [url, p] of finals) {
      const own = JSON.stringify(view(p.status, cache.get(url).extract, p.xRobotsTag));
      p.ua = {};
      let differs = false;
      for (const [name, agent] of [['googlebot', UA.googlebot], ['htmlLimited', UA.htmlLimited]]) {
        const r = kept(await net.get(url, agent, pageBytes), url);
        p.ua[name] = view(r.status, r.extract, r.xRobotsTag);
        if (JSON.stringify(p.ua[name]) !== own) differs = true;
      }
      if (differs) mark('ua-differs', url);
    }
  }

  for (const p of pages) {
    if (p.error === 'fetch-failed') mark('fetch-failed', p.url);
    else if (p.status !== null && p.status >= 500) mark('status-5xx', p.url);
    else if (p.status !== null && p.status >= 400) mark('status-4xx', p.url);
    if (p.error === 'redirect-loop') mark('redirect-loop', p.url);
    if (p.chain.length > LIMITS.chainWarnHops || p.error === 'redirect-limit') mark('redirect-chain', p.url);
    if (p.error === 'redirect-offorigin') mark('redirect-offorigin', p.url);
    if (p.error === 'robots-blocked') mark('robots-blocked', p.finalUrl);
    if (p.chain.length > 0 && p.inlinks > 0) mark('internal-redirect', p.url);
  }
  const titles = new Map();
  const descriptions = new Map();
  const group = (map, value, url) => {
    if (value === null || value === '') return;
    if (!map.has(value)) map.set(value, []);
    map.get(value).push(url);
  };
  for (const [url, p] of finals) {
    const noindex = saysNoindex(p);
    if (noindex) mark('noindex', url);
    const ex = cache.get(url).extract;
    if (ex === null) continue;
    if (p.truncated) mark('html-over-cap', url);
    else if (p.bytes >= LIMITS.pageWarnBytes) mark('html-large', url);
    if (!p.title) mark('title-missing', url);
    if (!p.description) mark('description-missing', url);
    if (p.bytes === 0 || SOFT_404.test(p.title ?? '')) mark('soft-404-hint', url);
    if (p.canonical.length > 1) mark('canonical-multiple', url);
    else if (p.canonical.length === 1 && p.canonical[0] !== url) mark('canonical-elsewhere', url);
    else if (p.canonical.length === 0 && !noindex) mark('canonical-missing', url);
    if (p.jsonLdErrors.length > 0) mark('jsonld-error', url);
    if (ex.hashRoutes.length > 0) mark('hash-route', url);
    if (ex.metaInBody) mark('metadata-in-body', url);
    if (!noindex) {
      group(titles, p.title, url);
      group(descriptions, p.description, url);
    }
  }
  for (const [code, map, what] of [['title-duplicate', titles, 'Title'], ['description-duplicate', descriptions, 'Description']]) {
    for (const [value, urls] of map) {
      if (urls.length > 1) extra.push({ severity: SEVERITY.get(code), code, message: `${what} shared by these URLs: ${value}`, urls });
    }
  }

  if (listedUrls.size > 0) {
    for (const k of listedUrls) {
      const p = byKey.get(k);
      if (p === undefined) continue;
      if (p.chain.length > 0) mark('sitemap-redirect', k);
      else if (p.error !== undefined || !ok2xx(p.status)) mark('sitemap-error', k);
      else {
        if (saysNoindex(p)) mark('sitemap-noindex', k);
        if (p.canonical.length === 1 && p.canonical[0] !== p.finalUrl) mark('sitemap-canonical-elsewhere', k);
      }
      if (report.stopped === 'done' && p.depth === null) mark('sitemap-unreached', k);
    }
    if (sitemapsWhole) {
      for (const [url, p] of finals) {
        const self = p.canonical.length === 0 || (p.canonical.length === 1 && p.canonical[0] === url);
        if (p.depth !== null && ok2xx(p.status) && cache.get(url).extract !== null && !saysNoindex(p) && self && !listedUrls.has(url)) {
          mark('sitemap-missing', url);
        }
      }
    }
  }
  return finish();
}

/** The Markdown summary printed on stdout: findings most severe first, five URLs each. */
export function renderMarkdown(report) {
  const out = [`# Crawl of ${report.origin}`, '', `${report.pages.length} pages, ${report.requests} requests, stopped: ${report.stopped}`, '', '## Findings', ''];
  if (report.findings.length === 0) out.push('None.');
  report.findings.forEach((f, i) => {
    out.push(`${i + 1}. [${f.severity}] ${f.code}: ${f.message} (${f.urls.length} URLs)`);
    for (const u of f.urls.slice(0, 5)) out.push(`   - ${u}`);
    if (f.urls.length > 5) out.push(`   - and ${f.urls.length - 5} more`);
  });
  return `${out.join('\n')}\n`;
}

/** @returns {Promise<number>} the exit code */
export async function main(argv) {
  const version = process.versions.node;
  if (!(Number(String(version).split('.')[0]) >= 22)) {
    process.stderr.write(`crawl: node ${version} too old (need 22)\n`);
    return 3;
  }
  let opts;
  try {
    opts = parseCli(argv);
  } catch (err) {
    if (!(err instanceof InputError)) throw err;
    process.stderr.write(`crawl: ${err.message}\n${USAGE}\n`);
    return 2;
  }
  const report = await crawl(opts);
  process.stdout.write(renderMarkdown(report));
  if (opts.json !== null) writeFileSync(opts.json, `${JSON.stringify(report, null, 2)}\n`);
  const noResponse = report.stopped === 'start-unreachable' || (report.stopped === 'robots-unreachable' && report.robots.status === null);
  if (noResponse) {
    process.stderr.write(`crawl: no response from ${report.stopped === 'start-unreachable' ? report.start : `${report.origin}/robots.txt`}\n`);
    return 2;
  }
  return 0;
}

function startedHere() {
  try {
    const started = process.argv[1];
    if (started === undefined || started === '') return false;
    return relative(realpathSync(started), realpathSync(fileURLToPath(import.meta.url))) === '';
  } catch {
    return false;
  }
}

if (startedHere()) {
  main(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  }, (err) => {
    process.stderr.write(`${(err && err.stack) || err}\n`);
    process.exitCode = 2;
  });
}
