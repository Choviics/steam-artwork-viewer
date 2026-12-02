const splitArtworkGif = (() => {
  const maxCodes = 4096;
  // LZW dictionary keyed by prefix code and color. A generation stamp marks live entries,
  // so clearing the table does not touch its 1M slots. Allocated on first use.
  let dictionaryCodes;
  let dictionaryStamps;
  let generation = 0;

  function encoder(width, height) {
    let bytes = new Uint8Array(1 << 16);
    let length = 0;
    function reserve(extra) {
      if (length + extra <= bytes.length) return;
      let size = bytes.length * 2;
      while (size < length + extra) size *= 2;
      const grown = new Uint8Array(size);
      grown.set(bytes.subarray(0, length));
      bytes = grown;
    }
    function write(values) {
      reserve(values.length);
      for (const value of values) bytes[length++] = value;
    }
    const word = value => write([value & 255, (value >> 8) & 255]);

    write([71, 73, 70, 56, 57, 97]); // GIF89a
    word(width);
    word(height);
    write([0xf7, 255, 0]);
    // Use a shared RGB 3:3:2 palette and reserve the last entry for transparency.
    for (let color = 0; color < 256; color++) {
      write([Math.round((color >> 5) * 255 / 7),
        Math.round(((color >> 2) & 7) * 255 / 7), color === 254 ? 255 : (color & 3) * 85]);
    }
    write([0x21, 0xff, 11, ...Array.from("NETSCAPE2.0", letter => letter.charCodeAt(0)), 3, 1, 0, 0, 0]);

    // Encodes the width × height region at column `left` of an RGBA buffer `stride` pixels wide.
    function frame(rgba, stride, left, delay) {
      write([0x21, 0xf9, 4, 9]);
      word(Math.min(65535, Math.max(0, Math.round(delay / 10000))));
      write([255, 0, 0x2c, 0, 0, 0, 0]);
      word(width);
      word(height);
      write([0, 8]);

      // Worst case is one 12-bit code per pixel plus clear codes and sub-block headers.
      reserve(Math.ceil(width * height * 1.6) + 64);
      dictionaryCodes ??= new Uint16Array(maxCodes * 256);
      dictionaryStamps ??= new Int32Array(maxCodes * 256);
      const codes = dictionaryCodes;
      const stamps = dictionaryStamps;
      const clearCode = 256;
      let live = ++generation;
      let codeSize = 9;
      let nextCode = 258;
      let pending = 0;
      let bits = 0;
      let blockStart = length++;
      let blockLength = 0;
      function writeByte(value) {
        bytes[length++] = value;
        if (++blockLength === 255) {
          bytes[blockStart] = 255;
          blockStart = length++;
          blockLength = 0;
        }
      }
      function writeCode(code) {
        pending |= code << bits;
        bits += codeSize;
        while (bits >= 8) {
          writeByte(pending & 255);
          pending >>>= 8;
          bits -= 8;
        }
      }
      function colorAt(offset) {
        if (rgba[offset + 3] < 128) return 255;
        return Math.min((rgba[offset] & 224) | ((rgba[offset + 1] & 224) >> 3) | (rgba[offset + 2] >> 6), 254);
      }

      writeCode(clearCode);
      let prefix = -1;
      for (let y = 0; y < height; y++) {
        const rowEnd = ((y * stride) + left + width) * 4;
        for (let offset = ((y * stride) + left) * 4; offset < rowEnd; offset += 4) {
          const color = colorAt(offset);
          if (prefix < 0) {
            prefix = color;
            continue;
          }
          const key = (prefix << 8) | color;
          if (stamps[key] === live) {
            prefix = codes[key];
            continue;
          }
          writeCode(prefix);
          if (nextCode === maxCodes) {
            writeCode(clearCode);
            live = ++generation;
            codeSize = 9;
            nextCode = 258;
          } else {
            // The decoder adds each entry one code later, so widen before the code that needs it.
            if (nextCode >= 1 << codeSize) codeSize++;
            stamps[key] = live;
            codes[key] = nextCode++;
          }
          prefix = color;
        }
      }
      writeCode(prefix);
      writeCode(257);
      if (bits) writeByte(pending & 255);
      if (blockLength) {
        bytes[blockStart] = blockLength;
        bytes[length++] = 0;
      } else {
        bytes[blockStart] = 0;
      }
    }

    return {
      frame,
      finish() {
        write([0x3b]);
        return new Blob([bytes.subarray(0, length)], { type: artworkFormats.gif });
      }
    };
  }

  // A message task keeps running in background tabs, where Chrome slows timers to once a second.
  function nextTask() {
    return new Promise(resolve => {
      const channel = new MessageChannel();
      channel.port1.onmessage = () => {
        channel.port1.close();
        resolve();
      };
      channel.port2.postMessage(null);
    });
  }

  return async function (file, signal, onProgress) {
    if (!globalThis.ImageDecoder) throw new Error(artworkText("gifUnsupported"));
    const leftWidth = artworkLeftWidth;
    const rightWidth = artworkRightWidth;
    const width = leftWidth + rightWidth;
    const decoder = new ImageDecoder({ data: file.stream(), type: artworkFormats.gif });
    const abort = () => decoder.close();
    signal.addEventListener("abort", abort, { once: true });
    try {
      await decoder.completed;
      const count = decoder.tracks.selectedTrack?.frameCount;
      if (!count) throw new Error(artworkText("gifEmpty"));
      const { image: first } = await decoder.decode({ frameIndex: 0 });
      const height = Math.max(1, Math.round(first.displayHeight * width / first.displayWidth));
      first.close();
      if (height > 65535) throw new Error(artworkText("gifTooTall", { width }));
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext("2d", { willReadFrequently: true });
      if (!context) throw new Error(artworkText("gifCanvasFailed"));
      const left = encoder(leftWidth, height);
      const right = encoder(rightWidth, height);
      for (let frameIndex = 0; frameIndex < count; frameIndex++) {
        signal.throwIfAborted();
        const { image } = await decoder.decode({ frameIndex });
        try {
          context.clearRect(0, 0, width, height);
          context.drawImage(image, 0, 0, width, height);
          const pixels = context.getImageData(0, 0, width, height).data;
          left.frame(pixels, width, 0, image.duration);
          right.frame(pixels, width, leftWidth, image.duration);
        } finally {
          image.close();
        }
        onProgress(frameIndex + 1, count);
        // Let the browser repaint and handle cancellation between frames.
        await nextTask();
      }
      signal.throwIfAborted();
      return { pieces: [left.finish(), right.finish()] };
    } finally {
      if (!signal.aborted) decoder.close();
      signal.removeEventListener("abort", abort);
    }
  };
})();

async function playArtworkPair(gifs, signal, show) {
  const tracks = [];
  const close = () => tracks.forEach(track => track.decoder.close());
  signal.throwIfAborted();
  let hiddenAt = document.hidden ? performance.now() : null;
  let pausedFor = 0;
  const activeTime = () => (hiddenAt ?? performance.now()) - pausedFor;
  function updateVisibility() {
    const now = performance.now();
    if (document.hidden) {
      hiddenAt ??= now;
    } else if (hiddenAt !== null) {
      pausedFor += now - hiddenAt;
      hiddenAt = null;
    }
  }
  document.addEventListener("visibilitychange", updateVisibility);
  signal.addEventListener("abort", close, { once: true });
  try {
    for (const data of gifs) {
      const decoder = new ImageDecoder({ data, type: artworkFormats.gif });
      tracks.push({ decoder, index: 0, due: 0, loops: 0 });
    }
    await Promise.all(tracks.map(track => track.decoder.tracks.ready));
    signal.throwIfAborted();
    for (const track of tracks) {
      track.info = track.decoder.tracks.selectedTrack;
      if (!track.info?.frameCount) throw new Error(artworkText("gifEmpty"));
      track.canvas = document.createElement("canvas");
      track.context = track.canvas.getContext("2d");
      if (!track.context) throw new Error(artworkText("syncFailed"));
    }

    let start;
    while (true) {
      signal.throwIfAborted();
      const deadline = Math.min(...tracks.map(track => track.due));
      if (deadline === Infinity) return;
      const due = tracks.filter(track => track.due === deadline);
      const decoded = await Promise.allSettled(due.map(track => track.decoder.decode({ frameIndex: track.index })));
      try {
        signal.throwIfAborted();
        const failed = decoded.find(result => result.status === "rejected");
        if (failed) throw failed.reason;
        await waitForArtworkFrame(() => hiddenAt === null &&
          (start === undefined || activeTime() >= start + deadline), signal);
        due.forEach((track, index) => {
          const { image } = decoded[index].value;
          const { canvas, context, info } = track;
          if (!track.index && !track.loops) {
            canvas.width = image.displayWidth;
            canvas.height = image.displayHeight;
          }
          context.clearRect(0, 0, canvas.width, canvas.height);
          context.drawImage(image, 0, 0);
          const delay = (image.duration ?? 0) / 1000;
          track.due += delay < 20 ? 100 : delay;
          track.index += 1;
          if (track.index === info.frameCount) {
            track.index = 0;
            track.loops += 1;
            if (info.frameCount === 1 || track.loops > info.repetitionCount) track.due = Infinity;
          }
        });
        if (start === undefined) {
          start = activeTime();
          show(tracks.map(track => track.canvas));
        }
      } finally {
        for (const result of decoded) {
          if (result.status === "fulfilled") result.value.image.close();
        }
      }
    }
  } finally {
    document.removeEventListener("visibilitychange", updateVisibility);
    signal.removeEventListener("abort", close);
    if (!signal.aborted) close();
  }
}

function waitForArtworkFrame(isDue, signal) {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const abort = () => {
      cancelAnimationFrame(frame);
      reject(signal.reason);
    };
    function tick() {
      if (!isDue()) {
        frame = requestAnimationFrame(tick);
        return;
      }
      signal.removeEventListener("abort", abort);
      resolve();
    }
    let frame = requestAnimationFrame(tick);
    signal.addEventListener("abort", abort, { once: true });
  });
}
