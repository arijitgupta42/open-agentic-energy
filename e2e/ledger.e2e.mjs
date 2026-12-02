// Workflows 22 and 23: the Ledger tab beside "The swarm at work". The real runtime and swarm run
// on the scripted router in scripted-router.mjs; the ledger signs and verifies with the
// browser's own WebCrypto.
import { test } from "@e2e-dev/web";
import { expect } from "e2e";
import { TEST_KEY, useScriptedRouter } from "./scripted-router.mjs";
import { expectNoCspViolations } from "./csp.mjs";

const PARTNERS = ["localhost:8081", "localhost:8082"];
const SITES = ["/", "http://localhost:8081/", "http://localhost:8082/"];
const QUESTION = "I'm thinking about a heat pump for my 95 square metre semi-detached house. What would it cost to fit and to run, and is there a grant?";

test("22. Every site has a Ledger tab, and a chat's chain verifies after an answer", async ({ app, screen, browser }) => {
  await useScriptedRouter(browser, PARTNERS);
  for (const url of SITES) {
    await app.open(url);
    await expect(browser.locator(".ledger-tab")).toHaveCount(2);
  }
  // Emberwick: a short conversation, then the chain for that chat.
  await app.open("/");
  await screen.getByPlaceholder("Paste your API key").fill(TEST_KEY);
  await screen.getByRole("button", "Save and start").tap();
  await expect(screen.getByText("Assistant connected to this page.")).toBeVisible();
  await screen.getByRole("textbox", "Your request").fill(QUESTION);
  await screen.getByRole("button", "Send").tap();
  for (const partner of ["Heatwright Home Energy", "Fernbrook Retrofit Grants"]) {
    const card = screen.getByRole("group", new RegExp(`Contact ${partner} on your behalf`));
    await expect(card).toBeVisible();
    await card.getByRole("button", "Allow").tap();
  }
  await expect(screen.getByText(/^Plan: /)).toBeVisible();
  await browser.locator('.ledger-tab[data-tab="ledger"]').click();
  await expect(browser.locator(".ledger-block").first()).toContainText("genesis");
  await expect(browser.locator(".ledger-block").filter({hasText: "agent emberwick_assistant start"})).toHaveCount(1);
  await expect(browser.locator(".ledger-block").filter({hasText: "agent emberwick_assistant end"})).toHaveCount(1);
  await browser.locator(".ledger-verify").click();
  await expect(browser.locator(".ledger-status")).toContainText("Verified");
  await expectNoCspViolations(browser);
});

test("23. The ledger records the partners, the consent answers and the model calls of a heat pump question, and never the key", async ({ app, screen, browser }) => {
  await useScriptedRouter(browser, PARTNERS);
  await app.open("/");
  await screen.getByPlaceholder("Paste your API key").fill(TEST_KEY);
  await screen.getByRole("button", "Save and start").tap();
  await expect(screen.getByText("Assistant connected to this page.")).toBeVisible();
  await screen.getByRole("textbox", "Your request").fill(QUESTION);
  await screen.getByRole("button", "Send").tap();
  for (const partner of ["Heatwright Home Energy", "Fernbrook Retrofit Grants"]) {
    const card = screen.getByRole("group", new RegExp(`Contact ${partner} on your behalf`));
    await expect(card).toBeVisible();
    await card.getByRole("button", "Allow").tap();
  }
  await expect(screen.getByText(/^Plan: /)).toBeVisible();
  await browser.locator('.ledger-tab[data-tab="ledger"]').click();
  const rows = browser.locator(".ledger-block");
  await expect(rows.filter({hasText: "consent localhost:8081 allow"})).toHaveCount(1);
  await expect(rows.filter({hasText: "consent localhost:8082 allow"})).toHaveCount(1);
  await expect(rows.filter({hasText: "remote_call heatwright_installers start"})).toHaveCount(1);
  await expect(rows.filter({hasText: "remote_call fernbrook_grants end"})).toHaveCount(1);
  await expect(rows.filter({hasText: "mcp estimate end"}).first()).toBeVisible();
  await expect(rows.filter({hasText: "model openrouter.ai end"}).first()).toBeVisible();
  await browser.locator(".ledger-verify").click();
  await expect(browser.locator(".ledger-status")).toContainText("Verified");
  // Nothing in the page's ledger holds the key.
  const holdsKey = await browser.evaluate((key) => document.querySelector("#ledger-pane").textContent.includes(key), TEST_KEY);
  expect(holdsKey).toBe(false);
});
