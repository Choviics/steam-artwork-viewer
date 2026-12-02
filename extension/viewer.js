(() => {
  const gallery = /^\/(id|profiles)\/[^/]+\/images\/?$/.test(location.pathname);
  const detail = /^\/sharedfiles\/filedetails\/?$/.test(location.pathname);
  const showcaseEditor = artworkShowcasePath.test(location.pathname);
  if (!gallery && !detail && !showcaseEditor) return;

  const make = makeArtworkElement;
  const artworkSources = new Map();
  let artworkRetryAt = 0;

  function artworkID(url) {
    if (url.origin !== location.origin || !/^\/sharedfiles\/filedetails\/?$/.test(url.pathname)) return null;
    const id = url.searchParams.get("id");
    return /^\d+$/.test(id || "") ? id : null;
  }

  function visibleTitle(value) {
    const text = value?.trim();
    return text?.replace(/[\s\u2800\u3164\uFFA0\p{Cf}]/gu, "") ? text : "";
  }

  function entries(page) {
    const found = new Map();
    if (detail) {
      const id = artworkID(new URL(location.href));
      if (id) found.set(id, visibleTitle(document.title));
      return found;
    }
    for (const link of page.querySelectorAll('a[href*="sharedfiles/filedetails"]')) {
      const id = artworkID(new URL(link.getAttribute("href"), location.origin));
      if (!id || found.has(id)) continue;
      found.set(id, visibleTitle(link.querySelector("img")?.alt) || visibleTitle(link.title) || visibleTitle(link.textContent));
    }
    return found;
  }

  function artworkRateLimitError() {
    const seconds = Math.max(1, Math.ceil((artworkRetryAt - Date.now()) / 1000));
    return Object.assign(new Error(artworkText("artworkRateLimited", { seconds })), { status: 429 });
  }

  async function fetchArtworkPage(url) {
    if (Date.now() < artworkRetryAt) throw artworkRateLimitError();
    const response = await fetch(url, { credentials: "same-origin", signal: AbortSignal.timeout(steamArtworkRequestTimeout) });
    if (response.status === 429) {
      const retryAfter = response.headers.get("Retry-After")?.trim();
      const now = Date.now();
      const deadline = /^\d+$/.test(retryAfter) ? now + Number(retryAfter) * 1000 : Date.parse(retryAfter);
      artworkRetryAt = Math.max(artworkRetryAt, deadline > now ? deadline : now + artworkRateLimitFallback);
      throw artworkRateLimitError();
    }
    if (!response.ok) throw new Error("HTTP " + response.status);
    return new DOMParser().parseFromString(await response.text(), "text/html");
  }

  async function readArtworkSources(id) {
    const url = new URL("/sharedfiles/filedetails/", location.origin);
    url.searchParams.set("id", id);
    const page = id === artworkID(new URL(location.href)) ? document : await fetchArtworkPage(url);
    return [
      page.querySelector("#ActualMedia img, img#ActualMedia")?.getAttribute("src"),
      page.querySelector(".workshopItemPreviewImageMain img, img.workshopItemPreviewImageMain")?.getAttribute("src"),
      page.querySelector('meta[property="og:image"]')?.content
    ].filter(Boolean).map(value => new URL(value, url)).filter(source => source.protocol === "https:" &&
      /(^|\.)steamusercontent\.com$|^steamuserimages-[\w-]+\.akamaihd\.net$/.test(source.hostname));
  }

  // GIF bytes by source URL, most recently used last. They feed both the <img> and synchronized
  // playback, so each GIF is downloaded once.
  const artworkGifs = new Map();
  const artworkGifData = new WeakMap();

  function readArtworkGif(href) {
    let lookup = artworkGifs.get(href);
    if (lookup) {
      artworkGifs.delete(href);
    } else {
      lookup = Promise.resolve()
        .then(() => chrome.runtime.sendMessage({ type: artworkMessages.readArtwork, url: href }))
        .then(data => data ? decodeArtworkBytes(data) : null)
        .catch(() => {
          // The extension may have been reloaded; the image still loads directly from Steam.
          if (artworkGifs.get(href) === lookup) artworkGifs.delete(href);
          return null;
        });
    }
    artworkGifs.set(href, lookup);
    if (artworkGifs.size > artworkGifCacheSize) artworkGifs.delete(artworkGifs.keys().next().value);
    return lookup;
  }

  async function artwork(id, signal) {
    if (!artworkSources.has(id)) {
      artworkSources.set(id, readArtworkSources(id).catch(error => {
        artworkSources.delete(id);
        throw error;
      }));
    }
    const lookup = artworkSources.get(id);
    const sources = await lookup;
    signal.throwIfAborted();
    for (const source of sources) {
      const gif = globalThis.ImageDecoder ? await readArtworkGif(source.href) : null;
      signal.throwIfAborted();
      const image = make("img");
      image.alt = artworkText("artwork", { id });
      const url = gif ? URL.createObjectURL(new Blob([gif], { type: artworkFormats.gif })) : source.href;
      image.src = url;
      try {
        await image.decode();
        if (gif) artworkGifData.set(image, gif);
        return image;
      } catch {
        // Steam sometimes exposes a fallback image in its page metadata.
      } finally {
        if (gif) URL.revokeObjectURL(url);
      }
      signal.throwIfAborted();
    }
    if (artworkSources.get(id) === lookup) artworkSources.delete(id);
    throw new Error(artworkText("loadFailed"));
  }

  const form = make("form");
  form.className = "sav-pick";
  const left = make("select");
  left.autofocus = true;
  const right = make("select");
  const show = make("button", "show");
  show.className = "sav-secondary";
  const showcase = makeArtworkButton(showcaseEditor ? "useInShowcase" : "useOnProfile", "primary");
  showcase.disabled = true;
  showcase.addEventListener("click", () => {
    if (showcase.disabled) return;
    const editor = new URL(steamShowcaseEditor);
    editor.hash = `sav-showcase=${left.value}:${right.value}`;
    if (showcaseEditor) {
      dialog.close();
      if (location.hash === editor.hash) window.dispatchEvent(new HashChangeEvent("hashchange"));
      else location.hash = editor.hash;
      return;
    }
    window.open(editor, "_blank", "noopener");
  });
  const prepare = makeArtworkButton("create");
  const status = makeArtworkStatus();
  const selection = make("div");
  selection.className = "sav-selection";
  const leftPosition = make("span");
  const rightPosition = make("span");
  selection.append(leftPosition, rightPosition);
  const more = makeArtworkButton("loadMoreArtwork");
  more.hidden = true;
  const images = make("div");
  images.className = "sav-images";
  images.style.gap = artworkGap + "px";
  let previewTimer;
  for (const select of [left, right]) select.addEventListener("change", schedulePreview);
  form.append(makeArtworkField("leftPiece", left), makeArtworkField("rightPiece", right), show);
  const actions = make("div");
  actions.className = "sav-actions";
  actions.append(more, prepare, showcase);
  const dialog = makeArtworkDialog("viewer", form, selection, status, images, actions);

  function markSelection(select, marker, side, offset) {
    marker.hidden = !select.value;
    if (marker.hidden) return;
    localizeArtworkNode(marker, "selectedArtwork", {
      side: () => artworkText(side), position: select.selectedIndex + 1 - offset,
      total: select.options.length - offset, id: select.value
    });
  }

  function updateSelection() {
    markSelection(left, leftPosition, "leftPiece", 1);
    markSelection(right, rightPosition, "rightPiece", 1);
    show.disabled = !left.value && !right.value;
    showcase.disabled = !left.value || !right.value || left.value === right.value;
  }

  function schedulePreview() {
    updateSelection();
    request?.abort();
    clearTimeout(previewTimer);
    previewTimer = setTimeout(() => form.requestSubmit(), artworkPreviewDelay);
  }

  let request;
  form.addEventListener("submit", async event => {
    event.preventDefault();
    clearTimeout(previewTimer);
    updateSelection();
    request?.abort();
    if (show.disabled) {
      images.replaceChildren();
      images.classList.remove("sav-images-pair");
      setArtworkStatus(status, null);
      return;
    }
    const current = new AbortController();
    request = current;
    setArtworkStatus(status, "loading", {}, "busy");
    images.replaceChildren();
    images.classList.toggle("sav-images-pair", Boolean(right.value));
    const results = await Promise.allSettled(
      [left.value, right.value].filter(Boolean).map(id => artwork(id, current.signal))
    );
    if (current.signal.aborted) return;
    const ready = results.filter(result => result.status === "fulfilled").map(result => result.value);
    images.replaceChildren(...ready);
    const dimensions = () => results.map((result, index) => {
      if (result.status === "rejected") return artworkText("pieceError", { number: index + 1, error: result.reason.message });
      const image = result.value;
      return artworkText("dimensions", { width: image.naturalWidth, height: image.naturalHeight });
    }).join(" · ");
    const failed = results.some(result => result.status === "rejected");
    function showDimensions() {
      setArtworkStatus(status, "viewerStatus", { dimensions }, failed ? "error" : "");
    }
    showDimensions();
    const gifs = ready.map(image => artworkGifData.get(image));
    if (ready.length === 2 && gifs.every(Boolean)) {
      try {
        await playArtworkPair(gifs, current.signal, canvases => {
          canvases.forEach((canvas, index) => canvas.setAttribute("aria-label", ready[index].alt));
          images.replaceChildren(...canvases);
          setArtworkStatus(status, "synchronized", { dimensions }, "success");
        });
      } catch {
        if (!current.signal.aborted) {
          images.replaceChildren(...ready);
          showDimensions();
        }
      }
    }
  });
  dialog.addEventListener("close", () => {
    clearTimeout(previewTimer);
    request?.abort();
    images.replaceChildren();
  });

  const localImages = make("div");
  localImages.className = "sav-images sav-images-pair";
  localImages.style.gap = artworkGap + "px";
  const localStatus = makeArtworkStatus();
  let localPlayback;

  let conversion;
  const hint = make("p");
  hint.className = "sav-hint";
  localizeArtworkNode(hint, "createHint", { left: artworkLeftWidth, right: artworkRightWidth });
  const drop = make("label");
  drop.className = "sav-drop";
  const fileInput = make("input");
  fileInput.type = "file";
  fileInput.accept = artworkInputFormats;
  fileInput.autofocus = true;
  const dropDetail = make("span", "dropFormats");
  drop.append(fileInput, make("strong", "dropTitle"), dropDetail);
  const progress = make("progress");
  progress.className = "sav-progress";
  localizeArtworkNode(progress, "preparingPieces", {}, "aria-label");
  progress.hidden = true;
  const download = make("a", "download");
  download.className = "sav-secondary";
  download.download = "steam-artwork.zip";
  download.hidden = true;
  const upload = makeArtworkButton("upload", "primary");
  upload.hidden = true;
  let generatedFiles;
  const stagedFiles = new Map();

  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (message.type !== artworkMessages.getFile || sender.id !== chrome.runtime.id) return;
    const pair = stagedFiles.get(message.token);
    const file = pair?.[message.index];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => respond({ name: file.name, type: file.type, data: reader.result.split(",")[1] });
    reader.onerror = () => respond(null);
    reader.readAsDataURL(file);
    return true;
  });

  upload.addEventListener("click", async () => {
    if (!generatedFiles) return;
    if (!chrome.runtime?.id) {
      showUploadRecovery();
      return;
    }
    const token = crypto.randomUUID();
    stagedFiles.set(token, generatedFiles);
    setTimeout(() => stagedFiles.delete(token), 5 * 60 * 1000);
    upload.disabled = true;
    try {
      const result = await chrome.runtime.sendMessage({ type: artworkMessages.openUpload, token });
      if (!result?.ok) throw new Error(result?.error || artworkText("uploadFailed"));
    } catch (error) {
      stagedFiles.delete(token);
      if (!chrome.runtime?.id || /extension context invalidated/i.test(error.message)) {
        showUploadRecovery();
      } else {
        setArtworkStatus(localStatus, "errorDetail", { error: error.message }, "error");
      }
    } finally {
      upload.disabled = false;
    }
  });

  function showUploadRecovery() {
    setArtworkStatus(localStatus, "uploadRecovery", {}, "error");
  }

  function cancelConversion() {
    conversion?.abort();
    conversion = undefined;
    fileInput.value = "";
    const href = download.getAttribute("href");
    if (href) URL.revokeObjectURL(href);
    download.hidden = true;
    download.removeAttribute("href");
    upload.hidden = true;
    generatedFiles = undefined;
    localPlayback?.abort();
    localPlayback = undefined;
    localImages.replaceChildren();
    progress.hidden = true;
    localizeArtworkNode(dropDetail, "dropFormats");
  }

  // Shows the generated pieces side by side, and plays GIF pieces in sync once decoded.
  function showLocalPieces(pieces) {
    const images = pieces.map((piece, index) => {
      const image = make("img");
      localizeArtworkNode(image, index === 0 ? "leftPiece" : "rightPiece", {}, "alt");
      const url = URL.createObjectURL(piece);
      image.addEventListener("load", () => URL.revokeObjectURL(url), { once: true });
      image.addEventListener("error", () => URL.revokeObjectURL(url), { once: true });
      image.src = url;
      return image;
    });
    localImages.replaceChildren(...images);
    if (!globalThis.ImageDecoder || pieces.some(piece => piece.type !== artworkFormats.gif)) return;
    const playback = new AbortController();
    localPlayback = playback;
    Promise.all(pieces.map(async piece => new Uint8Array(await piece.arrayBuffer())))
      .then(gifs => playArtworkPair(gifs, playback.signal, canvases => {
        canvases.forEach((canvas, index) => canvas.setAttribute("aria-label", images[index].alt));
        localImages.replaceChildren(...canvases);
      }))
      .catch(() => {
        if (!playback.signal.aborted) localImages.replaceChildren(...images);
      });
  }

  async function splitFile(file) {
    cancelConversion();
    if (!file) return;
    const current = new AbortController();
    conversion = current;
    localizeArtworkNode(dropDetail, null);
    dropDetail.textContent = file.name;
    progress.removeAttribute("value");
    progress.hidden = false;
    setArtworkStatus(localStatus, "preparingPieces", {}, "busy");
    try {
      const result = await splitArtwork(file, current.signal, (done, total) => {
        progress.max = total;
        progress.value = done;
        setArtworkStatus(localStatus, "processingFrame", { done, total }, "busy");
      });
      if (current.signal.aborted) return;
      const pair = result.pieces.map((piece, index) => {
        const extension = piece.type === artworkFormats.jpg ? "jpg" : piece.type.split("/")[1];
        const name = artworkText("pieceFile", {
          side: () => artworkText(index === 0 ? "fileLeftSide" : "fileRightSide"), extension
        });
        return new File([piece], name, { type: piece.type });
      });
      const archive = await archiveArtwork(pair);
      if (current.signal.aborted) return;
      generatedFiles = pair;
      showLocalPieces(pair);
      download.href = URL.createObjectURL(archive);
      download.hidden = false;
      upload.hidden = false;
      setArtworkStatus(localStatus, "piecesReady", { left: artworkLeftWidth, right: artworkRightWidth }, "success");
    } catch (error) {
      if (!current.signal.aborted) setArtworkStatus(localStatus, "splitFailed", { error: error.message }, "error");
    } finally {
      if (conversion === current) {
        conversion = undefined;
        progress.hidden = true;
      }
    }
  }

  fileInput.addEventListener("change", () => splitFile(fileInput.files[0]));
  for (const type of ["dragenter", "dragover"]) {
    drop.addEventListener(type, event => {
      if (!event.dataTransfer?.types.includes("Files")) return;
      event.preventDefault();
      drop.classList.add("sav-drop-active");
    });
  }
  drop.addEventListener("dragleave", event => {
    if (!drop.contains(event.relatedTarget)) drop.classList.remove("sav-drop-active");
  });
  drop.addEventListener("drop", event => {
    event.preventDefault();
    drop.classList.remove("sav-drop-active");
    const file = event.dataTransfer.files[0];
    if (file) void splitFile(file);
  });

  const closePreview = makeArtworkButton("backToViewer");
  const localActions = make("div");
  localActions.className = "sav-actions";
  localActions.append(closePreview, download, upload);
  const preview = makeArtworkDialog("create", hint, drop, progress, localStatus, localImages, localActions);
  closePreview.addEventListener("click", () => preview.close());
  prepare.addEventListener("click", () => preview.showModal());
  preview.addEventListener("close", () => {
    cancelConversion();
    setArtworkStatus(localStatus, null);
  });

  const launch = make("button", showcaseEditor ? "openShowcaseViewer" : "openViewer");
  const noLeft = new Option("", "");
  localizeArtworkNode(noLeft, "noLeft");
  const noRight = new Option("", "");
  localizeArtworkNode(noRight, "noRight");
  launch.className = "sav-launch";
  const galleryItems = new Map();
  let galleryPage = 1;
  let galleryEnded = false;

  function showEntries(items) {
    const currentPair = showcaseEditor && !left.options.length ? location.hash.match(artworkShowcaseHash) : null;
    const previousLeft = currentPair?.[1] || left.value;
    const previousRight = currentPair?.[2] || right.value;
    left.replaceChildren(noLeft);
    right.replaceChildren(noRight);
    let position = 0;
    for (const [id, title] of items) {
      position += 1;
      for (const select of [left, right]) {
        const option = new Option("", id);
        localizeArtworkNode(option, "numberedArtwork", {
          position, title: () => title || artworkText("untitledArtwork", { id })
        });
        select.add(option);
      }
    }
    if (items.has(previousLeft)) left.value = previousLeft;
    if (items.has(previousRight)) right.value = previousRight;
    updateSelection();
    more.hidden = !showcaseEditor || galleryEnded;
    if (items.size) form.requestSubmit();
    else {
      setArtworkStatus(status, "noArtwork");
    }
  }

  async function loadGalleryPage() {
    if (more.disabled || galleryEnded) return;
    more.disabled = true;
    setArtworkStatus(status, "loading", {}, "busy");
    try {
      const url = new URL(location.pathname.replace(/\/edit\/showcases\/?$/, "/images/"), steamOrigin);
      if (galleryPage > 1) url.searchParams.set("p", galleryPage);
      const page = await fetchArtworkPage(url);
      const size = galleryItems.size;
      for (const [id, title] of entries(page)) galleryItems.set(id, title);
      galleryEnded = galleryItems.size === size;
      galleryPage += 1;
      if (dialog.open) showEntries(galleryItems);
    } catch (error) {
      if (dialog.open) {
        more.hidden = false;
        if (error.status === 429) setArtworkStatus(status, "errorDetail", { error: error.message }, "error");
        else setArtworkStatus(status, "galleryFailed", {}, "error");
      }
    } finally {
      more.disabled = false;
    }
  }

  more.addEventListener("click", loadGalleryPage);
  launch.addEventListener("click", () => {
    dialog.showModal();
    if (showcaseEditor && (galleryItems.size || galleryEnded)) showEntries(galleryItems);
    else if (showcaseEditor) void loadGalleryPage();
    else showEntries(entries(document));
  });
  document.body.append(launch, dialog, preview);
})();

