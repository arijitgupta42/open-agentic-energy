// Copyright 2026 Open Agentic Energy contributors. Licensed under the Apache License, Version 2.0.
//
// The Ledger tab: adds a "Ledger" tab beside a panel's existing content (the swarm graph)
// and lists the blocks of the chat on show, with a "Verify chain" button. Everything is
// drawn with textContent, never as HTML, so no block's contents can add markup.

/**
 * The Ledger tab inside a panel.
 */
export class LedgerView {
  /**
   * Add the tab to a panel. The panel keeps its heading (its first child); its other
   * children are hidden while the Ledger tab is on show.
   *
   * :param panel: The panel element, such as the "The swarm at work" aside.
   * :param ledger: A Ledger.
   * :param chatOf: A function that gives the id of the chat on show.
   * :return: The view.
   */
  static mount(panel, ledger, chatOf) {
    const view = new LedgerView(panel, ledger, chatOf);
    view.build();
    ledger.onChange = () => view.changed();
    return view;
  }

  constructor(panel, ledger, chatOf) {
    this.panel = panel;
    this.doc = panel.ownerDocument;
    this.ledger = ledger;
    this.chatOf = chatOf;
    this.result = null;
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
   * Build the tab bar and the pane.
   */
  build() {
    const tabs = this.make("div", "ledger-tabs");
    tabs.setAttribute("role", "tablist");
    this.tabs = {};
    for (const [id, label] of [["graph", "Graph"], ["ledger", "Ledger"]]) {
      const tab = this.make("button", "ledger-tab", label);
      tab.type = "button";
      tab.setAttribute("role", "tab");
      tab.dataset.tab = id;
      tab.addEventListener("click", () => this.show(id));
      tabs.append(tab);
      this.tabs[id] = tab;
    }
    const pane = this.make("div", "ledger-pane");
    pane.id = "ledger-pane";
    pane.setAttribute("role", "tabpanel");
    const bar = this.make("div", "ledger-bar");
    this.verifyButton = this.make("button", "ledger-verify", "Verify chain");
    this.verifyButton.type = "button";
    this.verifyButton.addEventListener("click", () => this.verify());
    this.status = this.make("p", "ledger-status");
    this.status.setAttribute("role", "status");
    bar.append(this.verifyButton, this.status);
    this.list = this.make("ol", "ledger-blocks");
    this.list.setAttribute("aria-label", "Ledger blocks of this chat");
    pane.append(bar, this.list);
    const heading = this.panel.firstElementChild;
    if (heading) {
      heading.after(tabs);
    } else {
      this.panel.prepend(tabs);
    }
    this.panel.append(pane);
    this.pane = pane;
    this.show("graph");
  }

  /**
   * Show one tab.
   *
   * :param id: "graph" or "ledger".
   */
  show(id) {
    this.panel.dataset.tab = id;
    this.pane.hidden = id !== "ledger";
    for (const [name, tab] of Object.entries(this.tabs)) {
      tab.setAttribute("aria-selected", String(name === id));
    }
    if (id === "ledger") {
      this.refresh();
    }
  }

  /**
   * A block was added: redraw if the pane is on show.
   */
  changed() {
    if (!this.pane.hidden) {
      this.refresh();
    }
  }

  /**
   * Draw the chat on show's blocks. A chat change clears the last verification.
   */
  refresh() {
    const chat = String(this.chatOf());
    if (chat !== this.shownChat) {
      this.result = null;
      this.status.textContent = "";
      this.shownChat = chat;
    }
    const blocks = this.ledger.blocks(chat);
    this.list.replaceChildren();
    if (blocks.length === 0) {
      this.list.append(this.make("li", "ledger-empty", "Nothing is recorded in this chat yet. Ask the assistant something and each agent and tool call is added here."));
      return;
    }
    const ended = new Set(blocks.filter((block) => block.phase === "end").map((block) => block.span));
    for (const block of blocks) {
      const row = this.make("li", "ledger-block");
      row.dataset.index = String(block.index);
      if (block.span) {
        row.dataset.span = block.span;
      }
      const what = LedgerView.describe(block);
      const signer = block.signer.agent;
      row.append(this.make("span", "ledger-index", String(block.index)), this.make("span", "ledger-signer", signer), this.make("span", "ledger-kind", what), this.make("code", "ledger-hash", block.hash.slice(0, 8)));
      const open = block.phase === "start" && !ended.has(block.span);
      const mark = this.make("span", "ledger-mark", open && (!this.result || this.result.ok) ? "open" : this.markFor(block.index));
      if (open) {
        row.dataset.open = "yes";
        mark.title = "Started, with no end recorded yet. For a change on the page, this means the outcome is unknown.";
      }
      row.append(mark);
      if (this.result && !this.result.ok && this.result.index === block.index) {
        row.dataset.state = "bad";
      }
      this.list.append(row);
    }
  }

  /**
   * Say what a block records, in a few words.
   *
   * :param block: A block.
   * :return: Text such as "agent front start" or "consent localhost:8081 allow".
   */
  static describe(block) {
    const inferred = block.inferred ? " (inferred)" : "";
    if (block.kind === "consent" || block.kind === "confirmation") {
      return `${block.kind} ${block.name} ${block.decision}${block.automatic ? " (automatic)" : ""}${inferred}`;
    }
    if (block.kind === "stop") {
      return `stop ${block.name}${inferred}`;
    }
    if (block.phase) {
      return `${block.kind} ${block.name} ${block.phase}`;
    }
    return block.kind;
  }

  /**
   * The verified mark for a block after the last verification.
   *
   * :param index: The block's index.
   * :return: A tick, a cross, or a dash before any check.
   */
  markFor(index) {
    if (!this.result) {
      return "–";
    }
    if (this.result.ok) {
      return "✓";
    }
    return index < this.result.index ? "✓" : index === this.result.index ? "✗" : "–";
  }

  /**
   * Check the chain on show and report the first failure.
   */
  async verify() {
    this.status.textContent = "Checking…";
    try {
      this.result = await this.ledger.verify(this.chatOf());
    } catch (error) {
      this.result = {ok: false, index: 0, reason: String(error?.message || error)};
    }
    this.status.textContent = this.result.ok
      ? `Verified: all ${this.result.count} blocks have the right hash, link and signer.`
      : `Block ${this.result.index} failed: ${this.result.reason}`;
    this.refresh();
  }
}
