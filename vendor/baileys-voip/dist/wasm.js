/** Sends the engine's Rust log records to `logger` at its level, tagged `module: baileys-voip`. */
export function forwardEngineLogs(wasm, logger) {
    if (!logger)
        return wasm.setVoipLogger(undefined, 'silent');
    const target = logger.child?.({ module: 'baileys-voip' }) ?? logger;
    wasm.setVoipLogger((level, origin, message) => {
        target[level]?.({ target: origin }, message);
    }, logger.level ?? 'info');
}
let ready;
/**
 * Loads the calling engine once. Node reads the file; browsers and bundlers fetch it. The glue is
 * imported here rather than at module load, so code that injects a fake engine (the tests) never
 * needs the generated `pkg/`. A failed load is forgotten, so the next call retries it.
 */
export function loadEngine() {
    if (ready)
        return ready;
    const loading = (async () => {
        const wasm = await import('../pkg/baileys_voip.js');
        const url = new URL('../pkg/baileys_voip_bg.wasm', import.meta.url);
        if (url.protocol === 'file:') {
            const { readFile } = await import('node:fs/promises');
            let bytes;
            try {
                bytes = await readFile(url);
            }
            catch {
                // wolfcall adaptation: git clones carry the engine as base64 text
                // (binary cannot be pushed via the GitHub app API); npm installs
                // ship the real .wasm and never reach this branch.
                const { wasmBase64 } = await import('../pkg/baileys_voip_bg.wasm.b64.js');
                bytes = Buffer.from(wasmBase64, 'base64');
            }
            wasm.initSync({ module: bytes });
        }
        else {
            await wasm.default({ module_or_path: url });
        }
        return wasm;
    })();
    ready = loading;
    loading.catch(() => {
        if (ready === loading)
            ready = undefined;
    });
    return loading;
}
