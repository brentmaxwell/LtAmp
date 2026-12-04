
const VENDOR_ID = 0x1ed8;
const PRODUCT_ID = 0x0037;
const REPORT_ID = 0;

let amplifier = null;
let receiveBuffer = [];
let pendingPreset = null;
let receiveTimeout = null;
let heartbeatTimer = null;
let exportInProgress = false;
let dspDefinitions = [];

const connectButton = document.getElementById("connect-button");
const disconnectButton = document.getElementById("disconnect-button");
const testButton = document.getElementById("test-button");
const exportButton = document.getElementById("export-button");

const connectionStatus = document.getElementById("connection-status");
const statusIndicator = document.getElementById("status-indicator");
const deviceInfo = document.getElementById("device-info");
const presetResult = document.getElementById("preset-result");
const logElement = document.getElementById("log");

const exportMode = document.getElementById("export-mode");
const singleFields = document.getElementById("single-fields");
const rangeFields = document.getElementById("range-fields");
const singlePreset = document.getElementById("single-preset");
const rangeStart = document.getElementById("range-start");
const rangeEnd = document.getElementById("range-end");
const progressArea = document.getElementById("progress-area");
const exportProgress = document.getElementById("export-progress");
const progressLabel = document.getElementById("progress-label");
const progressCount = document.getElementById("progress-count");
const exportStatus = document.getElementById("export-status");

const EMPTY_DSP_UNIT = "DUBS_Passthru";

// --------------------------------------------------
// Navigation tabs
// --------------------------------------------------

function showTab(tabName) {
    document.getElementById("export-tab").hidden = tabName !== "export";
    document.getElementById("debug-tab").hidden = tabName !== "debug";

    document.getElementById("export-tab-button").classList.toggle(
        "active",
        tabName === "export"
    );

    document.getElementById("debug-tab-button").classList.toggle(
        "active",
        tabName === "debug"
    );

    document.getElementById("export-tab-button").setAttribute(
        "aria-selected",
        String(tabName === "export")
    );

    document.getElementById("debug-tab-button").setAttribute(
        "aria-selected",
        String(tabName === "debug")
    );
}

document.querySelectorAll(".tab-button").forEach(button => {
    button.addEventListener("click", () => {
        showTab(button.dataset.tab);
    });
});

// --------------------------------------------------
// Export selection
// --------------------------------------------------

function updateExportSelection() {
    const mode = exportMode.value;

    singleFields.hidden = mode !== "single";
    rangeFields.hidden = mode !== "range";

    if (mode === "all") {
        exportButton.textContent = "Export all 60 presets";
    } else if (mode === "single") {
        exportButton.textContent = "Export selected preset";
    } else {
        exportButton.textContent = "Export preset range";
    }
}

function getSelectedSlots() {
    const mode = exportMode.value;

    if (mode === "all") {
        return Array.from({ length: 60 }, (_, index) => index + 1);
    }

    if (mode === "single") {
        const slot = Number(singlePreset.value);

        if (!Number.isInteger(slot) || slot < 1 || slot > 60) {
            throw new Error("Enter a preset number between 1 and 60.");
        }

        return [slot];
    }

    if (mode === "range") {
        const start = Number(rangeStart.value);
        const end = Number(rangeEnd.value);

        if (
            !Number.isInteger(start) ||
            !Number.isInteger(end) ||
            start < 1 ||
            end > 60
        ) {
            throw new Error("Enter valid preset numbers between 1 and 60.");
        }

        if (start > end) {
            throw new Error(
                "The first preset must be lower than or equal to the last preset."
            );
        }

        return Array.from(
            { length: end - start + 1 },
            (_, index) => start + index
        );
    }

    throw new Error("Unknown export selection.");
}

exportMode.addEventListener("change", updateExportSelection);
updateExportSelection();

// --------------------------------------------------
// Fender definitions
// --------------------------------------------------

async function loadDspDefinitions() {
    try {
        const response = await fetch("./dsp_units.json");

        if (!response.ok) {
            throw new Error(`HTTP ${response.status}`);
        }

        dspDefinitions = await response.json();

        log(`${dspDefinitions.length} Fender definitions loaded.`);
    } catch (error) {
        log(`Could not load Fender definitions: ${error.message}`);
        throw error;
    }
}

const taperCoefficients = {
    t10: 81,
    t15: 32.111,
    t20: 16,
    t25: 9,
    t30: 5.44445,
    t35: 3.44899,
    t40: 2.25,
    t45: 1.49383,

    t10r: 1013.99,
    t15r: 94.725,
    t20r: 26.61,
    t25r: 11.4445,
    t30r: 6.05615,
    t35r: 3.5918,
    t40r: 2.27541,
    t45r: 2.49585
};

function f32(value) {
    return Math.fround(value);
}

function forwardLogarithmicMap(value, coefficient) {
    const c = f32(coefficient);
    const logScale = f32(1 / Math.log(c));

    return f32(
        logScale *
        Math.log(value * (c - 1) + 1)
    );
}

function forwardExponentialMap(value, coefficient) {
    const c = f32(coefficient);
    const expScale = f32(1 / (c - 1));

    return f32(
        expScale * (Math.pow(c, value) - 1)
    );
}

function decodeTaper(name, value) {
    if (!name || name === "t50") {
        return value;
    }

    const match = name.match(/^(t\d+)(rsi|rs|ri|si|s|i|r)?$/);

    if (!match) {
        return null;
    }

    const family = match[1];
    const suffix = match[2] || "";

    const coefficient = taperCoefficients[
        family + (suffix.includes("r") ? "r" : "")
    ];

    if (coefficient === undefined) {
        return null;
    }

    const logarithmic =
        suffix === "i" ||
        suffix === "r" ||
        suffix === "si" ||
        suffix === "rs";

    const sTaper =
        suffix === "s" ||
        suffix === "si" ||
        suffix === "rs" ||
        suffix === "rsi";

    const baseDecode = input => logarithmic
        ? forwardExponentialMap(input, coefficient)
        : forwardLogarithmicMap(input, coefficient);

    if (!sTaper) {
        return baseDecode(value);
    }

    return value >= 0.5
        ? f32((baseDecode((value - 0.5) * 2) + 1) * 0.5)
        : f32((1 - baseDecode(1 - value * 2)) * 0.5);
}

function convertContinuousValue(definition, rawValue) {
    if (
        rawValue === null ||
        rawValue === undefined ||
        definition.min === undefined ||
        definition.max === undefined ||
        !definition.remap ||
        definition.remap.min === undefined ||
        definition.remap.max === undefined ||
        definition.min === definition.max
    ) {
        return null;
    }

    const value = Number(rawValue);

    if (!Number.isFinite(value)) {
        return null;
    }

    let normalized = f32(
        (f32(value) - f32(definition.min)) /
        (f32(definition.max) - f32(definition.min))
    );

    normalized = Math.max(0, Math.min(1, normalized));

    if (definition.taper) {
        normalized = decodeTaper(definition.taper, normalized);

        if (normalized === null) {
            return null;
        }
    }

    const displayValue = f32(
        f32(definition.remap.min) +
        f32(
            normalized *
            f32(definition.remap.max - definition.remap.min)
        )
    );

    return Number.isFinite(displayValue)
        ? displayValue.toFixed(1)
        : null;
}

function formatParameter(definition, rawValue) {
    if (rawValue === null || rawValue === undefined) {
        return null;
    }

    if (definition.controlType === "continuous") {
        return convertContinuousValue(definition, rawValue);
    }

    if (definition.controlType === "list") {
        const rawText = String(rawValue);

        const originalItems = definition.listItems;
        const displayItems =
            definition.remap?.listItems ?? definition.listItems;

        if (originalItems && displayItems) {
            const index = originalItems.findIndex(
                item => String(item).toLowerCase() === rawText.toLowerCase()
            );

            if (index >= 0 && index < displayItems.length) {
                return String(displayItems[index]).trim().toUpperCase();
            }
        }

        if (displayItems) {
            const numericIndex = Number.parseInt(rawText, 10);

            if (
                Number.isInteger(numericIndex) &&
                numericIndex >= 0 &&
                numericIndex < displayItems.length
            ) {
                return String(displayItems[numericIndex]).trim().toUpperCase();
            }
        }

        return rawText.trim().toUpperCase();
    }

    if (definition.controlType === "listBool") {
        if (typeof rawValue === "boolean") {
            return rawValue ? "On" : "Off";
        }

        return String(rawValue).trim().toUpperCase();
    }

    return String(rawValue).trim().toUpperCase();
}

// --------------------------------------------------
// Preset formatting
// --------------------------------------------------

function formatPreset(preset) {
    const output = [];

    const displayName = (
        preset.info?.displayName ||
        "Unnamed preset"
    ).trim();

    output.push(`Preset: ${displayName}`);
    output.push("");

    for (const node of preset.audioGraph?.nodes || []) {
        const definition = dspDefinitions.find(
            item => item.FenderId === node.FenderId
        );

        if (
            !definition ||
            !node.dspUnitParameters ||
            node.FenderId === EMPTY_DSP_UNIT
        ) {
            continue;
        }

        const effectName = (
            definition.info?.displayName || node.FenderId
        ).trim().toUpperCase();

        output.push(`${node.nodeId}: ${effectName}`);

        const uiParameters = definition.ui?.uiParameters;

        if (!uiParameters) {
            continue;
        }

        for (const [parameterName, rawValue] of Object.entries(
            node.dspUnitParameters
        )) {
            const ui = uiParameters.find(
                item => item.controlId === parameterName
            );

            if (!ui) {
                continue;
            }

            const displayValue = formatParameter(ui, rawValue);

            if (displayValue !== null) {
                const label = (
                    ui.displayName || ui.controlId
                ).trim().toUpperCase();

                output.push(`  ${label}: ${displayValue}`);
            }
        }

        output.push("");
    }

    return output.join("\n");
}

// --------------------------------------------------
// Interface helpers
// --------------------------------------------------

function log(message) {
    const entry = document.createElement("p");
    entry.textContent = `[${new Date().toLocaleTimeString()}] ${message}`;
    logElement.appendChild(entry);
    logElement.scrollTop = logElement.scrollHeight;
}

function setConnected(connected) {
    connectionStatus.textContent = connected ? "Connected" : "Not connected";
    statusIndicator.classList.toggle("connected", connected);

    connectButton.disabled = connected;
    disconnectButton.disabled = !connected;
    testButton.disabled = !connected || exportInProgress;
    exportButton.disabled = !connected || exportInProgress;

    exportMode.disabled = exportInProgress;
    singlePreset.disabled = exportInProgress;
    rangeStart.disabled = exportInProgress;
    rangeEnd.disabled = exportInProgress;
}

function toHex(bytes) {
    return Array.from(bytes)
        .map(byte => byte.toString(16).padStart(2, "0"))
        .join(" ");
}

function displayDeviceInfo(device) {
    deviceInfo.textContent =
        `Product: ${device.productName}\n` +
        `Vendor ID: 0x${device.vendorId.toString(16)}\n` +
        `Product ID: 0x${device.productId.toString(16)}\n` +
        `Opened: ${device.opened}`;
}

// --------------------------------------------------
// Protobuf encoder
// --------------------------------------------------

function encodeVarint(value) {
    const bytes = [];

    while (value > 127) {
        bytes.push((value & 0x7f) | 0x80);
        value >>>= 7;
    }

    bytes.push(value);
    return bytes;
}

function encodeMessage(fieldNumber, payload) {
    return [
        0x08, 0x00,
        ...encodeVarint((fieldNumber << 3) | 2),
        ...encodeVarint(payload.length),
        ...payload
    ];
}

function encodeModal(context) {
    return encodeMessage(113, [
        0x08, context,
        0x10, 0x00
    ]);
}

function encodeRequest(fieldNumber) {
    return encodeMessage(fieldNumber, [0x08, 0x01]);
}

function encodeRetrievePreset(slot) {
    return encodeMessage(105, [0x08, slot]);
}

// --------------------------------------------------
// USB communication
// --------------------------------------------------

async function sendProtobuf(bytes, showLog = true) {
    const payloadSize = 58;
    const chunks = [];

    for (let i = 0; i < bytes.length; i += payloadSize) {
        chunks.push(bytes.slice(i, i + payloadSize));
    }

    for (let i = 0; i < chunks.length; i++) {
        const chunk = chunks[i];
        const report = new Uint8Array(60);

        report[0] = i === chunks.length - 1
            ? 0x35
            : i === 0
                ? 0x33
                : 0x34;

        report[1] = chunk.length;
        report.set(chunk, 2);

        await amplifier.sendReport(REPORT_ID, report);

        if (showLog) {
            log(`PC → LT25: ${toHex(report.slice(0, chunk.length + 2))}`);
        }
    }
}

function readVarint(bytes, state) {
    let value = 0;
    let shift = 0;

    while (state.pos < bytes.length) {
        const b = bytes[state.pos++];
        value |= (b & 0x7f) << shift;

        if ((b & 0x80) === 0) {
            return value >>> 0;
        }

        shift += 7;

        if (shift > 35) {
            throw new Error("Invalid Protobuf varint");
        }
    }

    throw new Error("Incomplete Protobuf varint");
}

function decodePresetMessage(bytes) {
    const state = { pos: 0 };

    while (state.pos < bytes.length) {
        const key = readVarint(bytes, state);
        const field = key >>> 3;
        const wire = key & 7;

        if (wire === 0) {
            readVarint(bytes, state);
            continue;
        }

        if (wire !== 2) {
            throw new Error(`Unsupported wire type ${wire}`);
        }

        const length = readVarint(bytes, state);
        const end = state.pos + length;

        if (end > bytes.length) {
            throw new Error("Incomplete Protobuf field");
        }

        if (field === 31) {
            const nested = bytes.slice(state.pos, end);
            const nestedState = { pos: 0 };

            let json = null;
            let slot = null;

            while (nestedState.pos < nested.length) {
                const nestedKey = readVarint(nested, nestedState);
                const nestedField = nestedKey >>> 3;
                const nestedWire = nestedKey & 7;

                if (nestedWire === 2) {
                    const size = readVarint(nested, nestedState);
                    const value = nested.slice(
                        nestedState.pos,
                        nestedState.pos + size
                    );

                    nestedState.pos += size;

                    if (nestedField === 1) {
                        json = new TextDecoder().decode(value);
                    }
                } else if (nestedWire === 0) {
                    const value = readVarint(nested, nestedState);

                    if (nestedField === 2) {
                        slot = value;
                    }
                } else {
                    throw new Error("Unsupported nested Protobuf field");
                }
            }

            return { json, slot };
        }

        state.pos = end;
    }

    return null;
}

function handleInputReport(event) {
    const view = event.data;

    const bytes = new Uint8Array(
        view.buffer,
        view.byteOffset,
        view.byteLength
    );

    if (!exportInProgress) {
        log(`LT25 → PC: ${toHex(bytes)}`);
    }

    if (bytes.length < 3) return;

    const tag = bytes[1];
    const length = bytes[2];

    if (length > bytes.length - 3) {
        log("Invalid HID packet length.");
        return;
    }

    receiveBuffer.push(...bytes.slice(3, 3 + length));

    if (tag !== 0x35) return;

    const completeMessage = new Uint8Array(receiveBuffer);
    receiveBuffer = [];

    try {
        const result = decodePresetMessage(completeMessage);

        if (result?.json) {
            clearTimeout(receiveTimeout);

            if (!exportInProgress) {
                log(`Preset ${result.slot ?? "?"} received successfully.`);
            }

            if (pendingPreset) {
                pendingPreset.resolve(result);
                pendingPreset = null;
            }
        } else if (!exportInProgress) {
            log("Received a Protobuf message that is not a preset.");
        }
    } catch (error) {
        log(`Protobuf error: ${error.message}`);
    }
}

function waitForPreset(timeoutMs = 8000) {
    return new Promise((resolve, reject) => {
        if (pendingPreset) {
            reject(new Error("A preset request is already pending."));
            return;
        }

        pendingPreset = { resolve, reject };

        receiveTimeout = setTimeout(() => {
            pendingPreset = null;
            reject(new Error("No preset response received within 8 seconds."));
        }, timeoutMs);
    });
}

async function requestPreset(slot, showLog = true) {
    const responsePromise = waitForPreset();

    await sendProtobuf(encodeRetrievePreset(slot), showLog);

    if (showLog) {
        log(`Waiting for preset ${slot}...`);
    }

    return responsePromise;
}

async function initializeAmplifier() {
    log("Starting LT25 synchronization...");

    await sendProtobuf(encodeModal(0));
    await new Promise(resolve => setTimeout(resolve, 100));

    await sendProtobuf(encodeRequest(102));
    await new Promise(resolve => setTimeout(resolve, 100));

    await sendProtobuf(encodeRequest(101));
    await new Promise(resolve => setTimeout(resolve, 100));

    await sendProtobuf(encodeModal(1));

    log("Initialization messages sent.");
}

function startHeartbeat() {
    stopHeartbeat();

    heartbeatTimer = setInterval(async () => {
        if (!amplifier || !amplifier.opened) return;

        try {
            await sendProtobuf(encodeRequest(201), false);
        } catch (error) {
            log(`Heartbeat error: ${error.message}`);
        }
    }, 1000);

    log("Heartbeat started (1000 ms).");
}

function stopHeartbeat() {
    if (heartbeatTimer !== null) {
        clearInterval(heartbeatTimer);
        heartbeatTimer = null;
    }
}

function resetPendingRequest() {
    clearTimeout(receiveTimeout);
    receiveTimeout = null;

    if (pendingPreset) {
        pendingPreset.reject(new Error("Connection closed."));
        pendingPreset = null;
    }
}

// --------------------------------------------------
// File download
// --------------------------------------------------

function downloadTextFile(content, filename) {
    const blob = new Blob(
        [content],
        { type: "text/plain;charset=utf-8" }
    );

    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");

    link.href = url;
    link.download = filename;

    document.body.appendChild(link);
    link.click();
    link.remove();

    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function getExportFilename(slots) {
    if (slots.length === 60) {
        return "Mustang_LT25_All_Presets.txt";
    }

    if (slots.length === 1) {
        return `Mustang_LT25_Preset_${slots[0]}.txt`;
    }

    return `Mustang_LT25_Presets_${slots[0]}-${slots[slots.length - 1]}.txt`;
}

// --------------------------------------------------
// Export selected presets
// --------------------------------------------------

async function exportSelectedPresets() {
    if (!amplifier || !amplifier.opened || exportInProgress) {
        return;
    }

    let slots;

    try {
        slots = getSelectedSlots();
    } catch (error) {
        progressArea.hidden = false;
        progressLabel.textContent = "Invalid selection";
        progressCount.textContent = "";
        exportStatus.textContent = error.message;
        return;
    }

    exportInProgress = true;
    setConnected(true);

    const exportedPresets = [];

    progressArea.hidden = false;
    exportProgress.max = slots.length;
    exportProgress.value = 0;
    progressLabel.textContent = "Exporting presets...";
    progressCount.textContent = `0/${slots.length}`;
    exportStatus.textContent = "Connecting to amplifier...";

    try {
        if (dspDefinitions.length === 0) {
            await loadDspDefinitions();
        }

        log(`Starting export: ${slots.length} preset(s).`);
        exportStatus.textContent = "Reading presets from your amplifier...";

        for (let index = 0; index < slots.length; index++) {
            const slot = slots[index];

            if (!amplifier || !amplifier.opened) {
                throw new Error("Amplifier disconnected during export.");
            }

            const result = await requestPreset(slot, false);

            if (!result.json) {
                throw new Error(`Preset ${slot} returned no data.`);
            }

            const preset = JSON.parse(result.json);
            exportedPresets.push(formatPreset(preset));

            const completed = index + 1;

            exportProgress.value = completed;
            progressCount.textContent = `${completed}/${slots.length}`;
            progressLabel.textContent = "Exporting presets...";
            exportStatus.textContent = `Preset ${slot} exported successfully.`;

            log(`Export progress: ${completed}/${slots.length} (preset ${slot}).`);
        }

        const content = exportedPresets.join("\n\n");
        const filename = getExportFilename(slots);

        downloadTextFile(content, filename);

        progressLabel.textContent = "Export complete";
        exportStatus.textContent =
            `${slots.length} preset(s) successfully exported. Your file has been downloaded.`;

        log(`Export completed successfully: ${slots.length} preset(s).`);
    } catch (error) {
        progressLabel.textContent = "Export failed";
        exportStatus.textContent = error.message;
        log(`Export failed: ${error.message}`);
    } finally {
        exportInProgress = false;

        if (amplifier && amplifier.opened) {
            setConnected(true);
        } else {
            setConnected(false);
        }
    }
}

// --------------------------------------------------
// Event handlers
// --------------------------------------------------

connectButton.addEventListener("click", async () => {
    try {
        if (!navigator.hid) {
            throw new Error("WebHID is unavailable. Use Brave or Chrome.");
        }

        if (dspDefinitions.length === 0) {
            await loadDspDefinitions();
        }

        const devices = await navigator.hid.requestDevice({
            filters: [{
                vendorId: VENDOR_ID,
                productId: PRODUCT_ID
            }]
        });

        if (!devices.length) return;

        amplifier = devices[0];

        await amplifier.open();

        amplifier.addEventListener("inputreport", handleInputReport);

        amplifier.addEventListener("disconnect", () => {
            stopHeartbeat();
            resetPendingRequest();

            amplifier = null;
            setConnected(false);

            log("Amplifier disconnected.");
        });

        receiveBuffer = [];

        setConnected(true);
        displayDeviceInfo(amplifier);

        log("Mustang LT25 connected.");

        await initializeAmplifier();
        startHeartbeat();

    } catch (error) {
        log(`Connection error: ${error.message}`);
    }
});

disconnectButton.addEventListener("click", async () => {
    stopHeartbeat();
    resetPendingRequest();

    if (amplifier) {
        await amplifier.close();
    }

    amplifier = null;

    setConnected(false);
    deviceInfo.textContent = "No device connected.";

    log("Disconnected.");
});

testButton.addEventListener("click", async () => {
    testButton.disabled = true;

    try {
        if (dspDefinitions.length === 0) {
            await loadDspDefinitions();
        }

        const result = await requestPreset(1);

        if (!result.json) {
            throw new Error("Empty preset response.");
        }

        const preset = JSON.parse(result.json);
        presetResult.textContent = formatPreset(preset);

        log(`Preset 1 formatted successfully. Slot: ${result.slot}`);
    } catch (error) {
        log(`Preset request failed: ${error.message}`);
    } finally {
        testButton.disabled = !amplifier || !amplifier.opened || exportInProgress;
    }
});

exportButton.addEventListener("click", exportSelectedPresets);

exportButton.disabled = true;

if (!window.isSecureContext) {
    log("WebHID requires localhost or HTTPS.");
}
