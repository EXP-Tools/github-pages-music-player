(() => {
    const $ = id => document.getElementById(id);
    const nativeAudio = $("audio");
    const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
    const backgroundPlayback = matchMedia("(pointer: coarse)").matches ||
        /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ||
        (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    const supportsAudioCapture = typeof (nativeAudio.captureStream || nativeAudio.mozCaptureStream) === "function";
    let audio = nativeAudio;
    let spectrum = null;
    let spectrumUnavailable = false;
    let passiveSpectrum = null;
    let passiveSpectrumUnavailable = false;
    const search = $("search");
    const rows = $("tracks");
    const seek = $("seek");
    const volume = $("volume");
    const lyricsDialog = $("lyrics-dialog");
    const trackDialog = $("track-dialog");
    const navButtons = [...document.querySelectorAll(".nav-button")];
    const pageSize = 40;
    const titles = { library: "曲库", favorites: "我的收藏", queue: "播放队列", history: "最近播放" };
    const modes = [
        { name: "列表循环", icon: "repeat" },
        { name: "随机播放", icon: "shuffle" },
        { name: "单曲循环", icon: "repeat-one" }
    ];

    let library = [];
    let catalogState = "loading";
    let view = "library";
    let category = "";
    let limit = pageSize;
    let displayedTracks = [];
    let favorites = normalizeTracks(readFavorites());
    let favoriteKeys = new Set(favorites.map(track => track.key));
    let queue = normalizeTracks(readStorage("mkPlayer2_playing"));
    let history = normalizeTracks(readStorage("mkPlayer2_his"));
    let queueIndex = -1;
    let currentTrack = null;
    let mode = 0;
    let pendingPlay = false;
    let playRequest = 0;
    let detailRequest = 0;
    let selectedTrack = null;
    let lyricRequest;
    let lyricLines = [];
    let activeLine = -1;
    let noticeTimer;

    function readStorage(key) {
        try {
            return JSON.parse(localStorage.getItem(key));
        } catch {
            return null;
        }
    }

    function saveStorage(key, value) {
        try {
            localStorage.setItem(key, JSON.stringify(value));
            return true;
        } catch {
            return false;
        }
    }

    function readFavorites() {
        const saved = readStorage("musicFavorites");
        if (Array.isArray(saved)) return saved;

        const cookie = document.cookie.split("; ").find(entry => entry.startsWith("musicFavorites="));
        try {
            if (!cookie) return [];
            const value = cookie.slice("musicFavorites=".length);
            return JSON.parse(value.startsWith("%") ? decodeURIComponent(value) : value);
        } catch {
            return [];
        }
    }

    function mediaURL(value) {
        if (typeof value !== "string" || !value.trim() || value === "err") return "";
        try {
            const url = new URL(value, document.baseURI);
            return ["http:", "https:"].includes(url.protocol) ? url.href : "";
        } catch {
            return "";
        }
    }

    function normalizeTracks(value) {
        if (!Array.isArray(value)) return [];
        return value.filter(track => track && typeof track.name === "string").map(track => {
            const url = mediaURL(track.url);
            const folder = url.match(/\/static\/([^/]+)\//)?.[1];
            const artist = Array.isArray(track.artist) ? track.artist.join(" / ") : track.artist;
            return {
                id: track.id,
                source: track.source || "local",
                key: track.id ? (track.source || "local") + ":" + track.id : url || track.name,
                name: track.name,
                artist: artist || "",
                album: track.album || "",
                category: folder ? decodeFolder(folder) : "",
                url,
                pic: mediaURL(track.pic?.split?.("?param=")[0]),
                lyric: mediaURL(track.lyric)
            };
        });
    }

    function decodeFolder(folder) {
        try {
            return decodeURIComponent(folder);
        } catch {
            return folder;
        }
    }

    function icon(name) {
        const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
        const use = document.createElementNS(svg.namespaceURI, "use");
        svg.classList.add("icon");
        svg.setAttribute("aria-hidden", "true");
        use.setAttribute("href", "#i-" + name);
        svg.append(use);
        return svg;
    }

    function label(button, name, iconName) {
        if (iconName) button.querySelector("use").setAttribute("href", "#i-" + iconName);
        button.setAttribute("aria-label", name);
        button.title = name;
    }

    function iconButton(name, iconName, action, extraClass = "") {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "icon-button " + extraClass;
        button.dataset.action = action;
        button.append(icon(iconName));
        label(button, name);
        return button;
    }

    function announce(message) {
        clearTimeout(noticeTimer);
        $("notice").textContent = message;
        noticeTimer = setTimeout(() => { $("notice").textContent = ""; }, 3800);
    }

    function setView(nextView) {
        view = nextView;
        limit = pageSize;
        for (const button of navButtons) {
            if (button.dataset.view === view) button.setAttribute("aria-current", "page");
            else button.removeAttribute("aria-current");
        }
        render();
    }

    function searchable(text) {
        return text.normalize("NFKC").toLocaleLowerCase();
    }

    function renderCategories() {
        const groups = [...new Set(library.map(track => track.category).filter(Boolean))];
        $("categories").replaceChildren(...["", ...groups].map(group => {
            const button = document.createElement("button");
            button.type = "button";
            button.className = "chip";
            button.dataset.category = group;
            button.textContent = group || "全部";
            button.setAttribute("aria-pressed", String(group === category));
            return button;
        }));
    }

    function getDisplayedTracks() {
        if (view === "favorites") return favorites;
        if (view === "queue") return queue;
        if (view === "history") return history;
        const words = searchable(search.value.trim()).split(/\s+/).filter(Boolean);
        return library.filter(track => {
            if (category && category !== track.category) return false;
            const text = searchable([track.name, track.artist, track.album, track.category].join(" "));
            return words.every(word => text.includes(word));
        });
    }

    function setCover(img, url) {
        img.hidden = !url;
        img.classList.remove("is-loaded");
        img.onload = () => { img.classList.add("is-loaded"); };
        img.onerror = () => { img.classList.remove("is-loaded"); };
        if (url) {
            img.src = url;
            if (img.complete && img.naturalWidth) img.classList.add("is-loaded");
        } else {
            img.removeAttribute("src");
        }
    }

    function setFavoriteButton(button, track) {
        const saved = !!track && favoriteKeys.has(track.key);
        button.setAttribute("aria-pressed", String(saved));
        label(button, (saved ? "取消收藏" : "添加收藏") + (track ? "《" + track.name + "》" : ""));
    }

    function trackRow(track, index) {
        const row = document.createElement("li");
        row.className = "track-row";
        row.dataset.index = index;

        const number = document.createElement("span");
        number.className = "track-number";
        number.textContent = String(index + 1).padStart(2, "0");
        number.setAttribute("aria-hidden", "true");

        const primary = document.createElement("button");
        primary.type = "button";
        primary.className = "track-primary";
        primary.dataset.action = "play";
        primary.disabled = !track.url;
        primary.setAttribute("aria-label", "播放《" + track.name + "》");

        const art = document.createElement("span");
        art.className = "track-art artwork";
        art.append(icon("music"));
        if (track.pic) {
            const img = document.createElement("img");
            img.alt = "";
            img.loading = "lazy";
            img.decoding = "async";
            art.append(img);
            setCover(img, track.pic);
        }

        const text = document.createElement("span");
        text.className = "track-text";
        const name = document.createElement("span");
        name.className = "track-name";
        name.textContent = track.name;
        primary.title = track.name;
        const artist = document.createElement("span");
        artist.className = "track-artist";
        artist.textContent = track.artist || track.category || "未知歌手";
        text.append(name, artist);
        primary.append(art, text);

        const album = document.createElement("span");
        album.className = "track-album";
        album.textContent = track.album || "—";

        const actions = document.createElement("div");
        actions.className = "track-actions";
        const favorite = iconButton("收藏", "heart", "favorite", "favorite-button");
        setFavoriteButton(favorite, track);
        actions.append(favorite, iconButton("《" + track.name + "》详情", "more", "detail"));
        row.append(number, primary, album, actions);
        return row;
    }

    function highlightPlaying() {
        for (const row of rows.children) {
            const track = displayedTracks[Number(row.dataset.index)];
            const selected = track?.key === currentTrack?.key;
            row.classList.toggle("is-current", selected);
            if (selected) row.setAttribute("aria-current", "true");
            else row.removeAttribute("aria-current");
        }
    }

    function render() {
        const isLibrary = view === "library";
        const hasSearch = search.value.trim() !== "";
        const status = $("list-status");
        displayedTracks = getDisplayedTracks();
        $("hero").hidden = !isLibrary || hasSearch;
        $("clear-search").hidden = !search.value;
        $("track-heading").textContent = isLibrary && hasSearch ? "搜索结果" : titles[view];
        $("track-count").textContent = isLibrary && catalogState !== "ready" ? "" : displayedTracks.length + " 首歌曲";
        $("categories").hidden = !isLibrary || catalogState !== "ready" || library.length === 0;
        $("clear-list").hidden = !["queue", "history"].includes(view) || displayedTracks.length === 0;
        $("clear-list").textContent = view === "history" ? "清空历史" : "清空队列";
        $("more-tracks").hidden = displayedTracks.length <= limit;
        $("retry-library").hidden = !isLibrary || catalogState !== "error";

        rows.replaceChildren(...displayedTracks.slice(0, limit).map(trackRow));
        status.hidden = displayedTracks.length > 0;
        if (!status.hidden) {
            if (isLibrary && catalogState === "loading") status.textContent = "正在加载曲库…";
            else if (isLibrary && catalogState === "error") status.textContent = "曲库加载失败，请重试。";
            else if (view === "favorites") status.textContent = "点击歌曲旁的爱心，将歌曲加入收藏。";
            else if (view === "history") status.textContent = "最近播放的歌曲会显示在这里。";
            else if (view === "queue") status.textContent = "从曲库播放一首歌，当前列表就会加入队列。";
            else status.textContent = hasSearch ? "没有找到匹配的歌曲，试试其他关键词或分类。" : "这个分类暂无歌曲。";
        }

        $("shuffle-library").disabled = !displayedTracks.some(track => track.url);
        updateTransport();
    }

    async function loadLibrary() {
        catalogState = "loading";
        render();
        try {
            const response = await fetch(mkPlayer.githubAPI, { cache: "no-cache" });
            if (!response.ok) throw new Error("Catalog unavailable");
            const lists = await response.json();
            if (!Array.isArray(lists?.[0]?.item)) throw new Error("Invalid catalog");

            library = normalizeTracks(lists[0].item);
            const latest = new Map(library.map(track => [track.key, track]));
            const refreshMetadata = tracks => tracks.map(track => latest.get(track.key) || track);
            favorites = refreshMetadata(favorites);
            queue = refreshMetadata(queue);
            history = refreshMetadata(history);
            renderCategories();
            catalogState = "ready";
        } catch (error) {
            catalogState = "error";
            console.error("Unable to load music catalog", error);
        }
        render();
    }

    function toggleFavorite(track) {
        if (!track) return;
        const saved = favoriteKeys.has(track.key);
        const next = saved ? favorites.filter(item => item.key !== track.key) : [...favorites, track];
        if (!saveStorage("musicFavorites", next)) {
            const encoded = encodeURIComponent(JSON.stringify(next));
            if (encoded.length > 3800) {
                announce("浏览器存储不可用，收藏未保存。");
                return;
            }
            document.cookie = "musicFavorites=" + encoded + "; max-age=31536000; path=/; SameSite=Lax";
            if (!document.cookie.split("; ").includes("musicFavorites=" + encoded)) {
                announce("浏览器存储不可用，收藏未保存。");
                return;
            }
        }

        favorites = next;
        favoriteKeys = new Set(favorites.map(item => item.key));
        for (const button of rows.querySelectorAll('[data-action="favorite"]')) {
            setFavoriteButton(button, displayedTracks[Number(button.closest("li").dataset.index)]);
        }
        setFavoriteButton($("now-favorite"), currentTrack);
        if (view === "favorites") {
            const focused = document.activeElement.closest(".track-row");
            const previousIndex = Number(focused?.dataset.index ?? -1);
            render();
            if (previousIndex >= 0) {
                const index = Math.min(previousIndex, rows.children.length - 1);
                (rows.children[index]?.querySelector('[data-action="favorite"]') || $("track-heading")).focus();
            }
        }
        announce(saved ? "已取消收藏" : "已加入收藏");
    }

    function updateMode() {
        const active = modes[mode];
        label($("play-mode"), active.name, active.icon);
        $("play-mode").dataset.mode = active.icon;
    }

    function changeMode(nextMode) {
        mode = nextMode;
        updateMode();
        announce(modes[mode].name);
    }

    function formatTime(time) {
        const seconds = Number.isFinite(time) ? Math.floor(time) : 0;
        return Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
    }

    function updateProgress() {
        const ready = !audio.error && Number.isFinite(audio.duration) && audio.duration > 0;
        seek.disabled = !ready;
        seek.max = ready ? audio.duration : 1;
        seek.value = ready ? audio.currentTime : 0;
        seek.style.setProperty("--fill", (ready ? audio.currentTime / audio.duration * 100 : 0) + "%");
        $("elapsed").textContent = formatTime(audio.currentTime);
        $("duration").textContent = formatTime(audio.duration);
        seek.setAttribute("aria-valuetext", $("elapsed").textContent + "，总时长 " + $("duration").textContent);
        syncLyrics();
    }

    function updateTransport() {
        const playable = queue.some(track => track.url) || displayedTracks.some(track => track.url);
        const playing = !!currentTrack && !audio.paused && !audio.error;
        $("play").disabled = !currentTrack && !playable;
        $("previous").disabled = queue.filter(track => track.url).length < 2;
        $("next").disabled = $("previous").disabled;
        label($("play"), playing || pendingPlay ? "暂停" : "播放", playing || pendingPlay ? "pause" : "play");
        highlightPlaying();
    }

    function updateVolume() {
        volume.value = audio.volume;
        volume.style.setProperty("--fill", audio.volume * 100 + "%");
        const silent = audio.muted || audio.volume === 0;
        $("mute").setAttribute("aria-pressed", String(silent));
        label($("mute"), silent ? "取消静音" : "静音", silent ? "mute" : "volume");
    }

    function rememberPlayback() {
        if (!currentTrack) return;
        history = [currentTrack, ...history.filter(track => track.key !== currentTrack.key)].slice(0, 300);
        saveStorage("mkPlayer2_his", history);
        if (view === "history") render();
    }

    function audioForTrack(url) {
        if (backgroundPlayback || !canAnalyzeAudio(url) || reducedMotion.matches || spectrumUnavailable) return nativeAudio;

        if (!spectrum) {
            if (navigator.userActivation && !navigator.userActivation.isActive) return nativeAudio;
            const element = document.createElement("audio");
            element.preload = nativeAudio.preload;
            element.crossOrigin = "anonymous";
            try {
                spectrum = createAudioSpectrum(element, $("audio-spectrum"), reducedMotion);
            } catch {
                spectrumUnavailable = true;
            }
            if (!spectrum) {
                spectrumUnavailable = true;
                return nativeAudio;
            }
            bindAudioEvents(element);
        }
        return spectrum.audio;
    }

    function prepareMobilePlayback() {
        try {
            if (navigator.audioSession && navigator.audioSession.type !== "playback") {
                navigator.audioSession.type = "playback";
            }
        } catch {
            // Optional platform support does not affect the native player.
        }

        if (document.hidden || reducedMotion.matches || passiveSpectrumUnavailable || !canAnalyzeAudio(currentTrack.url)) return;
        if (supportsAudioCapture && nativeAudio.crossOrigin !== "anonymous") return;
        try {
            passiveSpectrum ??= createAudioSpectrum(nativeAudio, $("audio-spectrum"), reducedMotion, true);
            passiveSpectrumUnavailable = !passiveSpectrum;
            passiveSpectrum?.resume().catch(() => {});
        } catch {
            passiveSpectrumUnavailable = true;
        }
    }

    function switchAudio(next) {
        if (audio === next) return;
        const previous = audio;
        audio = next;
        audio.volume = previous.volume;
        audio.muted = previous.muted;
        audio.id = previous.id;
        previous.replaceWith(audio);
        previous.removeAttribute("id");
        previous.pause();
        previous.removeAttribute("src");
        previous.load();
    }

    function retryWithoutSpectrum() {
        switchAudio(nativeAudio);
        audio.removeAttribute("crossorigin");
        audio.src = currentTrack.url;
        updateProgress();
        requestPlay();
    }

    function requestPlay() {
        const request = ++playRequest;
        pendingPlay = true;
        updateTransport();
        if (backgroundPlayback) {
            prepareMobilePlayback();
        } else if (audio === spectrum?.audio) {
            spectrum.resume().catch(() => {
                if (request === playRequest) retryWithoutSpectrum();
            });
        }
        audio.play().catch(error => {
            if (request !== playRequest) return;
            pendingPlay = false;
            updateTransport();
            if (error.name !== "AbortError" && !audio.error) announce("播放未开始，请再点一次播放。");
        });
    }

    function playTrack(index, force = false) {
        const track = queue[index];
        if (!track?.url) return;

        if (!force && index === queueIndex && currentTrack?.key === track.key && !audio.error) {
            if (audio.ended) audio.currentTime = 0;
            requestPlay();
            return;
        }

        ++playRequest;
        queueIndex = index;
        currentTrack = track;
        switchAudio(audioForTrack(track.url));
        if (backgroundPlayback) {
            if (supportsAudioCapture && canAnalyzeAudio(track.url)) audio.crossOrigin = "anonymous";
            else audio.removeAttribute("crossorigin");
        }
        updateCurrentTrack();
        audio.src = track.url;
        updateProgress();
        requestPlay();
    }

    function startFromView(index) {
        if (view !== "queue") {
            queue = displayedTracks.slice();
            saveStorage("mkPlayer2_playing", queue);
            queueIndex = -1;
        }
        playTrack(index);
    }

    function moveTrack(direction, automatic = false) {
        const indexes = queue.map((track, index) => track.url ? index : -1).filter(index => index >= 0);
        if (!indexes.length) return;
        const position = indexes.indexOf(queueIndex);

        if (automatic && mode === 2 && position >= 0) {
            audio.currentTime = 0;
            requestPlay();
        } else if (mode === 1 && direction > 0 && indexes.length > 1) {
            const choices = indexes.filter(index => index !== queueIndex);
            playTrack(choices[Math.floor(Math.random() * choices.length)]);
        } else {
            const next = position < 0 ? (direction > 0 ? 0 : indexes.length - 1) :
                (position + direction + indexes.length) % indexes.length;
            playTrack(indexes[next]);
        }
    }

    function togglePlayback() {
        if (pendingPlay || !audio.paused) {
            ++playRequest;
            pendingPlay = false;
            audio.pause();
            updateTransport();
        } else if (currentTrack) {
            playTrack(queueIndex, !!audio.error);
        } else if (queue.some(track => track.url)) {
            const lastPlayed = queue.findIndex(track => track.url && track.key === history[0]?.key);
            if (lastPlayed >= 0) playTrack(lastPlayed);
            else moveTrack(1);
        } else {
            const index = displayedTracks.findIndex(track => track.url);
            if (index >= 0) startFromView(index);
        }
    }

    function updateCurrentTrack() {
        const track = currentTrack;
        $("now-title").textContent = track?.name || "还没开始播放";
        $("now-artist").textContent = track ? track.artist || track.album || track.category || "未知歌手" : "在曲库选一首歌";
        $("mini-title").textContent = track?.name || "未播放";
        $("mini-artist").textContent = track?.artist || track?.category || "";
        $("lyrics-dialog-heading").textContent = track?.name || "同步歌词";
        $("lyrics-dialog-artist").textContent = track?.artist || "";
        $("now-favorite").disabled = !track;
        setFavoriteButton($("now-favorite"), track);
        setCover($("now-cover"), track?.pic);
        setCover($("mini-cover"), track?.pic);
        loadLyrics(track?.lyric);
    }

    function showLyrics(lines, message = "") {
        lyricLines = lines;
        activeLine = -1;
        for (const [list, status] of [[$("lyrics"), $("lyrics-status")], [$("dialog-lyrics"), $("dialog-lyrics-status")]]) {
            list.replaceChildren(...lines.map(line => {
                const item = document.createElement("li");
                item.textContent = line.text;
                return item;
            }));
            list.parentElement.scrollTop = 0;
            status.textContent = message;
            status.hidden = !message;
        }
        syncLyrics(true);
    }

    async function loadLyrics(url) {
        lyricRequest?.abort();
        if (!url) {
            showLyrics([], currentTrack ? "这首歌暂无歌词" : "播放后在这里查看歌词");
            return;
        }
        lyricRequest = new AbortController();
        const { signal } = lyricRequest;
        showLyrics([], "正在加载歌词…");
        try {
            const response = await fetch(url, { signal });
            if (!response.ok) throw new Error("Lyrics unavailable");
            const bytes = await response.arrayBuffer();
            let text;
            try {
                text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
            } catch {
                text = new TextDecoder("gb18030").decode(bytes);
            }
            if (signal.aborted) return;
            const lines = parseLyric(text);
            showLyrics(lines, lines.length ? "" : "这首歌暂无同步歌词");
        } catch {
            if (!signal.aborted) showLyrics([], "歌词暂时无法加载");
        }
    }

    function syncLyrics(force = false) {
        if (!lyricLines.length) return;
        let low = 0;
        let high = lyricLines.length;
        while (low < high) {
            const mid = (low + high) >> 1;
            if (lyricLines[mid].time <= audio.currentTime) low = mid + 1;
            else high = mid;
        }

        const index = low - 1;
        if (!force && index === activeLine) return;
        activeLine = index;
        for (const list of [$("lyrics"), $("dialog-lyrics")]) {
            list.querySelector(".active-line")?.classList.remove("active-line");
            const line = list.children[index];
            if (!line) {
                list.parentElement.scrollTop = 0;
                continue;
            }
            line.classList.add("active-line");
            const viewport = list.parentElement;
            const offset = line.offsetTop - (viewport.clientHeight - line.offsetHeight) / 2;
            viewport.scrollTo({ top: offset, behavior: !force && !matchMedia("(prefers-reduced-motion: reduce)").matches ? "smooth" : "instant" });
        }
    }

    function showTrackDetails(track) {
        selectedTrack = track;
        ++detailRequest;
        $("track-dialog-name").textContent = track.name;
        $("track-dialog-meta").textContent = [track.artist, track.album, track.category].filter(Boolean).join(" · ");
        $("open-track").href = track.url;
        $("open-track").hidden = !track.url;
        $("copy-link").disabled = !track.url;
        $("download-track").disabled = !track.url;
        $("track-dialog-status").textContent = track.url ? "" : "这首歌暂无可用音频链接。";
        trackDialog.showModal();
    }

    async function downloadTrack() {
        const track = selectedTrack;
        if (!track?.url) return;
        const request = ++detailRequest;
        $("download-track").disabled = true;
        $("track-dialog-status").textContent = "正在准备下载…";
        let objectURL;
        try {
            const link = document.createElement("a");
            link.href = track.url;
            if (link.origin !== location.origin) {
                const response = await fetch(track.url);
                if (!response.ok) throw new Error("Download unavailable");
                objectURL = URL.createObjectURL(await response.blob());
                link.href = objectURL;
            }
            if (request !== detailRequest) return;
            const extension = new URL(track.url).pathname.match(/\.[a-z0-9]+$/i)?.[0] || ".mp3";
            link.download = track.name.toLowerCase().endsWith(extension.toLowerCase()) ? track.name : track.name + extension;
            document.body.append(link);
            link.click();
            link.remove();
            $("track-dialog-status").textContent = "已发起下载。";
        } catch {
            if (request === detailRequest) $("track-dialog-status").textContent = "下载失败，可通过「打开音频」再保存。";
        } finally {
            if (objectURL) setTimeout(() => URL.revokeObjectURL(objectURL), 1500);
            if (request === detailRequest) $("download-track").disabled = false;
        }
    }

    for (const button of navButtons) {
        button.addEventListener("click", () => {
            if (button.dataset.view !== "library") search.value = "";
            setView(button.dataset.view);
            window.scrollTo(0, 0);
        });
    }
    search.addEventListener("input", () => {
        if (view !== "library") category = "";
        setView("library");
        for (const button of $("categories").children) {
            button.setAttribute("aria-pressed", String(button.dataset.category === category));
        }
    });
    $("clear-search").addEventListener("click", () => {
        search.value = "";
        setView("library");
        search.focus();
    });
    $("categories").addEventListener("click", event => {
        const button = event.target.closest("[data-category]");
        if (!button) return;
        category = button.dataset.category;
        for (const chip of $("categories").children) chip.setAttribute("aria-pressed", String(chip === button));
        limit = pageSize;
        render();
    });

    rows.addEventListener("click", event => {
        const button = event.target.closest("[data-action]");
        if (!button) return;
        const index = Number(button.closest("li").dataset.index);
        const track = displayedTracks[index];
        if (button.dataset.action === "play") startFromView(index);
        if (button.dataset.action === "favorite") toggleFavorite(track);
        if (button.dataset.action === "detail") showTrackDetails(track);
    });

    $("more-tracks").addEventListener("click", () => {
        const first = limit;
        limit += pageSize;
        rows.append(...displayedTracks.slice(first, limit).map((track, index) => trackRow(track, first + index)));
        $("more-tracks").hidden = displayedTracks.length <= limit;
        highlightPlaying();
        rows.children[first]?.querySelector("button:not(:disabled)")?.focus();
    });
    $("retry-library").addEventListener("click", loadLibrary);
    $("clear-list").addEventListener("click", () => {
        if (view === "history") {
            history = [];
            saveStorage("mkPlayer2_his", history);
        } else {
            ++playRequest;
            pendingPlay = false;
            queue = [];
            queueIndex = -1;
            currentTrack = null;
            audio.pause();
            audio.removeAttribute("src");
            audio.load();
            saveStorage("mkPlayer2_playing", queue);
            updateCurrentTrack();
            updateProgress();
        }
        render();
        $("track-heading").focus();
    });

    $("shuffle-library").addEventListener("click", () => {
        const indexes = displayedTracks.map((track, index) => track.url ? index : -1).filter(index => index >= 0);
        const choices = indexes.filter(index => displayedTracks[index].key !== currentTrack?.key);
        const pool = choices.length ? choices : indexes;
        if (pool.length) {
            changeMode(1);
            startFromView(pool[Math.floor(Math.random() * pool.length)]);
        }
    });

    $("play").addEventListener("click", togglePlayback);
    $("previous").addEventListener("click", () => moveTrack(-1));
    $("next").addEventListener("click", () => moveTrack(1));
    $("play-mode").addEventListener("click", () => changeMode((mode + 1) % modes.length));
    $("now-favorite").addEventListener("click", () => toggleFavorite(currentTrack));
    $("mute").addEventListener("click", () => {
        if (audio.volume === 0) {
            audio.volume = 0.6;
            audio.muted = false;
        } else {
            audio.muted = !audio.muted;
        }
    });
    volume.addEventListener("input", () => {
        audio.muted = false;
        audio.volume = Number(volume.value);
    });
    seek.addEventListener("input", () => {
        if (!seek.disabled) audio.currentTime = Number(seek.value);
        updateProgress();
    });

    function bindAudioEvents(element) {
        function listen(event, callback) {
            element.addEventListener(event, () => {
                if (audio === element) callback();
            });
        }

        listen("playing", () => {
            pendingPlay = false;
            if (currentTrack && history[0]?.key !== currentTrack.key) rememberPlayback();
            updateTransport();
        });
        listen("pause", updateTransport);
        listen("ended", () => moveTrack(1, true));
        listen("error", () => {
            if (!currentTrack) return;
            if (audio === spectrum?.audio || audio.hasAttribute("crossorigin")) {
                retryWithoutSpectrum();
                return;
            }
            pendingPlay = false;
            updateProgress();
            updateTransport();
            announce("这首歌无法播放，可重试或切换下一首。");
        });
        for (const event of ["timeupdate", "durationchange", "loadedmetadata", "emptied"]) {
            listen(event, updateProgress);
        }
        listen("volumechange", () => {
            updateVolume();
            saveStorage("mkPlayer2_volume", audio.volume);
        });
    }

    bindAudioEvents(nativeAudio);

    for (const id of ["expand-lyrics", "player-lyrics"]) {
        $(id).addEventListener("click", () => {
            lyricsDialog.showModal();
            syncLyrics(true);
        });
    }
    $("download-track").addEventListener("click", downloadTrack);
    $("copy-link").addEventListener("click", async () => {
        if (!selectedTrack?.url) return;
        const request = detailRequest;
        try {
            await navigator.clipboard.writeText(selectedTrack.url);
            if (request === detailRequest) $("track-dialog-status").textContent = "已复制歌曲链接。";
        } catch {
            if (request === detailRequest) $("track-dialog-status").textContent = "复制失败，可从「打开音频」复制地址。";
        }
    });
    trackDialog.addEventListener("close", () => {
        ++detailRequest;
        selectedTrack = null;
    });

    document.addEventListener("keydown", event => {
        const target = event.target;
        if ($("music-app").hidden || event.repeat || document.querySelector("dialog[open]") ||
            target.closest("input, textarea, select, [contenteditable]")) return;
        if ((event.ctrlKey || event.metaKey) && ["ArrowLeft", "ArrowRight"].includes(event.key) && !$("next").disabled) {
            event.preventDefault();
            moveTrack(event.key === "ArrowLeft" ? -1 : 1);
        } else if (event.code === "Space" && !target.closest("button, a") && !$("play").disabled) {
            event.preventDefault();
            togglePlayback();
        }
    });

    const masthead = document.querySelector(".masthead");
    const stickyHeadings = new ResizeObserver(entries => {
        for (const { target } of entries) {
            const property = target === masthead ? "--masthead-height" : "--track-toolbar-height";
            document.documentElement.style.setProperty(property, target.offsetHeight + "px");
        }
    });
    stickyHeadings.observe(masthead);
    stickyHeadings.observe(document.querySelector(".track-toolbar"));

    document.addEventListener("library:open", () => {
        const savedVolume = readStorage("mkPlayer2_volume");
        audio.volume = typeof savedVolume === "number" && savedVolume >= 0 && savedVolume <= 1 ? savedVolume : 0.6;
        updateVolume();
        updateMode();
        loadLibrary();
    }, { once: true });
})();
