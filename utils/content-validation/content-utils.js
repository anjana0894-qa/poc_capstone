function normalizeText(value = "") {
  return String(value).replace(/\s+/g, " ").trim();
}

export async function extractPageContent(page, customExcluded = []) {
  return page.evaluate((customSelectors) => {
    const excluded = [
      "script", "style", "noscript", "svg", "header", "nav", "footer",
      "[aria-hidden='true']",
      ...customSelectors
    ];
    const blockSelectors = [
      "h1", "h2", "h3", "h4", "h5", "h6",
      "p", "li", "blockquote", "figcaption", "label", "td", "th", "dt", "dd", "div"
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

    const text = [...document.querySelectorAll(blockSelectors.join(","))]
      .filter((element) => {
        if (isExcluded(element) || !isVisible(element)) return false;
        return ![...element.children].some((child) =>
          blockSelectors.some((selector) => {
            try { return child.matches(selector); }
            catch { return false; }
          })
        );
      })
      .map((element) => (element.innerText || "").replace(/\s+/g, " ").trim())
      .filter(Boolean);

    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
      const value = (node.nodeValue || "").replace(/\s+/g, " ").trim();
      const parent = node.parentElement;
      if (!value || !parent || isExcluded(parent) || !isVisible(parent)) continue;
      if (parent.closest(blockSelectors.join(","))) continue;
      if (parent.closest("a, button, [role='button'], input, textarea, select, option")) continue;
      text.push(value);
    }

    const links = [...document.querySelectorAll("a[href]")]
      .filter((el) => !isExcluded(el) && isVisible(el))
      .map((el) => ({
        text: (el.innerText || el.getAttribute("aria-label") || "").replace(/\s+/g, " ").trim(),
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
        text: (el.innerText || el.getAttribute("aria-label") || "").replace(/\s+/g, " ").trim()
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
      .map((el) => ({ text: (el.innerText || "").replace(/\s+/g, " ").trim(), href: el.href }));

    return {
      text,
      links,
      assets,
      buttons,
      videos,
      downloads,
      pageTitle: document.title,
      pageUrl: location.href
    };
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

function lcsLength(left, right) {
  // Longest common subsequence preserves word order while allowing DOM
  // wrappers to split a sentence into several neighboring text blocks.
  let previous = new Array(right.length + 1).fill(0);
  for (let i = 1; i <= left.length; i++) {
    const current = new Array(right.length + 1).fill(0);
    for (let j = 1; j <= right.length; j++) {
      current[j] = left[i - 1] === right[j - 1]
        ? previous[j - 1] + 1
        : Math.max(previous[j], current[j - 1]);
    }
    previous = current;
  }
  return previous[right.length];
}

export function compareText(expected = [], actual = [], threshold = 0.72, maxMergeBlocks = 6) {
  const used = new Set();
  const output = new Array(expected.length);

  // Match longer copy blocks first. This prevents short labels from consuming
  // content that belongs to a longer paragraph/card block.
  const expectedItems = expected
    .map((text, index) => ({ text, index, words: tokens(text) }))
    .sort((a, b) => b.words.length - a.words.length);

  for (const item of expectedItems) {
    if (!item.words.length) {
      output[item.index] = {
        type: "TEXT", status: "PASS", expected: item.text, actual: item.text, similarity: 1
      };
      continue;
    }

    let best = null;

    for (let start = 0; start < actual.length; start++) {
      if (used.has(start)) continue;

      const candidateWords = [];
      for (let end = start; end < actual.length && end < start + maxMergeBlocks; end++) {
        if (used.has(end)) break;

        candidateWords.push(...tokens(actual[end]));
        if (!candidateWords.length) continue;

        const common = lcsLength(item.words, candidateWords);
        const recall = common / item.words.length;
        const precision = common / candidateWords.length;
        const score = precision + recall === 0
          ? 0
          : (2 * precision * recall) / (precision + recall);

        if (!best || score > best.score ||
          (score === best.score && end - start < best.end - best.start)) {
          best = { start, end, score };
        }
      }
    }

    if (!best || best.score < threshold) {
      output[item.index] = {
        type: "TEXT", status: "MISSING", expected: item.text, actual: ""
      };
      continue;
    }

    for (let index = best.start; index <= best.end; index++) {
      used.add(index);
    }

    const matchedText = actual.slice(best.start, best.end + 1).join(" ");
    output[item.index] = {
      type: "TEXT",
      status: best.score >= 0.98 ? "PASS" : "FAIL",
      expected: item.text,
      actual: matchedText,
      similarity: Number(best.score.toFixed(3))
    };
  }

  const results = output.filter(Boolean);
  for (let index = 0; index < actual.length; index++) {
    if (!used.has(index)) {
      results.push({
        type: "TEXT", status: "EXTRA", expected: "", actual: actual[index]
      });
    }
  }
  return results;
}

function canonicalUrl(value, options = {}) {
  try {
    const url = new URL(value, options.baseOrigin || "https://placeholder.local");
    let pathname = decodeURIComponent(url.pathname).replace(/\/+$/, "") || "/";

    if (options.aemContentRoot && pathname.startsWith(options.aemContentRoot)) {
      pathname = pathname.slice(options.aemContentRoot.length) || "/";
      if (options.aemRoutePrefix) {
        const prefix = options.aemRoutePrefix.replace(/\/+$/, "");
        pathname = prefix + "/" + pathname.replace(/^\/+/, "");
      }
    }

    pathname = pathname.replace(/\.html$/, "").replace(/\/+$/, "") || "/";
    const host = url.host.toLowerCase();
    const isSiteHost = [options.productionOrigin, options.aemOrigin]
      .filter(Boolean)
      .some((origin) => {
        try { return new URL(origin).host.toLowerCase() === host; }
        catch { return false; }
      });

    const hostKey = isSiteHost ? "site" : url.hostname.toLowerCase();
    return hostKey + pathname.toLowerCase();
  } catch {
    return String(value).toLowerCase();
  }
}

export function compareLinks(
  expected = [],
  actual = [],
  aemContentRoot = "/content/amzn-ads/language-masters/en_us/glow-up-pages",
  productionOrigin = "",
  aemOrigin = "",
  aemRoutePrefix = ""
) {
  const normalize = (item, isAem) => ({
    ...item,
    key: canonicalUrl(item.href, {
      aemContentRoot: isAem ? aemContentRoot : "",
      aemRoutePrefix: isAem ? aemRoutePrefix : "",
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
      const sameText = normalizeText(item.text).toLowerCase() ===
        normalizeText(actualItems[match].text).toLowerCase();
      results.push({
        type: "LINK",
        status: sameText ? "PASS" : "FAIL",
        expected: item.text + " | " + item.href,
        actual: actualItems[match].text + " | " + actualItems[match].href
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
        expected: item.alt + " | " + item.src,
        actual: actual[match].alt + " | " + actual[match].src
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
  const remaining = new Set(actual.map((_, index) => index));
  const results = [];

  for (const item of expected) {
    const match = [...remaining].find((index) => key(actual[index]) === key(item));
    if (match === undefined) {
      results.push({ type: "BUTTON", status: "MISSING", expected: item.text, actual: "" });
    } else {
      remaining.delete(match);
      results.push({ type: "BUTTON", status: "PASS", expected: item.text, actual: actual[match].text });
    }
  }

  for (const index of remaining) {
    results.push({ type: "BUTTON", status: "EXTRA", expected: "", actual: actual[index].text });
  }
  return results;
}

export function compareVideos(expected = [], actual = []) {
  const key = (item) => assetKey(item.src || item.poster);
  const remaining = new Set(actual.map((_, index) => index));
  const results = [];

  for (const item of expected) {
    const match = [...remaining].find((index) => key(actual[index]) === key(item));
    if (match === undefined) {
      results.push({ type: "VIDEO", status: "MISSING", expected: item.src || item.poster, actual: "" });
    } else {
      remaining.delete(match);
      results.push({
        type: "VIDEO",
        status: "PASS",
        expected: item.src || item.poster,
        actual: actual[match].src || actual[match].poster
      });
    }
  }

  for (const index of remaining) {
    results.push({
      type: "VIDEO",
      status: "EXTRA",
      expected: "",
      actual: actual[index].src || actual[index].poster
    });
  }
  return results;
}

export function compareDownloads(
  expected = [],
  actual = [],
  aemContentRoot,
  productionOrigin,
  aemOrigin,
  aemRoutePrefix
) {
  return compareLinks(
    expected,
    actual,
    aemContentRoot,
    productionOrigin,
    aemOrigin,
    aemRoutePrefix
  ).map((result) => ({ ...result, type: "DOWNLOAD" }));
}
