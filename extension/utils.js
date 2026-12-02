function decodeArtworkBytes(base64) {
  if (Uint8Array.fromBase64) return Uint8Array.fromBase64(base64);
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

function makeArtworkElement(tag, key) {
  const node = document.createElement(tag);
  if (key) localizeArtworkNode(node, key);
  return node;
}

function makeArtworkButton(key, variant = "secondary") {
  const button = makeArtworkElement("button", key);
  button.type = "button";
  button.className = "sav-" + variant;
  return button;
}

function makeArtworkField(key, control) {
  const field = makeArtworkElement("label");
  field.className = "sav-field";
  field.append(makeArtworkElement("span", key), control);
  return field;
}

// Tone: "" for information, or "busy", "success", or "error".
function setArtworkStatus(node, key, values, tone = "") {
  localizeArtworkNode(node, key, values);
  if (!key) node.textContent = "";
  node.dataset.tone = tone;
}

function makeArtworkStatus() {
  const status = makeArtworkElement("p");
  status.className = "sav-status";
  status.setAttribute("role", "status");
  return status;
}

function makeArtworkDialog(titleKey, ...content) {
  const dialog = makeArtworkElement("dialog");
  dialog.className = "sav-dialog";
  localizeArtworkNode(dialog, titleKey, {}, "aria-label");
  const header = makeArtworkElement("header");
  header.className = "sav-header";
  const close = makeArtworkElement("button");
  close.type = "button";
  close.className = "sav-close";
  close.textContent = "×";
  localizeArtworkNode(close, "close", {}, "aria-label");
  localizeArtworkNode(close, "close", {}, "title");
  close.addEventListener("click", () => dialog.close());
  header.append(makeArtworkElement("h2", titleKey), makeArtworkLanguagePicker(), close);
  const body = makeArtworkElement("div");
  body.className = "sav-body";
  body.append(header, ...content);
  dialog.append(body);

  // Close on a click that both starts and ends on the backdrop, so text selection drags stay open.
  const onBackdrop = event => {
    if (event.target !== dialog) return false;
    const box = dialog.getBoundingClientRect();
    return event.clientX < box.left || event.clientX > box.right ||
      event.clientY < box.top || event.clientY > box.bottom;
  };
  let pressedBackdrop = false;
  dialog.addEventListener("pointerdown", event => { pressedBackdrop = onBackdrop(event); });
  dialog.addEventListener("click", event => {
    if (pressedBackdrop && onBackdrop(event)) dialog.close();
    pressedBackdrop = false;
  });
  return dialog;
}
