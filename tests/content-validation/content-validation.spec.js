import { test, expect } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import {
  extractPageContent,
  compareText,
  compareLinks,
  compareAssets,
  compareButtons,
  compareVideos,
  compareDownloads
} from "../../utils/content-validation/content-utils.js";
import { generateJsonReport, generateHtmlReport } from "../../utils/content-validation/report-utils.js";

const configPath = path.resolve("testData/content-pages.json");
const authPath = path.resolve("playwright/.auth/aem-storage-state.json");
const pageConfigs = JSON.parse(fs.readFileSync(configPath, "utf8"));


async function loadLazyContent(page) {
  // Scroll through the complete page to trigger viewport/intersection-based
  // content, including lazy images and lower-page sections.
  let stableAtBottom = 0;

  for (let step = 0; step < 80; step++) {
    const before = await page.evaluate(() => ({
      height: document.documentElement.scrollHeight,
      viewport: window.innerHeight,
      scrollY: window.scrollY
    }));

    await page.evaluate(() => {
      window.scrollBy(0, Math.max(300, Math.floor(window.innerHeight * 0.8)));
    });
    await page.waitForTimeout(180);

    const after = await page.evaluate(() => ({
      height: document.documentElement.scrollHeight,
      viewport: window.innerHeight,
      scrollY: window.scrollY
    }));

    const atBottom = after.scrollY + after.viewport >= after.height - 4;
    stableAtBottom = atBottom && after.height === before.height
      ? stableAtBottom + 1
      : 0;

    // Require multiple stable checks at the bottom because lazy sections may
    // increase the document height after their intersection observer fires.
    if (stableAtBottom >= 3) break;
  }

  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(350);

  await page.evaluate(async () => {
    if (document.fonts?.ready) await document.fonts.ready;
    await Promise.allSettled(
      [...document.images].map((image) =>
        typeof image.decode === "function" ? image.decode() : Promise.resolve()
      )
    );
  });
}

if (!Array.isArray(pageConfigs)) {
  throw new Error("testData/content-pages.json must contain an array of page configurations.");
}

test.describe("@local-aem AEM content validation", () => {
  for (const pageConfig of pageConfigs) {
    test(`Content validation - ${pageConfig.name}`, async ({ browser }) => {
      expect(fs.existsSync(authPath), "AEM auth state missing. Run: node setup-auth.js").toBeTruthy();

      const productionContext = await browser.newContext();
      const aemContext = await browser.newContext({ storageState: authPath });

      try {
        const productionPage = await productionContext.newPage();
        const aemPage = await aemContext.newPage();

        await productionPage.goto(pageConfig.productionUrl, { waitUntil: "domcontentloaded", timeout: 60000 });
        await aemPage.goto(pageConfig.aemUrl, { waitUntil: "domcontentloaded", timeout: 60000 });

        await Promise.all([
          productionPage.waitForLoadState("networkidle", { timeout: 20000 }).catch(() => {}),
          aemPage.waitForLoadState("networkidle", { timeout: 20000 }).catch(() => {})
        ]);

        const aemLoginVisible = aemPage.url().includes("/libs/granite/core/content/login") ||
          await aemPage.locator('input[name="j_password"], input[type="password"]').isVisible().catch(() => false);
        expect(aemLoginVisible, `AEM authentication failed; current URL: ${aemPage.url()}`).toBeFalsy();

        await Promise.all([
          loadLazyContent(productionPage),
          loadLazyContent(aemPage)
        ]);

        const screenshotDir = path.resolve("reports/screenshots", pageConfig.name.replace(/[^a-z0-9]+/gi, "-"));
        fs.mkdirSync(screenshotDir, { recursive: true });
        await productionPage.screenshot({ path: path.join(screenshotDir, "production.png"), fullPage: true });
        await aemPage.screenshot({ path: path.join(screenshotDir, "aem.png"), fullPage: true });

        const [production, aem] = await Promise.all([
          extractPageContent(productionPage, pageConfig.excludeSelectors || []),
          extractPageContent(aemPage, pageConfig.excludeSelectors || [])
        ]);

        const contentRoot = pageConfig.aemContentRoot ||
          "/content/amzn-ads/language-masters/en_us/glow-up-pages";

        const results = [
          ...compareText(production.text, aem.text),
          ...compareLinks(
            production.links,
            aem.links,
            contentRoot,
            new URL(pageConfig.productionUrl).origin,
            new URL(pageConfig.aemUrl).origin,
            pageConfig.aemRoutePrefix || ""
          ),
          ...compareAssets(production.assets, aem.assets),
          ...compareButtons(
            production.buttons,
            aem.buttons,
            new URL(pageConfig.productionUrl).origin,
            new URL(pageConfig.aemUrl).origin,
            contentRoot,
            pageConfig.aemRoutePrefix || ""
          ),
          ...compareVideos(production.videos, aem.videos),
          ...compareDownloads(
            production.downloads,
            aem.downloads,
            contentRoot,
            new URL(pageConfig.productionUrl).origin,
            new URL(pageConfig.aemUrl).origin,
            pageConfig.aemRoutePrefix || ""
          )
        ];

        const count = (status) => results.filter((item) => item.status === status).length;
        const summary = {
          page: pageConfig.name,
          productionUrl: pageConfig.productionUrl,
          aemUrl: pageConfig.aemUrl,
          total: results.length,
          passed: count("PASS"),
          failed: count("FAIL"),
          missing: count("MISSING"),
          extra: count("EXTRA")
        };
        summary.percentage = summary.total ? Number((summary.passed / summary.total * 100).toFixed(2)) : 0;

        const reportData = {
          summary,
          results,
          pageMetadata: {
            productionTitle: production.pageTitle,
            aemTitle: aem.pageTitle,
            finalProductionUrl: production.pageUrl,
            finalAemUrl: aem.pageUrl
          },
          screenshots: {
            production: path.relative(process.cwd(), path.join(screenshotDir, "production.png")),
            aem: path.relative(process.cwd(), path.join(screenshotDir, "aem.png"))
          }
        };

        const reportDir = path.resolve("reports");
        const reportName = pageConfig.name.replace(/[^a-z0-9]+/gi, "-").toLowerCase();
        generateJsonReport(reportData, path.join(reportDir, `${reportName}-report.json`));
        generateHtmlReport(reportData, path.join(reportDir, `${reportName}-report.html`));

        console.log("Content validation summary:", summary);
        expect(results.filter((item) => item.status !== "PASS"),
          `Content differences found. See reports/${reportName}-report.html`).toHaveLength(0);
      } finally {
        await productionContext.close();
        await aemContext.close();
      }
    });
  }
});
