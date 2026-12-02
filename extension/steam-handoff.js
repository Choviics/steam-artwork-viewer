importScripts("/constants.js");

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  const tab = sender.tab;
  if (sender.frameId !== 0 || tab?.id == null) return;

  if (message.type === artworkMessages.readArtwork && sender.url?.startsWith(steamOrigin + "/")) {
    readArtworkGif(message.url).then(respond, () => respond(null));
    return true;
  }

  if (message.type === artworkMessages.openUpload && /^[\da-f-]{36}$/.test(message.token)) {
    (async () => {
      for (const index of [0, 1]) {
        await chrome.tabs.create({
          url: steamUploadForm + "#sav=" + message.token + ":" + index,
          openerTabId: tab.id,
          active: index === 0
        });
      }
    })().then(() => respond({ ok: true }), error => respond({ error: error.message }));
    return true;
  }

  if (message.type === artworkMessages.readUpload && tab.openerTabId != null &&
      sender.url && new URL(sender.url).origin + new URL(sender.url).pathname === steamUploadForm) {
    const match = String(message.fragment).match(artworkUploadHash);
    if (!match) return;
    chrome.tabs.sendMessage(tab.openerTabId, {
      type: artworkMessages.getFile,
      token: match[1],
      index: Number(match[2])
    }, { frameId: 0 }).then(respond, () => respond(null));
    return true;
  }
});

async function readArtworkGif(value) {
  const url = new URL(value);
  if (url.protocol !== "https:" || url.port || url.username || url.password ||
      !/(^|\.)steamusercontent\.com$|^steamuserimages-a\.akamaihd\.net$/.test(url.hostname)) return null;
  const response = await fetch(url, { credentials: "omit", redirect: "error" });
  if (!response.ok || !response.body) return null;
  // Stop as soon as the signature shows the image is not a GIF.
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  let checked = false;
  for (let read = await reader.read(); !read.done; read = await reader.read()) {
    chunks.push(read.value);
    size += read.value.length;
    if (!checked && size >= 3) {
      const head = joinArtworkChunks(chunks, size);
      if (head[0] !== 0x47 || head[1] !== 0x49 || head[2] !== 0x46) { // "GIF"
        await reader.cancel();
        return null;
      }
      chunks.splice(0, chunks.length, head);
      checked = true;
    }
  }
  return checked ? encodeArtworkBase64(joinArtworkChunks(chunks, size)) : null;
}

function joinArtworkChunks(chunks, size) {
  if (chunks.length === 1) return chunks[0];
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes;
}

function encodeArtworkBase64(bytes) {
  if (bytes.toBase64) return bytes.toBase64();
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 32768) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 32768));
  }
  return btoa(binary);
}
