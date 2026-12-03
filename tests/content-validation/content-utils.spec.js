import { test, expect } from "@playwright/test";
import {
  extractPageContent,
  compareText,
  compareLinks,
  compareAssets,
  compareButtons,
  compareVideos
} from "../../utils/content-validation/content-utils.js";

test.describe("Content comparison utilities", () => {
  test("extracts headings, text, labeled controls, image/video URLs and excludes header/footer", async ({ page }) => {
    await page.setContent(`
      <base href="http://localhost:3000/">
      <header>
        <h1>Header content that must be ignored</h1>
        <a href="/header-link">Header link</a>
      </header>
      <main>
        <h1>Book marketing</h1>
        <div><span>Card</span><span> description</span></div>
        <h3>Section heading</h3>
        <p>Visible paragraph copy.</p>
        <a href="/learn-more">Learn more</a>
        <a href="/get-started" role="button">Get started</a>
        <button type="button">Play video</button>
        <img src="https://assets.example.test/images/book.jpg" alt="Book cover" width="120" height="80">
        <video width="160" height="90">
          <source src="https://assets.example.test/video/book-ad.mp4" type="video/mp4">
        </video>
        <iframe src="https://www.youtube.com/embed/exampleVideoId" width="160" height="90"></iframe>
      </main>
      <footer>
        <p>Footer content that must be ignored</p>
      </footer>
    `);

    const extracted = await extractPageContent(page, ["header", "footer"]);
    const allText = extracted.text.join(" ");

    expect(allText).toContain("Book marketing");
    expect(allText).toContain("Section heading");
    expect(allText).toContain("Card description");
    expect(allText).toContain("Visible paragraph copy.");
    expect(allText).not.toContain("Header content");
    expect(allText).not.toContain("Footer content");

    expect(extracted.links).toContainEqual(
      expect.objectContaining({ label: "Learn more", href: "http://localhost:3000/learn-more" })
    );
    expect(extracted.buttons).toContainEqual(
      expect.objectContaining({ label: "Get started", href: "http://localhost:3000/get-started" })
    );
    expect(extracted.buttons).toContainEqual(
      expect.objectContaining({ label: "Play video" })
    );
    expect(extracted.images).toContainEqual(
      expect.objectContaining({ src: "https://assets.example.test/images/book.jpg" })
    );
    expect(extracted.videos.some((video) =>
      video.src === "https://assets.example.test/video/book-ad.mp4"
    )).toBeTruthy();
    expect(extracted.videos.some((video) =>
      video.src === "https://www.youtube.com/embed/exampleVideoId"
    )).toBeTruthy();
  });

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

  test("fails when case or punctuation changes", () => {
    const caseResult = compareText(["Book marketing"], ["book marketing"]);
    const punctuationResult = compareText(["Book marketing."], ["Book marketing"]);
    expect(caseResult[0].status).toBe("FAIL");
    expect(punctuationResult[0].status).toBe("FAIL");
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
      [{ label: "Register", href: "https://advertising.amazon.com/solutions/industries/register" }],
      [{ label: "Register", href: "http://localhost:4502/content/site/register.html?wcmmode=disabled" }],
      "https://advertising.amazon.com",
      "http://localhost:4502",
      "/content/site",
      "/solutions/industries"
    );
    expect(result[0].status).toBe("PASS");
  });
});
