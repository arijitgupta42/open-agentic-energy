// Copyright 2026 Open Agentic Energy contributors. Licensed under the Apache License, Version 2.0.
//
// The chain screen: a full-screen view of every chain in the ledger of this visit, one
// lane per chat, each block a card joined to the next by the hash it carries. It is opened
// from the Ledger tab and shows the same blocks the tab lists. It shows digests only, never
// the plain values kept beside them. Everything is drawn with textContent, never as HTML.
import { LedgerVerifier } from "./ledger-verify.js";
import { LedgerView } from "./ledger-view.js";

/**
 * The chain screen.
 */
export class LedgerChain {
  /** What each block kind is called on the screen. */
  static LABELS = {
    genesis: "Genesis",
    signer: "Signer",
    agent: "Agent",
    tool: "Tool",
    mcp: "MCP",
    model: "Model",
    remote_fetch: "Partner load",
    remote_call: "Partner call",
    consent: "Consent",
    confirmation: "Confirmation",
    action: "Action",
    stop: "Stop",
    a2a: "A2A",
  };

  /** Fields the detail panel shows in its own rows, so they are left out of the extras. */
  static SHOWN = new Set(["v", "chat", "index", "prev", "signer", "countersigner", "hash", "sig", "countersig", "plain", "kind", "phase", "name", "at", "key", "keys"]);

  /**
   * A kind's name for the screen.
   *
   * :param kind: A block's kind.
   * :return: A short label.
   */
  static label(kind) {
    return LedgerChain.LABELS[kind] || String(kind);
  }

  /**
   * A short line saying what a block records, without repeating its kind.
   *
   * :param block: A block.
   * :return: Text such as "emberwick_assistant start" or "localhost:8081 allow".
   */
  static title(block) {
    if (block.kind === "genesis") {
      return "Chain starts, runtime key published";
    }
    if (block.kind === "signer") {
      return `Key announced for ${block.key?.agent ?? "an agent"}`;
    }
    const described = LedgerView.describe(block);
    return described.startsWith(`${block.kind} `) ? described.slice(block.kind.length + 1) : described;
  }

  /**
   * Count what a chain holds.
   *
   * :param blocks: A chain's blocks.
   * :return: {total, signers, stops, open, kinds}, where kinds is a list of [kind, count] pairs, most first.
   */
  static summary(blocks) {
    const ended = new Set(blocks.filter((block) => block.phase === "end").map((block) => block.span));
    const kinds = new Map();
    for (const block of blocks) {
      kinds.set(block.kind, (kinds.get(block.kind) || 0) + 1);
    }
    return {
      total: blocks.length,
      signers: new Set(blocks.map((block) => block.signer.agent)).size,
      stops: blocks.filter((block) => block.kind === "stop").length,
      open: blocks.filter((block) => block.phase === "start" && !ended.has(block.span)).length,
      kinds: [...kinds.entries()].sort((a, b) => b[1] - a[1]),
    };
  }

  /**
   * The state of the link into a block after the last check of its chain.
   *
   * :param result: The verifier's result for the chain, or null before any check.
   * :param index: The block's index.
   * :return: "ok", "bad" or "unknown".
   */
  static linkState(result, index) {
    if (!result) {
      return "unknown";
    }
    if (result.ok || index < result.index) {
      return "ok";
    }
    return index === result.index ? "bad" : "unknown";
  }

  /**
   * The rows of a block's detail panel: what the hash covers, as digests and public fields.
   *
   * :param block: A block.
   * :return: A list of [label, value] pairs.
   */
  static facts(block) {
    const who = (signer) => `${signer.agent} · ${signer.origin} · ${signer.network}`;
    const rows = [
      ["Block", `${block.index} of chat ${block.chat}`],
      ["Kind", LedgerChain.label(block.kind)],
      ["What", LedgerChain.title(block)],
      ["Signed by", who(block.signer)],
    ];
    if (block.countersigner) {
      rows.push(["Countersigned by", who(block.countersigner)]);
    }
    if (Number.isFinite(block.at)) {
      rows.push(["Written at", new Date(block.at).toISOString()]);
    }
    rows.push(["Block hash", block.hash], ["Previous hash", block.prev]);
    const keys = block.keys || (block.key ? [block.key] : []);
    for (const key of keys) {
      rows.push(["Public key", `${key.agent}, x = ${String(key.jwk?.x ?? "").slice(0, 24)}…`]);
    }
    rows.push(["Signature", block.sig]);
    if (block.countersig) {
      rows.push(["Countersignature", block.countersig]);
    }
    for (const [name, value] of Object.entries(block)) {
      if (LedgerChain.SHOWN.has(name) || value === undefined || value === null) {
        continue;
      }
      const text = typeof value === "object" ? JSON.stringify(value) : String(value);
      rows.push([name, text.length > 280 ? `${text.slice(0, 280)}…` : text]);
    }
    return rows;
  }

  /**
   * Open the screen, making it the first time.
   *
   * :param ledger: A Ledger.
   * :param doc: The document.
   * :param chatOf: A function that gives the id of the chat on show.
   * :return: The screen.
   */
  static open(ledger, doc, chatOf) {
    if (!ledger.chainScreen) {
      ledger.chainScreen = new LedgerChain(ledger, doc, chatOf);
    }
    ledger.chainScreen.show();
    return ledger.chainScreen;
  }

  constructor(ledger, doc, chatOf) {
    this.ledger = ledger;
    this.doc = doc;
    this.chatOf = chatOf;
    this.results = new Map();
    this.selected = null;
    this.build();
  }

  /**
   * Make an element.
   *
   * :param name: The tag name.
   * :param className: Its class.
   * :param text: Its text, or undefined.
   * :return: The element.
   */
  make(name, className, text) {
    const element = this.doc.createElement(name);
    element.className = className;
    if (text !== undefined) {
      element.textContent = text;
    }
    return element;
  }

  /**
   * Build the dialog: heading, legend, lanes and the detail panel.
   */
  build() {
    const dialog = this.make("dialog", "chain-screen");
    dialog.setAttribute("aria-labelledby", "chain-title");
    const head = this.make("div", "chain-head");
    const titles = this.make("div", "chain-titles");
    const title = this.make("h2", "chain-title", "The ledger, block by block");
    title.id = "chain-title";
    titles.append(title, this.make("p", "chain-lede", "Each card is one block. It carries the hash of the block before it, so changing any block breaks every link after it. One lane is one chat. Only digests are shown here: the plain values stay in this tab's memory."));
    const actions = this.make("div", "chain-actions");
    this.verifyAll = this.make("button", "chain-button", "Verify every chain");
    this.verifyAll.type = "button";
    this.verifyAll.addEventListener("click", () => this.checkAll());
    const close = this.make("button", "chain-button chain-close", "Close");
    close.type = "button";
    close.addEventListener("click", () => this.close());
    actions.append(this.verifyAll, close);
    head.append(titles, actions);
    this.status = this.make("p", "chain-status");
    this.status.setAttribute("role", "status");
    this.legend = this.make("ul", "chain-legend");
    this.legend.setAttribute("aria-label", "Block kinds");
    const body = this.make("div", "chain-body");
    this.lanes = this.make("div", "chain-lanes");
    this.detail = this.make("aside", "chain-detail");
    this.detail.setAttribute("aria-label", "The selected block");
    body.append(this.lanes, this.detail);
    dialog.append(head, this.status, this.legend, body);
    dialog.addEventListener("click", (event) => {
      if (event.target === dialog) {
        this.close();
      }
    });
    this.doc.body.append(dialog);
    this.dialog = dialog;
  }

  /**
   * Show the screen and draw it.
   */
  show() {
    this.render();
    if (!this.dialog.open) {
      if (typeof this.dialog.showModal === "function") {
        this.dialog.showModal();
      } else {
        this.dialog.setAttribute("open", "");
      }
    }
    this.doc.documentElement.dataset.chain = "open";
  }

  /**
   * Hide the screen.
   */
  close() {
    if (typeof this.dialog.close === "function") {
      this.dialog.close();
    } else {
      this.dialog.removeAttribute("open");
    }
    delete this.doc.documentElement.dataset.chain;
  }

  /**
   * A block was added: redraw if the screen is open.
   */
  changed() {
    if (this.dialog.open) {
      this.render();
    }
  }

  /**
   * Check every chain, one after the other.
   */
  async checkAll() {
    this.status.textContent = "Checking every chain…";
    let bad = 0;
    let count = 0;
    for (const chat of this.ledger.chats()) {
      const result = await this.check(chat, false);
      count += 1;
      bad += result.ok ? 0 : 1;
    }
    this.status.textContent = bad === 0
      ? `Verified: ${count} chain${count === 1 ? "" : "s"}, every hash, link and signature is right.`
      : `${bad} of ${count} chains failed. The first bad block of each is marked.`;
    this.render();
  }

  /**
   * Check one chain and keep the result for drawing.
   *
   * :param chat: The chat's id.
   * :param draw: True to redraw after the check.
   * :return: The verifier's result.
   */
  async check(chat, draw = true) {
    let result;
    try {
      result = await this.ledger.verify(chat);
    } catch (error) {
      result = {ok: false, index: 0, reason: String(error?.message || error)};
    }
    this.results.set(String(chat), {...result, copy: false});
    if (draw) {
      this.render();
    }
    return result;
  }

  /**
   * Show what a check does to the chain when one block is changed. A copy of the chain is
   * changed and checked; the ledger itself is not touched.
   *
   * :param chat: The chat's id.
   * :param index: The index of the block to change in the copy.
   */
  async tamper(chat, index) {
    await this.ledger.settled();
    const blocks = this.ledger.blocks(chat);
    const target = blocks[index];
    if (!target) {
      return;
    }
    target.name = "changed-after-the-fact";
    const result = await LedgerVerifier.verify(blocks, {root: this.ledger.root(chat)});
    this.results.set(String(chat), {...result, copy: true});
    this.render();
  }

  /**
   * Draw everything.
   */
  render() {
    const kept = new Map([...this.lanes.querySelectorAll(".chain-lane")].map((lane) => [lane.dataset.chat, lane.querySelector(".chain-track")?.scrollLeft || 0]));
    const chats = this.ledger.chats().sort((a, b) => Number(a) - Number(b));
    this.lanes.replaceChildren();
    this.legend.replaceChildren();
    if (chats.length === 0) {
      this.lanes.append(this.make("p", "chain-empty", "Nothing is recorded yet. Ask the assistant something and its chain grows here, one block for each agent and tool call."));
      this.renderDetail(null);
      return;
    }
    const kinds = new Set();
    for (const chat of chats) {
      const blocks = this.ledger.blocks(chat);
      blocks.forEach((block) => kinds.add(block.kind));
      const lane = this.lane(chat, blocks);
      this.lanes.append(lane);
      const track = lane.querySelector(".chain-track");
      if (kept.has(String(chat))) {
        track.scrollLeft = kept.get(String(chat));
      }
    }
    for (const kind of kinds) {
      const item = this.make("li", "chain-key");
      item.dataset.kind = kind;
      item.append(this.make("span", "chain-dot"), LedgerChain.label(kind));
      this.legend.append(item);
    }
    const block = this.selected ? this.ledger.blocks(this.selected.chat)[this.selected.index] : null;
    this.renderDetail(block || null);
  }

  /**
   * Draw one chat's lane.
   *
   * :param chat: The chat's id.
   * :param blocks: Its blocks.
   * :return: The lane element.
   */
  lane(chat, blocks) {
    const result = this.results.get(String(chat)) || null;
    const summary = LedgerChain.summary(blocks);
    const lane = this.make("div", "chain-lane");
    lane.setAttribute("role", "group");
    lane.setAttribute("aria-label", `Chat ${chat}`);
    lane.dataset.chat = String(chat);
    const head = this.make("div", "chain-lane-head");
    const onShow = String(this.chatOf()) === String(chat);
    head.append(this.make("h3", "chain-lane-title", `Chat ${chat}${onShow ? " (on show)" : ""}`));
    head.append(this.make("span", "chain-lane-count", `${summary.total} blocks · ${summary.signers} signers${summary.stops ? ` · ${summary.stops} stops` : ""}${summary.open ? ` · ${summary.open} open` : ""}`));
    const verify = this.make("button", "chain-button chain-lane-verify", "Verify");
    verify.type = "button";
    verify.setAttribute("aria-label", `Verify chat ${chat}`);
    verify.addEventListener("click", () => this.check(chat));
    const verdict = this.make("span", "chain-verdict");
    verdict.setAttribute("role", "status");
    if (result) {
      verdict.dataset.state = result.ok ? "ok" : "bad";
      verdict.textContent = result.ok
        ? `Verified, all ${result.count} blocks`
        : `${result.copy ? "Changed copy: " : ""}block ${result.index} fails, ${result.reason}`;
    }
    head.append(verify, verdict);
    const track = this.make("ol", "chain-track");
    track.setAttribute("aria-label", `Blocks of chat ${chat}`);
    for (const block of blocks) {
      track.append(this.item(chat, block, result));
    }
    const end = this.make("li", "chain-item chain-end");
    end.append(this.make("span", "chain-link"));
    const root = this.make("div", "chain-root");
    root.append(this.make("span", "chain-root-label", "Merkle root"), this.make("code", "chain-hash", (this.ledger.root(chat) || "").slice(0, 16)));
    root.title = "One short value that sums up every block of this chat. Checked by Verify.";
    end.append(root);
    track.append(end);
    lane.append(head, track);
    return lane;
  }

  /**
   * Draw one block and the link before it.
   *
   * :param chat: The chat's id.
   * :param block: The block.
   * :param result: The chain's last check, or null.
   * :return: The list item.
   */
  item(chat, block, result) {
    const state = LedgerChain.linkState(result, block.index);
    const item = this.make("li", "chain-item");
    if (block.index > 0) {
      const link = this.make("span", "chain-link");
      link.dataset.state = state;
      item.append(link);
    }
    const card = this.make("button", "chain-block");
    card.type = "button";
    card.dataset.kind = block.kind;
    card.dataset.index = String(block.index);
    card.dataset.state = state;
    const selected = this.selected && this.selected.chat === String(chat) && this.selected.index === block.index;
    card.setAttribute("aria-pressed", String(Boolean(selected)));
    card.setAttribute("aria-label", `Block ${block.index}, ${LedgerChain.label(block.kind)}, ${LedgerChain.title(block)}`);
    const top = this.make("span", "chain-block-top");
    top.append(this.make("span", "chain-index", `#${block.index}`), this.make("span", "chain-kind", LedgerChain.label(block.kind)));
    const mark = state === "ok" ? "✓" : state === "bad" ? "✗" : "";
    if (mark) {
      top.append(this.make("span", "chain-mark", mark));
    }
    card.append(top, this.make("span", "chain-block-title", LedgerChain.title(block)), this.make("span", "chain-block-signer", block.signer.agent));
    const foot = this.make("span", "chain-block-foot");
    foot.append(this.make("code", "chain-hash", block.hash.slice(0, 8)), this.make("span", "chain-prev", `← ${block.prev.slice(0, 8)}`));
    card.append(foot);
    card.addEventListener("click", () => {
      this.selected = {chat: String(chat), index: block.index};
      this.render();
      const chosen = this.lanes.querySelector('.chain-block[aria-pressed="true"]');
      chosen?.focus();
      chosen?.scrollIntoView?.({block: "nearest", inline: "center"});
    });
    item.append(card);
    return item;
  }

  /**
   * Draw the detail panel.
   *
   * :param block: The selected block, or null.
   */
  renderDetail(block) {
    this.detail.replaceChildren();
    if (!block) {
      this.detail.append(this.make("h3", "chain-detail-title", "Select a block"), this.make("p", "chain-detail-hint", "Choose any card to see who signed it, the hashes that join it to its neighbours, and its other public fields."));
      return;
    }
    this.detail.append(this.make("h3", "chain-detail-title", `Block ${block.index}: ${LedgerChain.label(block.kind)}`));
    const list = this.make("dl", "chain-facts");
    for (const [name, value] of LedgerChain.facts(block)) {
      list.append(this.make("dt", "chain-fact-name", name), this.make("dd", "chain-fact-value", value));
    }
    const tamper = this.make("button", "chain-button chain-tamper", "Change this block in a copy and check");
    tamper.type = "button";
    tamper.title = "Edits one field of a copy of this chain and verifies the copy. The real ledger is not touched.";
    tamper.addEventListener("click", () => this.tamper(this.selected.chat, this.selected.index));
    this.detail.append(list, tamper, this.make("p", "chain-detail-hint", "This is the tamper test: a copy is changed after the fact and checked, and the check names the block where the chain breaks. The real chain is not touched."));
  }
}
