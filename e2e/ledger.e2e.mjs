// Workflows 22 to 25: the Ledger tab beside "The swarm at work". The real runtime and swarm run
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
  // Heatwright is asked over A2A, not loaded, so it has no remote_call: only its consent card.
  await expect(rows.filter({hasText: "remote_call heatwright_installers start"})).toHaveCount(0);
  await expect(rows.filter({hasText: "remote_call fernbrook_grants start"})).toHaveCount(1);
  await expect(rows.filter({hasText: "remote_call fernbrook_grants end"})).toHaveCount(1);
  await expect(rows.filter({hasText: "mcp estimate_heat_pump_running_cost end"}).first()).toBeVisible();
  await expect(rows.filter({hasText: "model openrouter.ai end"}).first()).toBeVisible();
  await browser.locator(".ledger-verify").click();
  await expect(browser.locator(".ledger-status")).toContainText("Verified");
  // Nothing in the page's ledger holds the key.
  const holdsKey = await browser.evaluate((key) => document.querySelector("#ledger-pane").textContent.includes(key), TEST_KEY);
  expect(holdsKey).toBe(false);
});

/**
 * Measure the contrast of every piece of text in the swarm panel against what is behind
 * it (WCAG: 4.5 to 1 for text this size). Runs in the page.
 *
 * :param theme: "light" or "dark".
 * :param scope: The selector of the element that holds the text.
 * :param selector: The selector, within the page, of the elements to measure.
 * :return: {checked, failures}.
 */
function auditPanel(theme, scope = "#swarm-map", selector = ".ledger-tab, .ledger-pane *") {
  document.documentElement.dataset.theme = theme;
  const parse = (text) => {
    // A colour made with color-mix() comes back as color(srgb 0.3 0.2 0.1 / 0.9), in 0 to 1.
    const mixed = text.match(/color\(srgb ([^)]+)\)/);
    if (mixed) {
      const [r, g, b, a = 1] = mixed[1].split(/[ /]+/).filter(Boolean).map(Number);
      return [r * 255, g * 255, b * 255, a];
    }
    const m = text.match(/rgba?\(([^)]+)\)/);
    if (!m) return [0, 0, 0, 0];
    const [r, g, b, a = 1] = m[1].split(/[ ,/]+/).filter(Boolean).map(Number);
    return [r, g, b, a];
  };
  const background = (element) => {
    const layers = [];
    for (let node = element; node; node = node.parentElement) {
      const layer = parse(getComputedStyle(node).backgroundColor);
      if (layer[3] > 0) layers.push(layer);
      if (layer[3] === 1) break;
    }
    let base = [255, 255, 255];
    if (!layers.length || layers[layers.length - 1][3] < 1) {
      base = theme === "dark" ? [18, 18, 20] : [255, 255, 255];
    }
    for (const [r, g, b, a] of layers.reverse()) {
      base = [r * a + base[0] * (1 - a), g * a + base[1] * (1 - a), b * a + base[2] * (1 - a)];
    }
    return base;
  };
  const luminance = ([r, g, b]) => {
    const [x, y, z] = [r, g, b].map((v) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; });
    return 0.2126 * x + 0.7152 * y + 0.0722 * z;
  };
  const failures = [];
  let checked = 0;
  const panel = document.querySelector(scope);
  for (const element of panel.querySelectorAll(selector)) {
    const own = [...element.childNodes].some((node) => node.nodeType === 3 && node.textContent.trim());
    if (!own || !element.offsetParent) continue;
    const [r, g, b, a] = parse(getComputedStyle(element).color);
    const back = background(element);
    const front = [r * a + back[0] * (1 - a), g * a + back[1] * (1 - a), b * a + back[2] * (1 - a)];
    const [hi, lo] = [luminance(front), luminance(back)].sort((x, y) => y - x);
    const ratio = (hi + 0.05) / (lo + 0.05);
    checked += 1;
    if (ratio < 4.5) failures.push(`${element.className || element.tagName} ${ratio.toFixed(2)}: ${element.textContent.trim().slice(0, 30)}`);
  }
  return {checked, failures};
}

test("24. The Ledger tab is readable on every site, in the light and the dark theme", async ({ app, browser }) => {
  for (const url of SITES) {
    await app.open(url);
    await browser.locator('.ledger-tab[data-tab="ledger"]').click();
    for (const theme of ["light", "dark"]) {
      const {checked, failures} = await browser.evaluate(`(${auditPanel.toString()})(${JSON.stringify(theme)})`);
      expect(checked).toBeGreaterThan(5);
      expect({url, theme, failures}).toEqual({url, theme, failures: []});
    }
  }
});

test("25. Clicking a node of the swarm graph highlights its blocks, and clicking a block marks its node", async ({ app, screen, browser }) => {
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
  // Graph to ledger: click the front agent's node, then open the Ledger tab.
  await browser.locator('.swarm-node[aria-label^="emberwick_assistant,"]').click();
  await browser.locator('.ledger-tab[data-tab="ledger"]').click();
  const active = browser.locator('.ledger-block[data-active="yes"]');
  await expect(active.filter({hasText: "agent emberwick_assistant start"})).toHaveCount(1);
  await expect(active.filter({hasText: "agent emberwick_assistant end"})).toHaveCount(1);
  await expect(active.filter({hasText: "agent retrofit_planner"})).toHaveCount(0);
  await expect(active.filter({hasText: "agent tariff_advisor"})).toHaveCount(0);
  // Ledger to graph: click a block of another agent.
  await browser.locator(".ledger-block").filter({hasText: "agent retrofit_planner start"}).click();
  await browser.locator('.ledger-tab[data-tab="graph"]').click();
  await expect(browser.locator('.swarm-node[data-linked="yes"]')).toHaveCount(1);
  await expect(browser.locator('.swarm-node[data-linked="yes"][aria-label^="retrofit_planner,"]')).toHaveCount(1);
});

test("26. The chain screen shows every block of the chat as a card, checks the links, and breaks them in a copy", async ({ app, screen, browser }) => {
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
  await expect(browser.locator(".ledger-stat")).toHaveCount(4);
  const listed = await browser.locator(".ledger-block").count();
  await browser.locator(".ledger-chain-open").click();
  await expect(browser.locator(".chain-screen")).toBeVisible();
  // One card for each block the tab lists, in one lane.
  await expect(browser.locator(".chain-lane")).toHaveCount(1);
  await expect(browser.locator(".chain-block")).toHaveCount(listed);
  await expect(browser.locator('.chain-block[data-kind="genesis"]')).toHaveCount(1);
  await expect(browser.locator('.chain-block[data-kind="consent"]').first()).toBeVisible();
  // Choosing a card shows its hashes.
  await browser.locator('.chain-block[data-index="2"]').click();
  await expect(browser.locator(".chain-detail")).toContainText("Previous hash");
  await expect(browser.locator('.chain-block[aria-pressed="true"]')).toHaveCount(1);
  // Verify: every link turns green.
  await browser.locator(".chain-lane-verify").click();
  await expect(browser.locator(".chain-verdict")).toContainText("Verified");
  await expect(browser.locator('.chain-link[data-state="ok"]')).toHaveCount(listed - 1);
  // Change a copy: the check names the block, and the real chain still verifies.
  await browser.locator('.chain-block[data-index="3"]').click();
  await browser.locator(".chain-tamper").click();
  await expect(browser.locator(".chain-verdict")).toContainText("Changed copy: block 3 fails");
  await expect(browser.locator('.chain-link[data-state="bad"]')).toHaveCount(1);
  await browser.locator(".chain-lane-verify").click();
  await expect(browser.locator(".chain-verdict")).toContainText("Verified");
  // Readable in both themes.
  for (const theme of ["light", "dark"]) {
    const {checked, failures} = await browser.evaluate(`(${auditPanel.toString()})(${JSON.stringify(theme)}, ".chain-screen", ".chain-screen *")`);
    expect(checked).toBeGreaterThan(20);
    expect({theme, failures}).toEqual({theme, failures: []});
  }
  await browser.locator(".chain-close").click();
  await expect(browser.locator(".chain-screen")).toBeHidden();
  await expectNoCspViolations(browser);
});
