// Workflows 8 and 26: the Safety checks page shows the runtime stopping the four failure cases
// spec section 6 names, on the in-page mock model. No key is needed.
import { test } from "@e2e-dev/web";
import { expect } from "e2e";
import { expectNoCspViolations, watchCsp } from "./csp.mjs";

const CASES = [
  ["invalid", /Stopped before any model call: .*ghost_agent/],
  ["cycle", /Stopped a cycle: /],
  ["budget", /Stopped over budget: /],
  ["denied", /Requests to not-allowed\.example: 0\./],
];

test("8. The Safety checks page stops an invalid network, a cycle, an over-budget request and a denied origin", async ({ app, screen, browser }) => {
  await watchCsp(browser);
  for (const [name, stopped] of CASES) {
    await app.open(`/lab/?case=${name}`);
    await screen.getByRole("button", "Run the check").tap();
    if (name === "denied") {
      // The card names the outside site first; the closed policy refuses it either way.
      await screen.getByRole("button", "Allow").tap();
    }
    await expect(browser.locator("#lab-events")).toContainText(stopped);
    await expectNoCspViolations(browser);
  }
});

const TAMPERS = [
  ["tamper-edit", /Verify failed at block \d+: Its hash does not match its contents/],
  ["tamper-reorder", /Verify failed at block \d+: (The block says it is number|It does not link to the block before it)/],
  ["tamper-forge", /Verify failed at block \d+: Its signature does not verify against its signer's key/],
  ["tamper-drop", /Verify failed at block \d+: (The block says it is number|It does not link to the block before it)/],
];

test("26. The Safety checks page shows the ledger catching an edited, reordered, forged and dropped block, with no key", async ({ app, screen, browser }) => {
  await watchCsp(browser);
  // The four tampering checks sit under one tab, with a row of their own.
  await app.open("/lab/");
  await expect(browser.locator('[aria-label="Safety checks"] > [role=tab]')).toHaveCount(5);
  await expect(browser.locator(".lab-subtabs")).toBeHidden();
  await browser.locator('.lab-tabs [data-group="tamper"]').click();
  await expect(browser.locator(".lab-subtabs")).toBeVisible();
  await expect(browser.locator(".lab-subtabs [role=tab]")).toHaveCount(4);
  await browser.locator('.lab-subtabs [data-case="tamper-forge"]').click();
  await expect(browser.locator("#lab-title")).toHaveText("Tamper: forge a signature");
  await expect(browser.locator('.lab-tabs [data-group="tamper"]')).toHaveAttribute("aria-selected", "true");
  for (const [name, failed] of TAMPERS) {
    await app.open(`/lab/?case=${name}`);
    await screen.getByRole("button", "Run the check").tap();
    await expect(browser.locator("#lab-events")).toContainText("The ledger as written");
    await expect(browser.locator("#lab-events")).toContainText("Verify: passed");
    await expect(browser.locator("#lab-events li.stop")).toContainText(failed);
    await expectNoCspViolations(browser);
  }
});
