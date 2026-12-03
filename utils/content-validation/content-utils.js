function normalizeText(value = "") {
  return String(value).replace(/\s+/g, " ").trim();
}

function isVisibleElement(element) {
  const style = window.getComputedStyle(element);
  const rect = element.getBoundingClientRect();
  return style.display !== "none" &&
    style.visibility !== "hidden" &&
    Number(style.opacity) !== 0 &&
    rect.width > 0 &&
    rect.height > 0;
}

export async function extractPageContent(page, customExcluded = []) {
  return page.evaluate((customSelectors) => {
    // The entire header and footer regions are excluded. Navigation inside
    // the header is therefore excluded with it; standalone main-content navs
    // are not automatically excluded.
    const excludedSelectors = [
      "script",
      "style",
      "noscript",
      "template",
      "svg",
      "header",
      "footer",
      "[hidden]",
      ...customSelectors
    ];

    const textGroupingSelectors = [
      "h1", "h2", "h3", "h4", "h5", "h6",
      "p", "li", "blockquote", "figcaption", "label",
      "td", "th", "dt", "dd", "summary",
      "a", "button", "[role='button']", "[role='link']"
    ].join(",");

    const isExcluded = (element) => {
      if (!element) return false;
      return excludedSelectors.some((selector) => {
        try {
          return element.matches(selector) || Boolean(element.closest(selector));
        } catch {
          return false;
        }
      });
    };

    const isVisible = (element) => {
      if (!element || isExcluded(element)) return false;
      const style = window.getComputedStyle(element);
      const rect = element.getBoundingClientRect();
      return style.display !== "none" &&
        style.visibility !== "hidden" &&
        Number(style.opacity) !== 0 &&
        rect.width > 0 &&
        rect.height > 0;
    };

    // Collect every visible text node, grouping related inline fragments by
    // their nearest semantic text block. Heading tag levels are not recorded.
    const textGroups = new Map();
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let node;

    while ((node = walker.nextNode())) {
      const value = (node.nodeValue || "").replace(/\s+/g, " ").trim();
      const parent = node.parentElement;
      if (!value || !parent || isExcluded(parent) || !isVisible(parent)) continue;
      if (parent.closest("input, textarea, select, option, script, style, noscript")) continue;

      const groupElement = parent.closest(textGroupingSelectors) || parent;
      if (!isVisible(groupElement)) continue;

      const fragments = textGroups.get(groupElement) || [];
      fragments.push(value);
      textGroups.set(groupElement, fragments);
    }

    const text = [...textGroups.values()]
      .map((fragments) => fragments.join(" ").replace(/\s+/g, " ").trim())
      .filter(Boolean);

    const getLabel = (element) => {
      const visibleLabel = element.innerText || "";
      const accessibleLabel = element.getAttribute("aria-label") ||
        element.getAttribute("title") ||
        element.value ||
        [...element.querySelectorAll("img[alt]")]
          .map((image) => image.getAttribute("alt"))
          .filter(Boolean)
          .join(" ");
      return (visibleLabel || accessibleLabel || "").replace(/\s+/g, " ").trim();
    };

    // Every anchor link is recorded with its visible/accessibility label and
    // destination URL. CTA anchors styled as buttons are included here too.
    const links = [...document.querySelectorAll("a[href], [role='link'][href]")]
      .filter((element) => isVisible(element))
      .map((element) => ({
        label: getLabel(element),
        text: getLabel(element),
        href: element.href || element.getAttribute("href") || ""
      }))
      .filter((item) => item.href);

    // Native buttons and role=button controls are checked by label. A control
    // that exposes a destination/form action includes that URL as well.
    const buttons = [...document.querySelectorAll(
      "button, [role='button'], input[type='button'], input[type='submit'], input[type='reset']"
    )]
      .filter((element) => isVisible(element))
      .map((element) => ({
        label: getLabel(element),
        text: getLabel(element),
        href: element.href ||
          element.getAttribute("href") ||
          element.formAction ||
          element.getAttribute("formaction") ||
          ""
      }))
      .filter((item) => item.label || item.href);

    // Use the browser-selected image URL (currentSrc) so srcset/picture
    // renditions are represented. Keep the full URL in the report.
    const images = [...document.querySelectorAll("img")]
      .filter((element) => isVisible(element))
      .map((element) => ({
        src: element.currentSrc ||
          element.src ||
          element.getAttribute("data-src") ||
          element.getAttribute("data-lazy-src") ||
          "",
        alt: (element.getAttribute("alt") || "").trim()
      }))
      .filter((item) => item.src);

    // Include CSS background-image URLs because AEM components may render
    // hero/card imagery as backgrounds rather than <img> elements.
    const backgroundImages = [];
    for (const element of document.querySelectorAll("body *")) {
      if (!isVisible(element)) continue;
      const backgroundImage = window.getComputedStyle(element).backgroundImage;
      if (!backgroundImage || backgroundImage === "none") continue;

      const matches = backgroundImage.matchAll(/url\((['"]?)(.*?)\1\)/g);
      for (const match of matches) {
        const src = match[2];
        if (!src || src.startsWith("data:") || src.startsWith("blob:")) continue;
        backgroundImages.push({
          src: new URL(src, location.href).href,
          alt: (element.getAttribute("aria-label") || element.getAttribute("title") || "").trim(),
          source: "background"
        });
      }
    }

    const videoPosters = [...document.querySelectorAll("video[poster]")]
      .filter((element) => !isExcluded(element))
      .map((element) => ({
        src: element.poster,
        alt: "",
        source: "video-poster"
      }))
      .filter((item) => item.src);

    const allImages = [
      ...images.map((item) => ({ ...item, source: "img" })),
      ...backgroundImages,
      ...videoPosters
    ];

    const isVideoEmbed = (value) =>
      /(youtube\.com|youtu\.be|vimeo\.com|wistia\.com|brightcove\.net|jwplayer|video|\.mp4(?:$|\?)|\.m3u8(?:$|\?))/i.test(value);

    const videos = [];
    for (const element of document.querySelectorAll("video")) {
      if (isExcluded(element)) continue;

      const directSrc = element.currentSrc || element.src ||
        element.getAttribute("data-src") || "";
      if (directSrc) videos.push({ src: directSrc });

      for (const source of element.querySelectorAll("source[src], source[data-src]")) {
        const src = source.src || source.getAttribute("data-src") || "";
        if (src) videos.push({ src });
      }
    }

    for (const element of document.querySelectorAll("iframe[src], iframe[data-src]")) {
      if (!isVisible(element)) continue;
      const src = element.src || element.getAttribute("data-src") || "";
      if (src && isVideoEmbed(src)) videos.push({ src });
    }

    const uniqueVideos = [...new Map(
      videos.filter((item) => item.src).map((item) => [item.src, item])
    ).values()];

    const downloads = links
      .filter((item) => /\.(pdf|doc|docx|ppt|pptx|xls|xlsx)(?:$|[?#])/i.test(item.href))
      .map((item) => ({ text: item.label, href: item.href }));

    return {
      text,
      links,
      buttons,
      assets: allImages,
      images: allImages,
      videos: uniqueVideos,
      downloads,
      pageTitle: document.title,
      pageUrl: location.href
    };
  }, customExcluded);
}

function normalizeTextForComparison(value = "") {
  return normalizeText(value);
}

function tokens(value) {
  return normalizeTextForComparison(value)
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

function lcsLength(left, right) {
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

export function compareText(expected = [], actual = [], threshold = 0.72, maxMergeBlocks = 8) {
  const used = new Set();
  const output = new Array(expected.length);
  const expectedItems = expected
    .map((text, index) => ({ text, index, words: tokens(text) }))
    .sort((a, b) => b.words.length - a.words.length);

  // Pass 1: reserve all exact text matches first. This prevents a fuzzy match
  // for a longer paragraph from consuming a block needed by an exact match.
  for (const item of expectedItems) {
    if (!item.words.length) {
      output[item.index] = {
        type: "TEXT", status: "PASS", expected: item.text, actual: item.text, similarity: 1
      };
      continue;
    }

    const expectedExact = normalizeText(item.text).toLowerCase();
    let exact = null;

    for (let start = 0; start < actual.length && !exact; start++) {
      if (used.has(start)) continue;
      let candidate = "";

      for (let end = start; end < actual.length && end < start + maxMergeBlocks; end++) {
        if (used.has(end)) break;
        candidate = candidate
          ? candidate + " " + normalizeText(actual[end])
          : normalizeText(actual[end]);

        if (candidate.toLowerCase() === expectedExact) {
          exact = { start, end };
          break;
        }
      }
    }

    if (exact) {
      for (let index = exact.start; index <= exact.end; index++) used.add(index);
      output[item.index] = {
        type: "TEXT",
        status: "PASS",
        expected: item.text,
        actual: actual.slice(exact.start, exact.end + 1).join(" "),
        similarity: 1
      };
    }
  }

  // Pass 2: only unmatched expected/actual content is considered for a
  // similarity match. A near match is always FAIL, never PASS.
  for (const item of expectedItems) {
    if (output[item.index]) continue;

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

    for (let index = best.start; index <= best.end; index++) used.add(index);
    output[item.index] = {
      type: "TEXT",
      status: "FAIL",
      expected: item.text,
      actual: actual.slice(best.start, best.end + 1).join(" "),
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

    // Drop only the AEM preview parameter. Keep other query/hash values because
    // they may be part of the actual destination being validated.
    url.searchParams.delete("wcmmode");
    url.searchParams.sort();
    const suffix = url.search + url.hash;
    const hostKey = isSiteHost ? "site" : url.hostname.toLowerCase();
    return hostKey + pathname.toLowerCase() + suffix;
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
    label: item.label ?? item.text ?? "",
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
    const sameUrl = [...unmatched].find((index) => actualItems[index].key === item.key);
    const sameLabel = [...unmatched].find((index) =>
      normalizeTextForComparison(actualItems[index].label) ===
      normalizeTextForComparison(item.label)
    );
    const match = sameUrl ?? sameLabel;

    if (match === undefined) {
      results.push({
        type: "LINK",
        status: "MISSING",
        expected: item.label + " | " + item.href,
        actual: ""
      });
      continue;
    }

    unmatched.delete(match);
    const actualItem = actualItems[match];
    const labelMatches = normalizeTextForComparison(item.label) ===
      normalizeTextForComparison(actualItem.label);
    const urlMatches = item.key === actualItem.key;

    results.push({
      type: "LINK",
      status: labelMatches && urlMatches ? "PASS" : "FAIL",
      expected: item.label + " | " + item.href,
      actual: actualItem.label + " | " + actualItem.href
    });
  }

  for (const index of unmatched) {
    results.push({
      type: "LINK",
      status: "EXTRA",
      expected: "",
      actual: actualItems[index].label + " | " + actualItems[index].href
    });
  }
  return results;
}

function normalizedResourcePath(value) {
  try {
    const url = new URL(value, "https://placeholder.local");
    const pathname = decodeURIComponent(url.pathname).replace(/\/+$/, "").toLowerCase() || "/";
    url.searchParams.sort();
    return pathname + url.search;
  } catch {
    return String(value).toLowerCase();
  }
}

function resourceFileName(value) {
  return normalizedResourcePath(value).split("/").pop() || "";
}

function compareResourceUrls(expected = [], actual = [], type = "IMAGE") {
  const unmatched = new Set(actual.map((_, index) => index));
  const results = [];

  for (const item of expected) {
    const expectedPath = normalizedResourcePath(item.src);
    const exactMatch = [...unmatched].find((index) =>
      normalizedResourcePath(actual[index].src) === expectedPath
    );

    if (exactMatch !== undefined) {
      unmatched.delete(exactMatch);
      results.push({
        type,
        status: "PASS",
        expected: item.src,
        actual: actual[exactMatch].src
      });
      continue;
    }

    const sameFile = [...unmatched].find((index) =>
      resourceFileName(actual[index].src) === resourceFileName(item.src)
    );

    if (sameFile !== undefined) {
      unmatched.delete(sameFile);
      results.push({
        type,
        status: "FAIL",
        expected: item.src,
        actual: actual[sameFile].src
      });
    } else {
      results.push({
        type,
        status: "MISSING",
        expected: item.src,
        actual: ""
      });
    }
  }

  for (const index of unmatched) {
    results.push({
      type,
      status: "EXTRA",
      expected: "",
      actual: actual[index].src
    });
  }
  return results;
}

export function compareAssets(expected = [], actual = []) {
  return compareResourceUrls(expected, actual, "IMAGE");
}

export function compareButtons(expected = [], actual = [], productionOrigin = "", aemOrigin = "") {
  const remaining = new Set(actual.map((_, index) => index));
  const results = [];

  for (const item of expected) {
    const label = normalizeTextForComparison(item.label ?? item.text ?? "");
    const match = [...remaining].find((index) =>
      normalizeTextForComparison(actual[index].label ?? actual[index].text ?? "") === label
    );

    if (match === undefined) {
      results.push({
        type: "BUTTON",
        status: "MISSING",
        expected: label + (item.href ? " | " + item.href : ""),
        actual: ""
      });
      continue;
    }

    remaining.delete(match);
    const actualItem = actual[match];
    const expectedUrl = item.href || "";
    const actualUrl = actualItem.href || "";
    const expectedKey = canonicalUrl(expectedUrl, { productionOrigin, aemOrigin });
    const actualKey = canonicalUrl(actualUrl, { productionOrigin, aemOrigin });
    const urlMatches = expectedKey === actualKey;

    results.push({
      type: "BUTTON",
      status: urlMatches ? "PASS" : "FAIL",
      expected: label + (expectedUrl ? " | " + expectedUrl : ""),
      actual: (actualItem.label ?? actualItem.text ?? "") +
        (actualUrl ? " | " + actualUrl : "")
    });
  }

  for (const index of remaining) {
    const item = actual[index];
    results.push({
      type: "BUTTON",
      status: "EXTRA",
      expected: "",
      actual: (item.label ?? item.text ?? "") + (item.href ? " | " + item.href : "")
    });
  }
  return results;
}

export function compareVideos(expected = [], actual = []) {
  return compareResourceUrls(expected, actual, "VIDEO");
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
