(() => {
  const stepKey = "steam-artwork-viewer-guide-step";
  const steps = [
    {
      key: "guideOpen",
      values: { button: () => artworkText("openViewer") },
      action: { key: "openGallery", url: steamOrigin + "/my/images/" }
    },
    { key: "guidePick", values: {} },
    { key: "guideCreate", values: { button: () => artworkText("create") }, diagram: true },
    { key: "guideUpload", values: { button: () => artworkText("upload") } },
    {
      key: "guidePlace",
      values: {
        button: () => artworkText("openShowcaseViewer"),
        place: () => artworkText("useInShowcase"),
        level: artworkShowcaseLevel
      },
      action: { key: "openShowcaseEditor", url: steamShowcaseEditor }
    }
  ];
  const make = makeArtworkElement;

  const header = make("header");
  header.className = "guide-header";
  const icon = make("img");
  icon.src = "icons/artwork-48.png";
  icon.alt = "";
  const name = make("div");
  name.className = "guide-name";
  name.append(make("strong", "extensionName"), make("span", "guideTitle"));
  header.append(icon, name, makeArtworkLanguagePicker());

  const card = make("section");
  card.className = "guide-card";
  card.setAttribute("aria-live", "polite");
  const counter = make("p");
  counter.className = "guide-counter";
  const title = make("h1");
  const body = make("p");
  body.className = "guide-body";
  const diagram = makeSplitDiagram();
  const action = make("button");
  action.type = "button";
  action.className = "guide-action";
  card.append(counter, title, body, diagram, action);

  const nav = make("nav");
  nav.className = "guide-nav";
  const previous = makeArrow("←", "guidePrevious");
  const next = makeArrow("→", "guideNext");
  const dots = make("div");
  dots.className = "guide-dots";
  const dotButtons = steps.map((_, index) => {
    const dot = make("button");
    dot.type = "button";
    localizeArtworkNode(dot, "guideGoTo", { number: index + 1 }, "aria-label");
    dot.addEventListener("click", () => show(index));
    return dot;
  });
  dots.append(...dotButtons);
  nav.append(previous, dots, next);
  document.body.append(header, card, nav);

  function makeArrow(symbol, key) {
    const button = make("button");
    button.type = "button";
    button.className = "guide-arrow";
    button.textContent = symbol;
    localizeArtworkNode(button, key, {}, "aria-label");
    localizeArtworkNode(button, key, {}, "title");
    return button;
  }

  function makeSplitDiagram() {
    const figure = make("div");
    figure.className = "guide-diagram";
    figure.style.gap = artworkGap + "px";
    figure.setAttribute("aria-hidden", "true");
    for (const width of [artworkLeftWidth, artworkRightWidth]) {
      const piece = make("span");
      piece.style.flexGrow = width;
      localizeArtworkNode(piece, "pixels", { value: width });
      figure.append(piece);
    }
    return figure;
  }

  let current = 0;
  function show(index) {
    current = Math.max(0, Math.min(steps.length - 1, index));
    localStorage.setItem(stepKey, current);
    const step = steps[current];
    localizeArtworkNode(counter, "guideStep", { current: current + 1, total: steps.length });
    localizeArtworkNode(title, step.key + "Title");
    localizeArtworkNode(body, step.key + "Body", step.values);
    diagram.hidden = !step.diagram;
    action.hidden = !step.action;
    if (step.action) localizeArtworkNode(action, step.action.key);
    previous.disabled = current === 0;
    next.disabled = current === steps.length - 1;
    dotButtons.forEach((dot, dotIndex) => {
      if (dotIndex === current) dot.setAttribute("aria-current", "step");
      else dot.removeAttribute("aria-current");
    });
  }

  previous.addEventListener("click", () => show(current - 1));
  next.addEventListener("click", () => show(current + 1));
  action.addEventListener("click", async () => {
    await chrome.tabs.create({ url: steps[current].action.url });
    window.close();
  });
  document.addEventListener("keydown", event => {
    if (event.target instanceof HTMLSelectElement) return;
    if (event.key === "ArrowLeft") show(current - 1);
    if (event.key === "ArrowRight") show(current + 1);
  });
  artworkLanguageListeners.add(() => {
    document.documentElement.lang = artworkLanguage;
    return true;
  });
  document.documentElement.lang = artworkLanguage;

  // Resume where the person left off, since opening a Steam page closes the popup.
  show(Number(localStorage.getItem(stepKey)) || 0);
})();
