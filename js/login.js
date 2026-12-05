(() => {
    const panel = document.getElementById("login-panel");
    const app = document.getElementById("music-app");
    const form = document.getElementById("login-form");
    const error = document.getElementById("login-error");
    const submit = form.querySelector("button");
    const defaultLabel = submit.firstChild;
    const usernameInput = form.elements.username;
    const passwordInput = form.elements.password;

    function openLibrary() {
        panel.hidden = true;
        app.hidden = false;
        document.dispatchEvent(new Event("library:open"));
    }

    async function sha256(bytes) {
        const hash = await crypto.subtle.digest("SHA-256", bytes);
        return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, "0")).join("");
    }

    if (mkPlayer.debug) {
        openLibrary();
        return;
    }

    const isDemo = location.origin === "https://exp-tools.github.io" &&
        /^\/github-pages-music-player(?:\/(?:index\.html)?)?$/.test(location.pathname);
    if (isDemo) {
        const hint = document.getElementById("demo-login-hint");
        usernameInput.value = "admin";
        passwordInput.value = "123456";
        hint.textContent = `演示账号 ${usernameInput.value} · 密码 ${passwordInput.value}`;
        hint.hidden = false;
    }

    panel.hidden = false;
    form.addEventListener("submit", async event => {
        event.preventDefault();
        if (submit.disabled) return;

        const username = usernameInput.value;
        const password = passwordInput.value;
        error.hidden = true;
        submit.disabled = true;
        defaultLabel.textContent = "正在验证… ";

        try {
            const response = await fetch("static/pwd", { cache: "no-store" });
            if (!response.ok) throw new Error("Credentials unavailable");

            // gen_login.py writes the credential file in ISO-8859-1.
            const bytes = new Uint8Array(await response.arrayBuffer());
            const text = Array.from(bytes, byte => String.fromCharCode(byte)).join("");
            const match = text.match(/^([^:]+):([\da-f]{64})\s*$/i);
            if (!match) throw new Error("Invalid credential file");

            const [, expectedUser, configuredHash] = match;
            const expectedHash = configuredHash.toLowerCase();
            const hash = await sha256(new TextEncoder().encode(password));
            const latin1Match = hash !== expectedHash && /[^\x00-\x7f]/.test(password) &&
                [...password].every(character => character.codePointAt(0) <= 255) &&
                await sha256(Uint8Array.from(password, character => character.charCodeAt(0))) === expectedHash;

            if (username !== expectedUser || (hash !== expectedHash && !latin1Match)) {
                error.textContent = "账号或密码有误。";
                passwordInput.select();
                passwordInput.focus();
            } else {
                form.reset();
                openLibrary();
                document.getElementById("hero-title").focus({ preventScroll: true });
                return;
            }
        } catch {
            error.textContent = "暂时无法验证登录，请稍后重试。";
        } finally {
            submit.disabled = false;
            defaultLabel.textContent = "进入电音放映室 ";
        }

        error.hidden = false;
    });
})();
