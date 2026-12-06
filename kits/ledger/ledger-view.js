// Copyright 2026 Open Agentic Energy contributors. Licensed under the Apache License, Version 2.0.
//
// The Ledger tab: adds a "Ledger" tab beside a panel's existing content (the swarm graph)
// and lists the blocks of the chat on show, with a "Verify chain" button. Everything is
// drawn with textContent, never as HTML, so no block's contents can add markup.

/**
 * The Ledger tab inside a panel.
 */
export class LedgerView {
  /** What the ledger proves, and what it does not. Shown in the tab. */
  static PROVES = "What this proves: a block cannot be edited, reordered, removed or forged after it was written without Verify failing, and what an agent says it did can be checked against what actually ran.";

  /** What the ledger cannot do. */
  static LIMITS = "What it does not do: it cannot stop hostile code running on this site's own origin, which could sign anything. It records after the fact; it does not prevent anything.";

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
    this.agent = null;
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
    const help = this.make("details", "ledger-help");
    help.append(this.make("summary", "ledger-help-title", "What this proves, and what it does not"));
    help.append(this.make("p", "ledger-proves", LedgerView.PROVES), this.make("p", "ledger-limits", LedgerView.LIMITS));
    this.stats = this.make("p", "ledger-stats");
    const pane = this.make("div", "ledger-pane");
    pane.id = "ledger-pane";
    pane.setAttribute("role", "tabpanel");
    const bar = this.make("div", "ledger-bar");
    this.verifyButton = this.make("button", "ledger-verify", "Verify chain");
    this.verifyButton.type = "button";
    this.verifyButton.addEventListener("click", () => this.verify());
    this.root = this.make("code", "ledger-root");
    this.root.title = "The Merkle root: one short value that summarises every block of this chat.";
    this.status = this.make("p", "ledger-status");
    this.status.setAttribute("role", "status");
    this.downloadButton = this.make("button", "ledger-download", "Download ledger");
    this.downloadButton.type = "button";
    this.downloadButton.addEventListener("click", () => this.download());
    const label = this.make("label", "ledger-contents");
    this.contents = this.make("input", "ledger-contents-box");
    this.contents.type = "checkbox";
    label.append(this.contents, " include contents");
    label.title = "By default the file holds digests only. Ticking this adds the plain values, which can include your account details.";
    this.chainButton = this.make("button", "ledger-chain-open", "Open chain view");
    this.chainButton.type = "button";
    this.chainButton.title = "A full-screen view of every chain of this visit, block by block.";
    this.chainButton.addEventListener("click", () => this.openChain());
    bar.append(this.chainButton, this.verifyButton, this.downloadButton, label);
    const meta = this.make("div", "ledger-meta");
    meta.append(this.root, this.status);
    this.list = this.make("ol", "ledger-blocks");
    this.list.setAttribute("aria-label", "Ledger blocks of this chat");
    pane.append(help, this.stats, bar, meta, this.list);
    const heading = this.panel.firstElementChild;
    if (heading) {
      heading.after(tabs);
    } else {
      this.panel.prepend(tabs);
    }
    this.panel.append(pane);
    this.pane = pane;
    // A click on a node of the swarm graph selects that agent here (capture, so the
    // graph's own tooltip and pinning still run).
    this.panel.addEventListener("click", (event) => {
      const node = event.target?.closest?.(".swarm-node");
      if (node) {
        this.select((node.getAttribute("aria-label") || "").split(",")[0], true);
      }
    }, true);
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
      this.mark();
    }
  }

  /**
   * A block was added: redraw if the pane is on show.
   */
  changed() {
    if (!this.pane.hidden) {
      this.refresh();
    }
    this.ledger.chainScreen?.changed();
  }

  /**
   * Open the full-screen chain view. It is loaded on first use, so the tab works without it.
   */
  async openChain() {
    try {
      const {LedgerChain} = await import("./ledger-chain.js");
      LedgerChain.open(this.ledger, this.doc, this.chatOf);
    } catch (error) {
      console.error("The chain view is off", error);
      this.status.textContent = "The chain view could not be opened. The list here still works.";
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
      delete this.status.dataset.state;
      this.shownChat = chat;
    }
    const blocks = this.ledger.blocks(chat);
    const root = this.ledger.root(chat);
    this.root.textContent = root ? `Merkle root ${root.slice(0, 12)}` : "";
    this.list.replaceChildren();
    this.stats.replaceChildren();
    if (blocks.length > 0) {
      const ended = new Set(blocks.filter((block) => block.phase === "end").map((block) => block.span));
      const parts = [
        [String(blocks.length), "blocks"],
        [String(new Set(blocks.map((block) => block.signer.agent)).size), "signers"],
        [String(blocks.filter((block) => block.kind === "stop").length), "stops"],
        [String(blocks.filter((block) => block.phase === "start" && !ended.has(block.span)).length), "open"],
      ];
      for (const [value, label] of parts) {
        const chip = this.make("span", "ledger-stat");
        chip.append(this.make("strong", "ledger-stat-value", value), ` ${label}`);
        this.stats.append(chip);
      }
    }
    if (blocks.length === 0) {
      this.list.append(this.make("li", "ledger-empty", "Nothing is recorded in this chat yet. Ask the assistant something and each agent and tool call is added here."));
      return;
    }
    const ended = new Set(blocks.filter((block) => block.phase === "end").map((block) => block.span));
    for (const block of blocks) {
      const row = this.make("li", "ledger-block");
      row.dataset.index = String(block.index);
      row.dataset.kind = block.kind;
      if (block.span) {
        row.dataset.span = block.span;
      }
      const what = LedgerView.describe(block);
      const signer = block.signer.agent;
      row.append(this.make("span", "ledger-index", String(block.index)), this.make("span", "ledger-signer", signer), this.make("span", "ledger-kind", what), this.make("code", "ledger-hash", block.hash.slice(0, 8)));
      const owner = LedgerView.agentOf(block);
      if (owner) {
        row.tabIndex = 0;
        row.addEventListener("click", () => this.select(owner, false));
        row.addEventListener("keydown", (event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            this.select(owner, false);
          }
        });
        if (owner === this.agent && LedgerView.belongs(block, owner)) {
          row.dataset.active = "yes";
        }
      }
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
    if (block.kind === "a2a") {
      const receipt = block.verification?.receipt?.ok ? "receipt verified" : "receipt FAILED";
      return `a2a ${block.name} ${block.phase} (${block.verification?.card?.ok ? receipt : "card FAILED"})`;
    }
    if (block.phase) {
      return `${block.kind} ${block.name} ${block.phase}`;
    }
    return block.kind;
  }

  /**
   * The agent a block is about, for linking it to the graph.
   *
   * :param block: A block.
   * :return: An agent name, or "" for a block no agent is behind (consent, stops, partner spans).
   */
  static agentOf(block) {
    if (block.kind === "agent") {
      return block.name;
    }
    if (block.kind === "tool") {
      return block.countersigner?.agent || (block.signer.agent !== "runtime" ? block.signer.agent : "");
    }
    return "";
  }

  /**
   * Say whether a block belongs to an agent's node: the agent's own spans, the calls it made
   * and the delegations it countersigned.
   *
   * :param block: A block.
   * :param agent: The agent's name.
   * :return: True when the block is one of that node's.
   */
  static belongs(block, agent) {
    if (block.kind === "agent") {
      return block.name === agent;
    }
    return block.kind === "tool" && (block.signer.agent === agent || block.countersigner?.agent === agent);
  }

  /**
   * Select an agent: highlight its blocks here and its node in the graph.
   *
   * :param agent: The agent's name.
   * :param fromGraph: True when the visitor clicked the node, which toggles the selection.
   */
  select(agent, fromGraph) {
    this.agent = fromGraph && this.agent === agent ? null : agent;
    this.mark();
    if (!this.pane.hidden) {
      this.refresh();
    }
  }

  /**
   * Mark the selected agent's node in the graph, and say how many blocks it has.
   */
  mark() {
    for (const node of this.panel.querySelectorAll(".swarm-node")) {
      const name = (node.getAttribute("aria-label") || "").split(",")[0];
      if (this.agent && name === this.agent) {
        node.setAttribute("data-linked", "yes");
      } else {
        node.removeAttribute("data-linked");
      }
    }
    delete this.status.dataset.state;
    const count = this.agent ? this.ledger.blocks(this.chatOf()).filter((block) => LedgerView.belongs(block, this.agent)).length : 0;
    this.status.textContent = this.agent ? `${this.agent}: ${count} block${count === 1 ? "" : "s"} highlighted, and its node is marked in the graph.` : "";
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
   * Download the chat on show as a JSON file. The file holds digests only unless the box
   * "include contents" is ticked.
   */
  download() {
    const exported = this.ledger.export(this.chatOf(), {contents: this.contents.checked});
    const url = URL.createObjectURL(new Blob([JSON.stringify(exported, null, 2)], {type: "application/json"}));
    const link = this.make("a", "ledger-link");
    link.href = url;
    link.download = `ledger-chat-${exported.chat}.json`;
    this.panel.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    this.status.textContent = exported.includesContents
      ? "Downloaded with contents: the file holds the plain values. Keep it private."
      : "Downloaded with digests only.";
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
    this.status.dataset.state = this.result.ok ? "ok" : "bad";
    this.status.textContent = this.result.ok
      ? `Verified: all ${this.result.count} blocks have the right hash, link and signer.`
      : `Block ${this.result.index} failed: ${this.result.reason}`;
    this.refresh();
  }
}
