function canAnalyzeAudio(url) {
    const { origin } = new URL(url);
    return origin === location.origin || origin === "https://raw.githubusercontent.com";
}

function createAudioSpectrum(audio, canvas, reducedMotion, passive = false) {
    const drawing = canvas.getContext("2d");
    const Context = window.AudioContext || window.webkitAudioContext;
    const capture = audio.captureStream || audio.mozCaptureStream;
    if (!drawing) return null;

    const reader = passive
        ? (capture && Context ? createCapturedSpectrum(audio, Context, capture) : createDecodedSpectrum(audio))
        : (Context ? createRoutedSpectrum(audio, Context) : null);
    if (!reader) return null;

    let width = 0;
    let height = 0;
    let gradient;
    let playing = !audio.paused && audio.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA;
    let frame = 0;
    let lastPaint = 0;

    function paint(timestamp) {
        frame = requestAnimationFrame(paint);
        if (passive && timestamp - lastPaint < 1000 / 30) return;
        lastPaint = timestamp;

        const bins = reader.read();
        drawing.clearRect(0, 0, width, height);
        if (!bins) return;

        const bands = Math.min(36, Math.max(12, Math.floor(width / 22)));
        const pitch = width / (bands * 2);
        const barWidth = Math.max(1, pitch * 0.58);
        const baseline = height * 0.72;
        const middle = width / 2;
        const frequencySpan = Math.min(7500, bins.length * reader.binWidth) / 45;
        drawing.fillStyle = gradient;

        for (let band = 0; band < bands; band++) {
            const start = Math.min(bins.length - 1, Math.floor(45 * frequencySpan ** (band / bands) / reader.binWidth));
            const stop = Math.min(bins.length, Math.max(start + 1, Math.floor(45 * frequencySpan ** ((band + 1) / bands) / reader.binWidth)));
            let energy = 0;
            for (let bin = start; bin < stop; bin++) energy += bins[bin];
            const level = (energy / (stop - start) / 255) ** 1.2;
            const barHeight = Math.max(1, height * 0.65 * level);
            const offset = (band + 0.5) * pitch;

            drawing.globalAlpha = 0.95;
            drawing.fillRect(middle - offset - barWidth / 2, baseline - barHeight, barWidth, barHeight);
            drawing.fillRect(middle + offset - barWidth / 2, baseline - barHeight, barWidth, barHeight);
            drawing.globalAlpha = 0.24;
            drawing.fillRect(middle - offset - barWidth / 2, baseline + 1, barWidth, barHeight * 0.34);
            drawing.fillRect(middle + offset - barWidth / 2, baseline + 1, barWidth, barHeight * 0.34);
        }
        drawing.globalAlpha = 1;
    }

    function updateAnimation() {
        if (playing && width && height && !document.hidden && !reducedMotion.matches) {
            if (!frame) frame = requestAnimationFrame(paint);
        } else {
            cancelAnimationFrame(frame);
            frame = 0;
            drawing.clearRect(0, 0, width, height);
        }
    }

    new ResizeObserver(() => {
        width = canvas.clientWidth;
        height = canvas.clientHeight;
        const ratio = Math.min(window.devicePixelRatio || 1, 2);
        canvas.width = Math.round(width * ratio);
        canvas.height = Math.round(height * ratio);
        drawing.setTransform(ratio, 0, 0, ratio, 0, 0);
        gradient = drawing.createLinearGradient(0, 0, 0, height);
        gradient.addColorStop(0, "#faeb59");
        gradient.addColorStop(0.32, "#e7b9ff");
        gradient.addColorStop(0.72, "#8c65f3");
        gradient.addColorStop(1, "#513582");
        updateAnimation();
    }).observe(canvas);

    audio.addEventListener("playing", () => {
        playing = true;
        updateAnimation();
    });
    for (const event of ["pause", "waiting", "ended", "emptied", "error"]) {
        audio.addEventListener(event, () => {
            playing = false;
            updateAnimation();
        });
    }

    function updateVisibility() {
        if (passive) {
            if (document.hidden || reducedMotion.matches) reader.idle();
            else if (!audio.paused) reader.resume().catch(() => {});
        }
        updateAnimation();
    }

    document.addEventListener("visibilitychange", updateVisibility);
    reducedMotion.addEventListener("change", updateVisibility);

    return { audio, resume: reader.resume };
}

function createSpectrumAnalyser(context) {
    const analyser = context.createAnalyser();
    analyser.fftSize = 2048;
    analyser.smoothingTimeConstant = 0.74;
    analyser.minDecibels = -78;
    analyser.maxDecibels = -18;
    const bins = new Uint8Array(analyser.frequencyBinCount);

    return {
        analyser,
        binWidth: context.sampleRate / analyser.fftSize,
        read() {
            analyser.getByteFrequencyData(bins);
            return bins;
        },
        resume: () => context.resume()
    };
}

function createRoutedSpectrum(audio, Context) {
    const context = new Context();
    const reader = createSpectrumAnalyser(context);
    context.createMediaElementSource(audio).connect(reader.analyser);
    reader.analyser.connect(context.destination);
    return reader;
}

function createCapturedSpectrum(audio, Context, capture) {
    const context = new Context();
    const reader = createSpectrumAnalyser(context);
    let stream;
    let source;

    function releaseStream() {
        source?.disconnect();
        source = null;
        stream?.getTracks().forEach(track => track.stop());
        stream = null;
    }

    audio.addEventListener("emptied", releaseStream);

    return {
        binWidth: reader.binWidth,
        resume: reader.resume,
        idle() {
            releaseStream();
            context.suspend().catch(() => {});
        },
        read() {
            if (context.state !== "running" || audio.crossOrigin !== "anonymous") return null;
            try {
                if (!stream) stream = capture.call(audio);
                if (!source && stream.getAudioTracks().length) {
                    source = context.createMediaStreamSource(stream);
                    source.connect(reader.analyser);
                }
                return source ? reader.read() : null;
            } catch {
                releaseStream();
                return null;
            }
        }
    };
}

function createDecodedSpectrum(audio) {
    const OfflineContext = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    if (!OfflineContext) return null;

    const sampleRate = 16000;
    const fft = createSpectrumFFT();
    let requestedURL = "";
    let controller;
    let channels;

    function reset() {
        controller?.abort();
        requestedURL = "";
        channels = null;
    }

    async function load(url, request) {
        // WebKit can draw from offline samples without rerouting or playing a second audio element.
        const byteLimit = 20 * 1024 * 1024;
        try {
            const response = await fetch(url, { signal: request.signal });
            if (!response.ok || Number(response.headers.get("Content-Length")) > byteLimit) {
                await response.body?.cancel();
                return;
            }

            const stream = response.body?.getReader();
            if (!stream) return;
            const chunks = [];
            let size = 0;
            for (;;) {
                const { value, done } = await stream.read();
                if (done) break;
                size += value.byteLength;
                if (size > byteLimit) {
                    await stream.cancel();
                    return;
                }
                chunks.push(value);
            }
            if (request.signal.aborted || !size) return;

            const encoded = await new Blob(chunks).arrayBuffer();
            if (request.signal.aborted) return;
            const decoded = await new OfflineContext(1, 1, sampleRate).decodeAudioData(encoded);
            if (request.signal.aborted) return;
            const first = decoded.getChannelData(0);
            channels = decoded.numberOfChannels > 1 ? [first, decoded.getChannelData(1)] : [first];
        } catch {
            // A waveform error has no effect on native playback.
        }
    }

    audio.addEventListener("emptied", reset);

    return {
        binWidth: sampleRate / fft.size,
        resume: async () => {},
        idle() {
            if (!channels) reset();
        },
        read() {
            const url = audio.currentSrc;
            if (url && url !== requestedURL && Number.isFinite(audio.duration) && audio.duration <= 600 && canAnalyzeAudio(url)) {
                reset();
                requestedURL = url;
                controller = new AbortController();
                load(url, controller);
            }
            return channels ? fft.read(channels, audio.currentTime * sampleRate) : null;
        }
    };
}

function createSpectrumFFT() {
    const size = 1024;
    const real = new Float32Array(size);
    const imaginary = new Float32Array(size);
    const bins = new Uint8Array(size / 2);
    const window = Float32Array.from({ length: size }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / size));
    const reversed = new Uint16Array(size);
    for (let i = 1; i < size; i++) reversed[i] = (reversed[i >> 1] >> 1) | ((i & 1) * (size >> 1));

    return {
        size,
        read(channels, position) {
            const start = Math.floor(position) - size / 2;
            const first = channels[0];
            const second = channels[1] || first;
            imaginary.fill(0);
            for (let i = 0; i < size; i++) {
                const sample = ((first[start + i] || 0) + (second[start + i] || 0)) / 2;
                real[reversed[i]] = sample * window[i];
            }

            // Radix-2 FFT over a short, windowed slice at the native player's current position.
            for (let span = 2; span <= size; span *= 2) {
                const half = span / 2;
                for (let offset = 0; offset < half; offset++) {
                    const angle = -2 * Math.PI * offset / span;
                    const cosine = Math.cos(angle);
                    const sine = Math.sin(angle);
                    for (let low = offset; low < size; low += span) {
                        const high = low + half;
                        const r = real[high] * cosine - imaginary[high] * sine;
                        const im = real[high] * sine + imaginary[high] * cosine;
                        real[high] = real[low] - r;
                        imaginary[high] = imaginary[low] - im;
                        real[low] += r;
                        imaginary[low] += im;
                    }
                }
            }

            for (let i = 0; i < bins.length; i++) {
                const decibels = 20 * Math.log10(4 * Math.hypot(real[i], imaginary[i]) / size);
                bins[i] = Math.max(0, Math.min(255, (decibels + 78) * 255 / 60));
            }
            return bins;
        }
    };
}
