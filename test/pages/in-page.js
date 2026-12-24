// Runs inside the page: check.ts reads this file as text and evaluates it. It is not a module, and
// its last expression is the object with the functions below. What must last from one call to the
// next is kept in window.pageCheckTab.
(() => {
  const canvas = new OffscreenCanvas(1, 1).getContext("2d", { willReadFrequently: true });

  /** Any CSS color as [red, green, blue, alpha], also color(srgb …) from color-mix(). */
  function rgba(color) {
    canvas.clearRect(0, 0, 1, 1);
    canvas.fillStyle = color;
    canvas.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = canvas.getImageData(0, 0, 1, 1).data;
    return [r, g, b, a / 255];
  }

  const over = ([r, g, b, a], ground) =>
    [r, g, b].map((value, i) => value * a + ground[i] * (1 - a));

  /** The color behind the content of an element: the grounds of its parents on top of each other. */
  function groundOf(element) {
    const layers = [];
    for (let at = element; at; at = at.parentElement) {
      layers.push(rgba(getComputedStyle(at).backgroundColor));
    }
    const dark = matchMedia("(prefers-color-scheme: dark)").matches;
    return layers.reduceRight(
      (ground, layer) => over(layer, ground),
      Array(3).fill(dark ? 18 : 255),
    );
  }

  function luminance(color) {
    const [r, g, b] = color.map((value) => {
      const part = value / 255;
      return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }

  function contrast(color, ground) {
    const [low, high] = [luminance(over(rgba(color), ground)), luminance(ground)].sort(
      (a, b) => a - b,
    );
    return (high + 0.05) / (low + 0.05);
  }

  /** Not hidden, and not only there for screen readers. */
  function visible(element) {
    const { width, height } = element.getBoundingClientRect();
    return width > 1 && height > 1 && element.checkVisibility({ visibilityProperty: true });
  }

  /** Links, buttons and fields: what Tab must reach. */
  const FOCUSABLE = "a[href], button, input:not([type=hidden]), select, textarea, summary";

  const nameOf = (element) =>
    `<${element.localName}${element.id ? ` id="${element.id}"` : ""} class="${element.getAttribute("class") ?? ""}">`;

  /** An element that can have the focus, with the text or name that tells it apart. */
  const focusName = (element) => {
    // The text of a select is every option on a line of its own, so it is named by its label.
    const content =
      element.localName === "select"
        ? (element.labels[0] ?? element.selectedOptions[0])?.textContent
        : element.textContent;
    const text = element.getAttribute("aria-label") ?? content ?? "";
    // Every problem is one line of output.
    const name = text.replace(/\s+/g, " ").trim() || element.getAttribute("name") || "";
    return `${nameOf(element)} "${name.slice(0, 30)}"`;
  };

  function textProblem(element, text, pseudo) {
    const style = getComputedStyle(element, pseudo);
    const size = Number.parseFloat(style.fontSize);
    const large = size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700);
    const least = large ? 3 : 4.5;
    const found = contrast(style.color, groundOf(element));
    if (found >= least) return [];
    return [
      `"${text.trim().slice(0, 40)}" in ${nameOf(element)} has contrast ${found.toFixed(2)}, not ${least}`,
    ];
  }

  /** The border of a field against what is around it. The border may be on an element around the field. */
  function borderProblem(field) {
    let box = field;
    while (Number.parseFloat(getComputedStyle(box).borderTopWidth) === 0) {
      box = box.parentElement;
      if (box === null || box.localName === "form") return [`${nameOf(field)} has no border`];
    }
    const found = contrast(getComputedStyle(box).borderTopColor, groundOf(box.parentElement));
    if (found >= 3) return [];
    return [`the border of ${nameOf(box)} has contrast ${found.toFixed(2)}, not 3`];
  }

  return {
    /** Opens every "Details", and says what is wrong with the page as it is shown now. */
    measure() {
      for (const details of document.querySelectorAll("details")) details.open = true;
      const problems = [];
      // Not innerWidth, which grows with the page on a phone.
      const { scrollWidth } = document.documentElement;
      const width = Math.round(visualViewport.width * visualViewport.scale);
      if (scrollWidth > width)
        problems.push(`the page is ${scrollWidth} pixels wide, not ${width}`);
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const { parentElement, data } = walker.currentNode;
        if (data.trim() === "" || parentElement.localName === "option" || !visible(parentElement))
          continue;
        problems.push(...textProblem(parentElement, data));
      }
      for (const field of document.querySelectorAll(
        "input:not([type=hidden], [type=checkbox], [type=radio]), select",
      )) {
        if (!visible(field)) continue;
        if (field.localName === "input" && field.value === "" && field.placeholder !== "") {
          problems.push(...textProblem(field, field.placeholder, "::placeholder"));
        } else problems.push(...textProblem(field, field.value || "typed text"));
        problems.push(...borderProblem(field));
      }
      return [...new Set(problems)];
    },

    /**
     * Fills in the form with this address, puts the focus on its button and clicks it, as a person
     * with the keyboard would. Returns the button's id. "fields" also tells forms apart.
     */
    submit(action, fields) {
      const forms = [...document.forms].filter((form) => {
        if (form.getAttribute("action") !== action) return false;
        return Object.entries(fields).every(([name, value]) => {
          const field = form.elements.namedItem(name);
          if (field === null) return false;
          if (field.localName === "select")
            return [...field.options].some((o) => o.value === value);
          if (field.type !== "hidden" || name === "_csrf" || name === "revision") return true;
          return field.value === value;
        });
      });
      if (forms.length !== 1)
        throw new Error(
          `${forms.length} forms with the address ${action} and ${JSON.stringify(fields)}`,
        );
      const [form] = forms;
      for (const [name, value] of Object.entries(fields)) {
        const field = form.elements.namedItem(name);
        if (field.type === "checkbox") field.checked = value === "on";
        else field.value = value;
      }
      const button = form.querySelector('[type="submit"]');
      button.focus();
      button.click();
      return button.id;
    },

    /**
     * Starts a round with the Tab key from the top of the page: the focus is put on an empty marker
     * that is the first element of <body> and that Tab itself never reaches. htmx sends no request
     * during the round, so the refresh of the dashboard cannot replace what is being judged.
     * "focusable" counts the visible links, buttons and fields: a page without any (such as the
     * closed page) has nothing for Tab to reach, and that is not a problem.
     */
    startTab() {
      const focusable = [...document.querySelectorAll(FOCUSABLE)].filter(
        (element) => visible(element) && !element.disabled,
      ).length;
      const start = document.createElement("span");
      start.tabIndex = -1;
      // Outside the grid of <body>. The CSP allows styles set from a script, not in the markup.
      start.style.position = "fixed";
      document.body.prepend(start);
      start.focus();
      const hold = (event) => event.preventDefault();
      document.addEventListener("htmx:beforeRequest", hold);
      window.pageCheckTab = { start, hold, focusable, seen: new Set(), problems: [] };
    },

    /**
     * Judges the element that has the focus after a press on Tab: it must be visible and show an
     * outline of at least 2 pixels with a contrast of at least 3:1. True when the round is over: the
     * focus is back on an element it has been on, or it has left the page, or the page has nothing
     * that Tab could reach.
     */
    tabbed() {
      const round = window.pageCheckTab;
      if (round.focusable === 0) return true;
      const element = document.activeElement;
      if (element === null || element === document.body || element === round.start) {
        return round.seen.size > 0;
      }
      if (round.seen.has(element)) return true;
      round.seen.add(element);
      // The folder field of a new share shows its focus on the box around it and the prefix.
      const box = element.closest(".prefix") ?? element;
      const style = getComputedStyle(box);
      if (!visible(element)) {
        round.problems.push(`${focusName(element)} has the focus but cannot be seen`);
      } else if (style.outlineStyle === "none" || Number.parseFloat(style.outlineWidth) < 2) {
        round.problems.push(`${focusName(element)} shows no focus outline of at least 2 pixels`);
      } else {
        const found = contrast(style.outlineColor, groundOf(box.parentElement));
        if (found < 3) {
          round.problems.push(
            `the focus outline of ${focusName(element)} has contrast ${found.toFixed(2)}, not 3`,
          );
        }
      }
      return false;
    },

    /** Ends the round: what was wrong, and every visible link, button and field that Tab did not reach. */
    endTab() {
      const { start, hold, focusable, seen, problems } = window.pageCheckTab;
      document.removeEventListener("htmx:beforeRequest", hold);
      document.activeElement?.blur();
      start.remove();
      // A page with nothing to reach (focusable is 0) is fine; one where Tab reaches nothing is not.
      if (seen.size === 0 && focusable > 0) return ["Tab reaches nothing"];
      // Tab reaches one radio button of a group, and the arrow keys the others.
      const reached = (element) =>
        seen.has(element) ||
        (element.type === "radio" &&
          [...seen].some((other) => other.name === element.name && other.form === element.form));
      for (const element of document.querySelectorAll(FOCUSABLE)) {
        if (visible(element) && !element.disabled && !reached(element)) {
          problems.push(`${focusName(element)} cannot be reached with Tab`);
        }
      }
      return [...new Set(problems)];
    },
  };
})();
