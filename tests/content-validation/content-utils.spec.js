import { test, expect } from "@playwright/test";
import {
  compareText,
  compareLinks,
  compareAssets,
  compareButtons,
  compareVideos
} from "../../utils/content-validation/content-utils.js";

test.describe("Content comparison utilities", () => {
  test("passes exact text split across adjacent DOM blocks", () => {
    const result = compareText(
      ["Advertising—but for authors. How to set up your first campaign."],
      ["Advertising—but for authors.", "How to set up your first campaign."]
    );
    expect(result).toHaveLength(1);
    expect(result[0].status).toBe("PASS");
  });

  test("fails when wording changes", () => {
    const result = compareText(
      ["74% of shoppers recall seeing an ad during an Amazon visit."],
      ["74% of shoppers recall seeing an ad during their Amazon visit."]
    );
    expect(result[0].status).toBe("FAIL");
  });

  test("reports content as missing when the expected wording is not present", () => {
    const result = compareText(
      ["Book marketing"],
      ["Books that inspire readers"]
    );
    expect(result[0].status).toBe("MISSING");
  });

  test("passes equivalent internal links after applying the AEM route mapping", () => {
    const result = compareLinks(
      [{ label: "Get started", href: "https://advertising.amazon.com/solutions/industries/book-ads/get-started" }],
      [{ label: "Get started", href: "http://localhost:4502/content/amzn-ads/language-masters/en_us/glow-up-pages/book-ads/get-started.html?wcmmode=disabled" }],
      "/content/amzn-ads/language-masters/en_us/glow-up-pages",
      "https://advertising.amazon.com",
      "http://localhost:4502",
      "/solutions/industries"
    );
    expect(result[0].status).toBe("PASS");
  });

  test("fails when a link label or destination changes", () => {
    const result = compareLinks(
      [{ label: "Get started", href: "https://advertising.amazon.com/solutions/industries/book-ads/get-started" }],
      [{ label: "Learn more", href: "http://localhost:4502/content/amzn-ads/language-masters/en_us/glow-up-pages/book-ads/learn-more.html?wcmmode=disabled" }],
      "/content/amzn-ads/language-masters/en_us/glow-up-pages",
      "https://advertising.amazon.com",
      "http://localhost:4502",
      "/solutions/industries"
    );
    expect(result.some((item) => item.status === "MISSING")).toBeTruthy();
    expect(result.some((item) => item.status === "EXTRA")).toBeTruthy();
  });

  test("compares image URLs by path and query, not by host", () => {
    const same = compareAssets(
      [{ src: "https://advertising.amazon.com/assets/book-cover.png?width=800" }],
      [{ src: "http://localhost:4502/assets/book-cover.png?width=800" }]
    );
    const changed = compareAssets(
      [{ src: "https://advertising.amazon.com/assets/book-cover.png?width=800" }],
      [{ src: "http://localhost:4502/content/dam/book-cover.png?width=400" }]
    );
    expect(same[0].status).toBe("PASS");
    expect(changed[0].status).toBe("FAIL");
  });

  test("compares video source URLs by path and query, not by host", () => {
    const same = compareVideos(
      [{ src: "https://advertising.amazon.com/media/book-ad.mp4?profile=hd" }],
      [{ src: "http://localhost:4502/media/book-ad.mp4?profile=hd" }]
    );
    expect(same[0].status).toBe("PASS");
  });

  test("compares button labels and their destinations", () => {
    const result = compareButtons(
      [{ label: "Register", href: "https://advertising.amazon.com/register" }],
      [{ label: "Register", href: "http://localhost:4502/register" }],
      "https://advertising.amazon.com",
      "http://localhost:4502"
    );
    expect(result[0].status).toBe("PASS");
  });
});
