import { clear, h, icon } from "./ui.js";

/**
 * Keyboard and search controller. Pointer events remain native; this class only
 * adds shortcuts and the suggestion list on top.
 */
export class KeyboardEngine {
  constructor(app) {
    this.app = app;
    this.searchEngines = app.searchEngines;
    this.activeCategoryKey = null;
    this.chordTimeout = 0;
    this.chordDuration = 2500;
    this.launchDelay = 140;
    this.searchInput = document.getElementById("search-input");
    this.searchForm = document.getElementById("search-form");
    this.suggestionsElement = document.getElementById("search-suggestions");
    this.enginePicker = document.getElementById("engine-picker");
    this.filteredResults = [];
    this.selectedResultIndex = -1;
    this.searchBlurTimer = 0;
    this.pendingNewTab = false;

    this.bindGlobalEvents();
    this.bindSearchEvents();
  }

  bindGlobalEvents() {
    window.addEventListener("keydown", (event) => this.handleKeyDown(event));
  }

  isTextEntry(target) {
    if (!target) return false;
    const tag = target.tagName;
    return (
      tag === "INPUT" ||
      tag === "TEXTAREA" ||
      tag === "SELECT" ||
      target.isContentEditable
    );
  }

  isInteractive(target) {
    return Boolean(target?.closest("a, button, summary, [role='button']"));
  }

  handleKeyDown(event) {
    if (event.defaultPrevented) return;
    if (this.app.isOnboardingActive()) return;

    // Native dialogs own their keyboard behavior, including Escape and form controls.
    if (this.app.isAnyDialogOpen()) return;

    const target = event.target;
    const textEntry = this.isTextEntry(target);
    const interactive = this.isInteractive(target);
    const modifier = event.ctrlKey || event.metaKey;

    if (event.key === "Escape") {
      if (this.hideSuggestions()) return;
      if (this.enginePicker?.open) {
        this.enginePicker.open = false;
        document.getElementById("engine-picker")?.querySelector("summary")?.focus();
        return;
      }
      if (this.app.collapseExpanded()) return;
      if (textEntry) {
        event.preventDefault();
        target.blur();
      }
      this.resetChord();
      return;
    }

    if (!this.app.isKeyboardDriven()) return;

    // Never steal native activation from focused controls.
    if (interactive && (event.key === "Enter" || event.key === " ")) return;

    // Text fields own their typing. Only deliberate global combos pass through.
    if (textEntry) {
      if (modifier && event.key.toLowerCase() === "e" && !event.altKey) {
        // Preserve the existing Ctrl/Cmd+E shortcut while allowing Cmd+E in text.
        event.preventDefault();
        this.app.toggleEditMode();
      }
      return;
    }

    if (modifier) {
      if (event.altKey) return;
      if (event.key.toLowerCase() === "e") {
        event.preventDefault();
        this.app.toggleEditMode();
        return;
      }
      if (event.key === ",") {
        event.preventDefault();
        this.app.openSettingsDialog();
        return;
      }
      return;
    }
    if (event.altKey) return;

    if (event.key === "+" || event.key === "=") {
      event.preventDefault();
      this.app.openAddLinkModal();
      return;
    }

    if (event.key === "?" || (event.shiftKey && event.key === "/")) {
      event.preventDefault();
      this.app.openHelp();
      return;
    }

    if (event.key === " " || event.key === "/") {
      event.preventDefault();
      this.focusSearch();
      return;
    }

    if (event.key === "ArrowLeft" || event.key === "h") {
      event.preventDefault();
      this.resetChord();
      this.app.navigateCategory(-1);
      return;
    }
    if (event.key === "ArrowRight" || event.key === "l") {
      event.preventDefault();
      this.resetChord();
      this.app.navigateCategory(1);
      return;
    }

    if (event.key === "Backspace") {
      if (this.activeCategoryKey) {
        event.preventDefault();
        this.resetChord();
        this.showHud("Chord cancelled", 900);
      }
      return;
    }

    if (/^[0-9]$/.test(event.key)) {
      const digit = Number(event.key);
      const favorite = this.app.getFavoriteLink(digit);
      if (favorite) {
        event.preventDefault();
        this.showHud(`Launching ${favorite.name} [${digit}]`);
        this.launchLink(favorite, { newTab: this.app.shouldUseNewTab(event) });
      }
      return;
    }

    if (/^[a-zA-Z]$/.test(event.key)) {
      event.preventDefault();
      const pressedKey = event.key.toUpperCase();
      const categoryByKey = this.app.getCategoryByKey(pressedKey);

      if (!this.activeCategoryKey) {
        if (categoryByKey) {
          this.activeCategoryKey = pressedKey;
          this.app.switchCategory(categoryByKey.id);
          this.showHud(`[ ${pressedKey} ] ${categoryByKey.name} — press a link key`);
          this.startChordTimeout();
        } else {
          this.showHud(`No shelf bound to ${pressedKey}`, 1000);
        }
        return;
      }

      const currentCategory = this.app.getCategoryByKey(this.activeCategoryKey);
      if (!currentCategory) {
        this.resetChord();
        return;
      }
      const link = this.app.getLinkByKey(currentCategory.id, pressedKey);
      if (link) {
        this.showHud(`[ ${this.activeCategoryKey} → ${pressedKey} ] Launching ${link.name}`);
        this.app.flashLinkCard(link.id);
        this.launchLink(link, { newTab: this.app.shouldUseNewTab(event) });
        this.resetChord();
        return;
      }

      if (categoryByKey) {
        this.activeCategoryKey = pressedKey;
        this.app.switchCategory(categoryByKey.id);
        this.showHud(`[ ${pressedKey} ] ${categoryByKey.name} — press a link key`);
        this.startChordTimeout();
      } else {
        this.showHud(`[ ${this.activeCategoryKey} → ${pressedKey} ] No link on this key`, 1200);
        this.resetChord();
      }
    }
  }

  launchLink(link, options = {}) {
    const delay = this.launchDelay;
    window.setTimeout(() => {
      this.app.launchLink(link, options);
    }, delay);
  }

  focusSearch() {
    if (!this.searchInput) return;
    this.searchInput.focus();
    this.searchInput.select();
  }

  startChordTimeout() {
    window.clearTimeout(this.chordTimeout);
    this.chordTimeout = window.setTimeout(() => {
      this.resetChord();
    }, this.chordDuration);
  }

  resetChord() {
    window.clearTimeout(this.chordTimeout);
    this.activeCategoryKey = null;
  }

  showHud(text, autoHide = 1800) {
    this.app.showHud(text, autoHide);
  }

  // === SEARCH ===
  bindSearchEvents() {
    if (!this.searchInput || !this.suggestionsElement) return;

    this.searchInput.addEventListener("focus", () => {
      if (this.searchInput.value.trim()) this.handleSearchInput(this.searchInput.value);
    });

    this.searchInput.addEventListener("input", () => {
      this.handleSearchInput(this.searchInput.value);
    });

    this.searchInput.addEventListener("blur", () => {
      window.clearTimeout(this.searchBlurTimer);
      this.searchBlurTimer = window.setTimeout(() => this.hideSuggestions(), 180);
    });

    this.searchInput.addEventListener("keydown", (event) => {
      const suggestionsOpen = !this.suggestionsElement.hidden;
      if (suggestionsOpen && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
        event.preventDefault();
        this.navigateSuggestions(event.key === "ArrowDown" ? 1 : -1);
        return;
      }
      if (suggestionsOpen && event.key === "Enter" && this.selectedResultIndex >= 0) {
        event.preventDefault();
        event.stopPropagation();
        const item = this.filteredResults[this.selectedResultIndex];
        if (item) this.activateSuggestion(item, this.app.shouldUseNewTab(event));
        return;
      }
      if (event.key === "Enter") {
        this.pendingNewTab = this.app.shouldUseNewTab(event);
        this.hideSuggestions();
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        if (this.hideSuggestions()) return;
        if (this.app.collapseExpanded()) return;
        this.searchInput.blur();
      }
    });

    this.searchForm?.addEventListener("submit", (event) => {
      event.preventDefault();
      const newTab = this.pendingNewTab;
      this.pendingNewTab = false;
      this.executeSearch(this.searchInput.value.trim(), newTab);
    });

    this.suggestionsElement.addEventListener("pointerdown", (event) => {
      // Keep input focus while clicking a suggestion.
      event.preventDefault();
    });

    document.addEventListener("pointerdown", (event) => {
      if (!event.target.closest(".command-wrap")) {
        this.hideSuggestions();
        if (this.enginePicker) this.enginePicker.open = false;
      }
    });
  }

  handleSearchInput(rawQuery) {
    const query = rawQuery.trim();
    if (!query) {
      this.hideSuggestions();
      return;
    }

    this.filteredResults = [];
    this.selectedResultIndex = -1;

    if (query.startsWith(":") && !query.includes(" ")) {
      const bangQuery = query.slice(1).toLowerCase();
      const matchingBangs = Object.entries(this.searchEngines)
        .filter(
          ([key, engine]) =>
            key.startsWith(bangQuery) || engine.name.toLowerCase().includes(bangQuery),
        )
        .map(([key, engine]) => ({ type: "engine", key, ...engine }));
      this.filteredResults = matchingBangs;
      if (matchingBangs.length > 0) this.renderSuggestions();
      else this.hideSuggestions();
      return;
    }

    if (query.startsWith(":")) {
      this.hideSuggestions();
      return;
    }

    const matchingLinks = this.app.searchAllLinks(query);
    this.filteredResults = matchingLinks.map((link) => ({ type: "link", link }));
    if (matchingLinks.length > 0) this.renderSuggestions();
    else this.hideSuggestions();
  }

  renderSuggestions() {
    const container = this.suggestionsElement;
    clear(container);
    const items = this.filteredResults.slice(0, 7);
    this.filteredResults = this.filteredResults.slice(0, 7);

    items.forEach((item, index) => {
      const selected = index === this.selectedResultIndex;
      const button =
        item.type === "engine"
          ? h(
              "button",
              {
                class: `suggestion-item${selected ? " is-selected" : ""}`,
                type: "button",
                role: "option",
                id: `search-option-${index}`,
                "aria-selected": String(selected),
                "data-index": String(index),
              },
              h("span", { class: "suggestion-letter suggestion-letter--engine" }, icon("search")),
              h(
                "span",
                { class: "suggestion-copy" },
                h("strong", { text: `${item.name} search` }),
                h("small", { text: "Pick engine, then type a query" }),
              ),
              h("kbd", { class: "keycap", text: item.bang }),
            )
          : h(
              "button",
              {
                class: `suggestion-item${selected ? " is-selected" : ""}`,
                type: "button",
                role: "option",
                id: `search-option-${index}`,
                "aria-selected": String(selected),
                "data-index": String(index),
              },
              h(
                "span",
                { class: "suggestion-letter", text: item.link.name.charAt(0).toUpperCase() || "?" },
              ),
              h(
                "span",
                { class: "suggestion-copy" },
                h("strong", { text: item.link.name }),
                h("small", { text: `${item.link.categoryName} · ${item.link.url}` }),
              ),
              h(
                "span",
                { class: "suggestion-meta" },
                h("kbd", { class: "keycap", text: item.link.key }),
              ),
            );
      button.addEventListener("click", (event) => {
        const active = this.filteredResults[index];
        if (active) this.activateSuggestion(active, this.app.shouldUseNewTab(event));
      });
      button.addEventListener("pointerenter", () => {
        if (this.selectedResultIndex === index) return;
        this.selectedResultIndex = index;
        this.updateSuggestionSelection();
      });
      container.append(button);
    });

    container.hidden = false;
    this.searchInput.setAttribute("aria-expanded", "true");
    this.updateSuggestionSelection();
  }

  updateSuggestionSelection() {
    const buttons = [...this.suggestionsElement.querySelectorAll(".suggestion-item")];
    buttons.forEach((button, index) => {
      const selected = index === this.selectedResultIndex;
      button.classList.toggle("is-selected", selected);
      button.setAttribute("aria-selected", String(selected));
    });
    if (this.selectedResultIndex >= 0) {
      const id = `search-option-${this.selectedResultIndex}`;
      this.searchInput.setAttribute("aria-activedescendant", id);
      document.getElementById(id)?.scrollIntoView({ block: "nearest" });
    } else {
      this.searchInput.removeAttribute("aria-activedescendant");
    }
  }

  navigateSuggestions(direction) {
    if (this.filteredResults.length === 0) return;
    const total = this.filteredResults.length;
    this.selectedResultIndex =
      (this.selectedResultIndex + direction + total) % total;
    this.updateSuggestionSelection();
  }

  activateSuggestion(item, newTab = false) {
    if (item.type === "engine") {
      this.app.setSearchEngine(item.name, item.url);
      this.searchInput.value = "";
      this.hideSuggestions();
      this.searchInput.focus();
      return;
    }
    this.hideSuggestions();
    this.showHud(`Launching ${item.link.name}...`, 1000);
    this.launchLink(item.link, { newTab });
  }

  hideSuggestions() {
    const wasOpen = this.suggestionsElement && !this.suggestionsElement.hidden;
    if (!this.suggestionsElement) return false;
    this.suggestionsElement.hidden = true;
    clear(this.suggestionsElement);
    this.filteredResults = [];
    this.selectedResultIndex = -1;
    this.searchInput?.setAttribute("aria-expanded", "false");
    this.searchInput?.removeAttribute("aria-activedescendant");
    return Boolean(wasOpen);
  }

  executeSearch(rawQuery, newTab = false) {
    if (!rawQuery) return;
    let query = rawQuery;
    let engineUrl = this.app.getCurrentEngineUrl();

    const bangMatch = query.match(/^:([a-zA-Z]+)\s*(.*)$/);
    if (bangMatch) {
      const bang = bangMatch[1].toLowerCase();
      if (this.searchEngines[bang]) {
        engineUrl = this.searchEngines[bang].url;
        query = bangMatch[2].trim();
      }
    }
    if (!query) return;

    const finalUrl = engineUrl + encodeURIComponent(query);
    this.hideSuggestions();
    this.showHud("Searching...", 900);
    this.app.launchSearch(finalUrl, { newTab });
  }
}
