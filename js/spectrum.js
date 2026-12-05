function createAudioSpectrum(audio, canvas, reducedMotion) {
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    const drawing = canvas.getContext("2d");
    if (!AudioContext || !drawing) return null;

    const context = new AudioContext();
    const analyser = context.createAnalyser();
    analyser.fftSize = 2048;
    analyser.smoothingTimeConstant = 0.74;
    analyser.minDecibels = -78;
    analyser.maxDecibels = -18;

    const source = context.createMediaElementSource(audio);
    source.connect(analyser);
    analyser.connect(context.destination);

    const bins = new Uint8Array(analyser.frequencyBinCount);
    const binWidth = context.sampleRate / analyser.fftSize;
    let width = 0;
    let height = 0;
    let gradient;
    let playing = false;
    let frame = 0;

    function paint() {
        analyser.getByteFrequencyData(bins);
        drawing.clearRect(0, 0, width, height);
        const bands = Math.min(36, Math.max(12, Math.floor(width / 22)));
        const pitch = width / (bands * 2);
        const barWidth = Math.max(1, pitch * 0.58);
        const baseline = height * 0.72;
        const middle = width / 2;
        drawing.fillStyle = gradient;

        for (let band = 0; band < bands; band++) {
            const start = Math.floor(45 * (7500 / 45) ** (band / bands) / binWidth);
            const stop = Math.min(bins.length, Math.max(start + 1, Math.floor(45 * (7500 / 45) ** ((band + 1) / bands) / binWidth)));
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
        frame = requestAnimationFrame(paint);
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
    document.addEventListener("visibilitychange", updateAnimation);
    reducedMotion.addEventListener("change", updateAnimation);

    return { audio, resume: () => context.resume() };
}
