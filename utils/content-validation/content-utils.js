const DEFAULT_EXCLUDED = [
  "script", "style", "noscript", "svg", "header", "nav", "footer",
  "h1", "h2", "h3", "h4", "h5", "h6", "[aria-hidden='true']"
];

function normalizeText(value = "") {
  return String(value).replace(/\\s+/g, " ").trim();
}

export async function extractPageContent(page, customExcluded = []) {
  return page.evaluate((customSelectors) => {
    const excluded = [
      "script", "style", "noscript", "svg", "header", "nav", "footer",
      "h1", "h2", "h3", "h4", "h5", "h6", "[aria-hidden='true']",
      ...customSelectors
    ];

    const isExcluded = (element) => {
      if (!element) return false;
      return excluded.some((selector) => {
        try { return element.matches(selector) || element.closest(selector); }
        catch { return false; }
      });
    };

    const isVisible = (element) => {
      const style = window.getComputedStyle(element);
      const rect = element.getBoundingClientRect();
      return style.display !== "none" && style.visibility !== "hidden" &&
        Number(style.opacity) !== 0 && rect.width > 0 && rect.height > 0;
    };

    const text = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
      const value = (node.nodeValue || "").replace(/\\s+/g, " ").trim();
      const parent = node.parentElement;
      if (!value || !parent || isExcluded(parent) || !isVisible(parent)) continue;
      if (parent.closest("input, textarea, select, option")) continue;
      text.push(value);
    }

    const links = [...document.querySelectorAll("a[href]")]
      .filter((el) => !isExcluded(el) && isVisible(el))
      .map((el) => ({
        text: (el.innerText || el.getAttribute("aria-label") || "").replace(/\\s+/g, " ").trim(),
        href: el.href
      }))
      .filter((item) => item.text || item.href);

    const assets = [...document.querySelectorAll("img")]
      .filter((el) => !isExcluded(el) && isVisible(el))
      .map((el) => ({
        src: el.currentSrc || el.src || "",
        alt: (el.getAttribute("alt") || "").trim()
      }));

    const buttons = [...document.querySelectorAll("button, [role='button']")]
      .filter((el) => !isExcluded(el) && isVisible(el))
      .map((el) => ({
        text: (el.innerText || el.getAttribute("aria-label") || "").replace(/\\s+/g, " ").trim()
      }))
      .filter((item) => item.text);

    const videos = [...document.querySelectorAll("video")]
      .filter((el) => !isExcluded(el))
      .map((el) => ({
        src: el.currentSrc || el.src || el.querySelector("source")?.src || "",
        poster: el.poster || ""
      }));

    const downloads = [...document.querySelectorAll("a[download], a[href$='.pdf'], a[href$='.doc'], a[href$='.docx']")]
      .filter((el) => !isExcluded(el) && isVisible(el))
      .map((el) => ({ text: (el.innerText || "").trim(), href: el.href }));

    return { text, links, assets, buttons, videos, downloads, pageTitle: document.title, pageUrl: location.href };
  }, customExcluded);
}

function tokens(value) {
  return normalizeText(value).toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
}

function similarity(a, b) {
  const aa = new Set(tokens(a));
  const bb = new Set(tokens(b));
  if (!aa.size && !bb.size) return 1;
  const intersection = [...aa].filter((token) => bb.has(token)).length;
  return intersection / new Set([...aa, ...bb]).size;
}

export function compareText(expected = [], actual = [], threshold = 0.72) {
  const unmatched = new Set(actual.map((_, index) => index));
  const results = [];

  for (const expectedText of expected) {
    let bestIndex = -1;
    let bestScore = 0;
    for (const index of unmatched) {
      const score = similarity(expectedText, actual[index]);
      if (score > bestScore) { bestScore = score; bestIndex = index; }
    }

    if (bestIndex < 0 || bestScore < threshold) {
      results.push({ type: "TEXT", status: "MISSING", expected: expectedText, actual: "" });
    } else {
      unmatched.delete(bestIndex);
      results.push({
        type: "TEXT",
        status: bestScore >= 0.999 ? "PASS" : "FAIL",
        expected: expectedText,
        actual: actual[bestIndex],
        similarity: Number(bestScore.toFixed(3))
      });
    }
  }

  for (const index of unmatched) {
    results.push({ type: "TEXT", status: "EXTRA", expected: "", actual: actual[index] });
  }
  return results;
}

function canonicalUrl(value, options = {}) {
  try {
    const url = new URL(value, options.baseOrigin || "https://placeholder.local");
    let pathname = decodeURIComponent(url.pathname).replace(/\\/+$/, "") || "/";
    if (options.aemContentRoot && pathname.startsWith(options.aemContentRoot)) {
      pathname = pathname.slice(options.aemContentRoot.length) || "/";
    }
    pathname = pathname.replace(/\\.html$/, "").replace(/\\/+$/, "") || "/";

    const host = url.host.toLowerCase();
    const isSiteHost = [options.productionOrigin, options.aemOrigin]
      .filter(Boolean)
      .some((origin) => {
        try { return new URL(origin).host.toLowerCase() === host; }
        catch { return false; }
      });

    // Treat the production and local AEM origins as the same site, but retain
    // external hostnames so a changed third-party destination is detected.
    const hostKey = isSiteHost ? "site" : url.hostname.toLowerCase();
    return `${hostKey}${pathname.toLowerCase()}`;
  } catch {
    return String(value).toLowerCase();
  }
}

export function compareLinks(
  expected = [],
  actual = [],
  aemContentRoot = "/content/amzn-ads/language-masters/en_us/glow-up-pages",
  productionOrigin = "",
  aemOrigin = ""
) {
  const normalize = (item, isAem) => ({
    ...item,
    key: canonicalUrl(item.href, {
      aemContentRoot: isAem ? aemContentRoot : "",
      productionOrigin,
      aemOrigin
    })
  });
  const expectedItems = expected.map((item) => normalize(item, false));
  const actualItems = actual.map((item) => normalize(item, true));
  const unmatched = new Set(actualItems.map((_, index) => index));
  const results = [];

  for (const item of expectedItems) {
    const match = [...unmatched].find((index) => actualItems[index].key === item.key);
    if (match === undefined) {
      results.push({ type: "LINK", status: "MISSING", expected: item.href, actual: "" });
    } else {
      unmatched.delete(match);
      const sameText = normalizeText(item.text).toLowerCase() === normalizeText(actualItems[match].text).toLowerCase();
      results.push({
        type: "LINK",
        status: sameText ? "PASS" : "FAIL",
        expected: `${item.text} | ${item.href}`,
        actual: `${actualItems[match].text} | ${actualItems[match].href}`
      });
    }
  }

  for (const index of unmatched) {
    results.push({ type: "LINK", status: "EXTRA", expected: "", actual: actualItems[index].href });
  }
  return results;
}

function assetKey(value) {
  try {
    const url = new URL(value, "https://placeholder.local");
    return url.pathname.split("/").pop().split("?")[0].toLowerCase();
  } catch {
    return String(value).split("/").pop().split("?")[0].toLowerCase();
  }
}

export function compareAssets(expected = [], actual = []) {
  const unmatched = new Set(actual.map((_, index) => index));
  const results = [];

  for (const item of expected) {
    const key = assetKey(item.src);
    const match = [...unmatched].find((index) => assetKey(actual[index].src) === key);
    if (match === undefined) {
      results.push({ type: "IMAGE", status: "MISSING", expected: item.src, actual: "" });
    } else {
      unmatched.delete(match);
      const sameAlt = (item.alt || "").trim() === (actual[match].alt || "").trim();
      results.push({
        type: "IMAGE",
        status: sameAlt ? "PASS" : "FAIL",
        expected: `${item.alt} | ${item.src}`,
        actual: `${actual[match].alt} | ${actual[match].src}`
      });
    }
  }

  for (const index of unmatched) {
    results.push({ type: "IMAGE", status: "EXTRA", expected: "", actual: actual[index].src });
  }
  return results;
}

export function compareButtons(expected = [], actual = []) {
  const key = (item) => normalizeText(item.text).toLowerCase();
  const remaining = new Set(actual.map((_, i) => i));
  const results = [];
  for (const item of expected) {
    const match = [...remaining].find((i) => key(actual[i]) === key(item));
    if (match === undefined) results.push({ type: "BUTTON", status: "MISSING", expected: item.text, actual: "" });
    else { remaining.delete(match); results.push({ type: "BUTTON", status: "PASS", expected: item.text, actual: actual[match].text }); }
  }
  for (const i of remaining) results.push({ type: "BUTTON", status: "EXTRA", expected: "", actual: actual[i].text });
  return results;
}

export function compareVideos(expected = [], actual = []) {
  const key = (item) => assetKey(item.src || item.poster);
  const remaining = new Set(actual.map((_, i) => i));
  const results = [];
  for (const item of expected) {
    const match = [...remaining].find((i) => key(actual[i]) === key(item));
    if (match === undefined) results.push({ type: "VIDEO", status: "MISSING", expected: item.src || item.poster, actual: "" });
    else { remaining.delete(match); results.push({ type: "VIDEO", status: "PASS", expected: item.src || item.poster, actual: actual[match].src || actual[match].poster }); }
  }
  for (const i of remaining) results.push({ type: "VIDEO", status: "EXTRA", expected: "", actual: actual[i].src || actual[i].poster });
  return results;
}

export const compareDownloads = compareLinks;
