/*
    VideoRec v1.4.2 by AAD
    ----------------------
    https://github.com/AmateurAudioDude/FM-DX-Webserver-Plugin-Video-Recorder

    Original concept taken from the Audio Recorder plugin by mrwish7: https://github.com/mrwish7/webserver-audio-recorder
    Metrics Monitor design from the Metrics Monitor plugin by Highpoint2000: https://github.com/Highpoint2000/MetricsMonitor

    Records the server's MP3 audio stream together with the live signal, RDS and TX data, then saves both as an
    MP4 video of the data panel. Everything happens in the browser.
*/

(() => {
    'use strict';

    // Longest recording in seconds, the whole recording stays in memory until it has been made into a video.
    const MAX_RECORDING_SECONDS = 600;
    // Pre-roll: the audio stays connected, so a recording starts up to PRE_ROLL_SECONDS before the button was pressed.
    const PRE_ROLL_ENABLED = true;
    const PRE_ROLL_SECONDS = 15;
    // true for tuners using MPX mode
    const FORCED_MONO_IS_MPX = false;
    // "Metrics Monitor Style" meters, copy these from the server's metricsmonitor.json. stereoBoost is only used
    // when MetricsMonitor isn't on the page, otherwise its own value is read.
    const METRICSMONITOR = {
        stereoBoost: 2,
        multipathMode: 0,
        colorSafe: 'rgb(0, 255, 0)',
        colorWarning: 'rgb(255, 255, 0)',
        colorDanger: 'rgb(255, 0, 0)',
        peakMode: 'dynamic',
        peakColorFixed: 'rgb(251, 174, 38)'
    };
    // Per quality (right-click menu): video size, its size with "16:9 Aspect Ratio" and "9:16", H.264 quantizer qp (0-51, lower = better
    // quality, each +6 roughly halves the video part of the file) and full picture interval in ms. Used by both the browser's
    // encoder and VideoRec's.
    const QUALITY_SETTINGS = {
        high: { width: 1344, height: 576, aspect169: { width: 1280, height: 720 }, aspect916: { width: 720, height: 1280 }, qp: 18, keyframeIntervalMs: 4000 },
        low: { width: 952, height: 408, aspect169: { width: 854, height: 480 }, aspect916: { width: 480, height: 854 }, qp: 24, keyframeIntervalMs: 8000 }
    };
    // The panel's text only fits this wide for its height. A taller video keeps that width and gets taller rows instead.
    const LAYOUT_MIN_ASPECT = 1344 / 576;
    // Portrait videos use a two-column layout this wide (px), enough for RadioText's 64 characters.
    const PORTRAIT_WIDTH = 460;
    // Share of a portrait video's height kept for the "Station Logo" panel.
    const PORTRAIT_LOGO_SHARE = 0.25;

    // const plugin update checker variables
    const pluginVersion = '1.4.2';
    const pluginName = "VideoRec";
    const pluginHomepageUrl = "https://github.com/AmateurAudioDude/FM-DX-Webserver-Plugin-Video-Recorder";
    const pluginUpdateUrl = "https://raw.githubusercontent.com/AmateurAudioDude/FM-DX-Webserver-Plugin-Video-Recorder/refs/heads/main/VideoRec/pluginVideoRec.js";
    const pluginSetupOnlyNotify = true;
    const CHECK_FOR_UPDATES = true;

    const QUALITY_KEY = 'videorec-quality';
    const TIMESTAMP_KEY = 'videorec-timestamp';
    const THEME_KEY = 'videorec-theme';
    const SERVER_NAME_KEY = 'videorec-server-name';
    const AVERAGE_SIGNAL_KEY = 'videorec-average-signal';
    const METRICS_STYLE_KEY = 'videorec-metrics-style';
    const STATION_LOGO_KEY = 'videorec-station-logo';
    const ASPECT_169_KEY = 'videorec-aspect-16-9';
    const ASPECT_916_KEY = 'videorec-aspect-9-16';
    const QUICKTIME_COPY_KEY = 'videorec-quicktime-copy';
    // Started together, Safari keeps only the last download and Firefox reverses them.
    const QUICKTIME_COPY_DELAY_MS = 1000;
    const PRE_ROLL_KEY = 'videorec-preroll';
    const PRE_ROLL_RETRY_MS = 5000;
    const SIGNAL_KEEPALIVE_MS = 1000;
    // "Average Signal": the webserver shows the mean of its last 8 readings, sent at most every 75 ms.
    const SIGNAL_AVERAGE_READINGS = 8;
    const SIGNAL_READING_MS = 75;
    // MetricsMonitor redraws its meters every animation frame, reads ACI/CCI at most every 250 ms and measures
    // LEFT/RIGHT over the last 4096 audio samples. The video shows the moving meters at 25 frames a second.
    const METRICS_STEP_MS = 1000 / 60;
    const METRICS_UPDATE_MS = 250;
    const METRICS_WINDOW_SAMPLES = 4096;
    const METRICS_FRAME_MS = 40;
    const METRICS_SEGMENTS = 30;
    const METRICS_BLOCK_SAMPLES = 128;
    const METRICS_DECODE_FRAMES = 400;
    const METRICS_ON = 'rgba(255, 255, 255, 0.9)';
    const METRICS_OFF = '#696969';
    // The logo plugins keep the logo within about 70% of their panel's width.
    const LOGO_WIDTH = 0.7;
    const LOGO_TIMEOUT_MS = 8000;
    const BUTTON_ID = 'social-record-btn';
    const SCRIPT_BASE = new URL('videorec/', window.location.href).href;
    const AUDIO_URL = `${window.location.protocol === 'https:' ? 'wss://' : 'ws://'}${window.location.host}${window.location.pathname}audio`;
    const ROBOTO_MONO_URL = 'https://fonts.googleapis.com/css2?family=Roboto+Mono:wght@400;500&display=swap';

    // Same offsets as the webserver: dBuV = dBf - 11.25, dBuV = dBm + 108.75.
    const DBF_TO_DBUV = 11.25;
    const MICRO_SIGN = String.fromCharCode(181);
    // S-meter reference for VHF/FM: S9 = -93 dBm, 6 dB per S-unit below it.
    const S9_DBM = -93;

    const PTY_NAMES_RDS = [
        'No PTY', 'News', 'Current Affairs', 'Info',
        'Sport', 'Education', 'Drama', 'Culture', 'Science', 'Varied',
        'Pop Music', 'Rock Music', 'Easy Listening', 'Light Classical',
        'Serious Classical', 'Other Music', 'Weather', 'Finance',
        'Children\'s Programmes', 'Social Affairs', 'Religion', 'Phone-in',
        'Travel', 'Leisure', 'Jazz Music', 'Country Music', 'National Music',
        'Oldies Music', 'Folk Music', 'Documentary', 'Alarm Test', 'Alarm'
    ];
    const PTY_NAMES_RBDS = [
        'No PTY', 'News', 'Information', 'Sports', 'Talk', 'Rock', 'Classic Rock',
        'Adults Hits', 'Soft Rock', 'Top 40', 'Country', 'Oldies', 'Soft Music',
        'Nostalgia', 'Jazz', 'Classical', 'Rhythm and Blues', 'Soft Rhythm and Blues',
        'Language', 'Religious Music', 'Religious Talk', 'Personality', 'Public', 'College',
        'Spanish Talk', 'Spanish Music', 'Hip Hop', '', '', 'Weather', 'Emergency Test', 'Emergency'
    ];

    const BUTTON_CSS = `
@keyframes vr-blink { 50% { opacity: 0; } }
#${BUTTON_ID}:hover i, #${BUTTON_ID}.vr-active i { color: rgba(255, 0, 0, 0.75); }
#${BUTTON_ID}.vr-active i { animation: vr-blink 2s step-start 0s infinite; }
#${BUTTON_ID}.vr-active:hover i { color: var(--color-4); }`;

    // The video is measured from this CSS.
    const PANEL_CSS = `
:host { all: initial; }
[hidden] { display: none !important; }
.vr-stage { display: flex; flex-direction: column; font-family: "SF Pro Text", Arial, Helvetica, sans-serif; font-size: 16px; line-height: normal; color: #e5e7eb; }
.vr-stage * { box-sizing: border-box; }
.vr-header { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 10px 14px; background: #0b1220; border-bottom: 1px solid rgba(148, 163, 184, 0.2); font-size: 14px; }
.vr-title { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.vr-time { flex: 0 0 auto; white-space: nowrap; font-variant-numeric: tabular-nums; }
.vr-users { flex: 0 0 auto; white-space: nowrap; font-variant-numeric: tabular-nums; }
.vr-users-icon { font-family: "Font Awesome 6 Free"; font-weight: 900; font-style: normal; }
.vr-body { display: flex; flex: 1 1 auto; flex-direction: column; background: #000; }
.vr-data { flex: 1 1 auto; display: grid; gap: 8px; padding: 12px; color: #e5e7eb; }
.vr-row { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: 8px; }
.vr-span-2 { grid-column: span 2; }
.vr-span-4 { grid-column: span 4; }
.vr-cell {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 2px;
    min-width: 0;
    padding: 8px 10px;
    border: 1px solid rgba(148, 163, 184, 0.2);
    border-radius: 8px;
    background: rgba(15, 23, 42, 0.85);
    text-align: center;
}
.vr-value.vr-rt { align-self: flex-start; text-align: left; width: 100%; }
/* --vr-grow: "16:9 Aspect Ratio" text growth, RadioText and TX (vr-keep) can't grow */
.vr-keep { --vr-grow: 1; }
.vr-label { font-size: calc(11px * var(--vr-grow, 1)); color: #38bdf8; text-transform: uppercase; letter-spacing: 0.04em; }
.vr-value {
    max-width: 100%;
    font-size: calc(22px * var(--vr-grow, 1));
    line-height: 1.2;
    font-variant-numeric: tabular-nums;
    white-space: pre;
    overflow: hidden;
    text-overflow: ellipsis;
}
.vr-ps {
    font-family: "Roboto Mono", monospace;
    font-size: calc(26px * var(--vr-grow, 1));
    font-weight: 500;
}
.vr-rt { font-family: "Roboto Mono", monospace; font-size: 10px; line-height: 1.4; white-space: pre; min-height: 3.4em; }
.vr-faint, .vr-unit { font-size: calc(18px * var(--vr-grow, 1)); opacity: 0.55; }
.vr-unit { font-size: calc(13px * var(--vr-grow, 1)); }
.vr-peak, .vr-sub { min-height: 1.2em; font-size: calc(10px * var(--vr-grow, 1)); opacity: 0.7; font-variant-numeric: tabular-nums; }
.vr-sub { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.vr-lps { font-family: "Roboto Mono", monospace; font-size: 9px; }
.vr-status { gap: 6px; }
.vr-pty {
    max-width: 100%;
    min-height: 1.3em;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: calc(14px * var(--vr-grow, 1));
    color: #38bdf8;
}
.vr-flags { display: flex; align-items: center; gap: calc(12px * var(--vr-grow, 1)); font-size: calc(14px * var(--vr-grow, 1)); font-weight: 700; }
.vr-dim { opacity: 0.2; }
.vr-flag-slot { display: inline-flex; justify-content: center; width: calc(20px * var(--vr-grow, 1)); }
.vr-flag { display: block; width: calc(20px * var(--vr-grow, 1)); height: auto; }
.vr-stereo { position: relative; display: inline-block; width: calc(18px * var(--vr-grow, 1)); height: calc(12px * var(--vr-grow, 1)); }
.vr-circle { --vr-circle-line: 1.5px; position: absolute; top: 0; width: calc(12px * var(--vr-grow, 1)); height: calc(12px * var(--vr-grow, 1)); border: var(--vr-circle-line) solid currentColor; border-radius: 50%; }
.vr-circle1 { left: 0; }
.vr-circle2 { left: calc(6px * var(--vr-grow, 1)); }
.vr-stereo-forced .vr-circle1 { left: calc(3px * var(--vr-grow, 1)); }
.vr-stereo-forced .vr-circle2 { display: none; }
.vr-tx-body { max-width: 100%; }
.vr-tx-body > span { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.vr-tx-name { font-size: 14px; color: #38bdf8; }
.vr-tx-city { margin-top: 2px; font-size: 12px; }
.vr-tx-small { margin-top: 2px; font-size: 11px; }
.vr-tx-sep { opacity: 0.55; }
.vr-data.vr-mm { grid-template-columns: repeat(6, minmax(0, 1fr)); }
.vr-logo { flex: 1 1 auto; align-self: stretch; }
.vr-mm-cell { position: relative; grid-column: 5 / span 2; grid-row: 1 / span 2; padding: 0; }
.vr-mm-cell.vr-mm-rds-on { background: rgba(30, 41, 59, 0.85); }
.vr-mm-inner { position: absolute; inset: 0; display: grid; grid-template-columns: auto minmax(0, 1fr); grid-template-rows: auto minmax(0, 1fr); gap: 5px 7px; padding: 7px 9px; }
.vr-mm-left, .vr-mm-right { display: flex; min-width: 0; align-items: center; font-family: Arial, Helvetica, sans-serif; font-weight: 700; }
.vr-mm-left { gap: 5.5px; }
/* TP, TA and RDS span about the SIGNAL box, as in MetricsMonitor */
.vr-mm-right { justify-content: space-between; padding: 0 5.5% 0 1.5%; }
.vr-mm-badge { display: inline-block; flex: 0 0 auto; height: 9px; padding: 0 1.5px; border: 1px solid; border-radius: 2px; font-size: 6.5px; line-height: 7px; text-align: center; white-space: nowrap; }
.vr-mm-text { height: 10px; font-family: "Titillium Web", Arial, Helvetica, sans-serif; font-size: 7.5px; line-height: 8px; }
.vr-mm-right .vr-mm-badge { padding: 0 2.5px; }
.vr-mm-pty { flex: 0 1 57px; min-width: 0; padding: 0 2px; overflow: hidden; }
.vr-mm-pty.vr-mm-on { font-weight: 400; }
.vr-mm-stereo { flex: 0 0 auto; width: 14px; height: 9px; }
.vr-mm-rds { flex: 0 0 auto; font-size: 11.5px; font-style: italic; font-weight: 900; letter-spacing: -0.03em; white-space: nowrap; }
.vr-mm-meters { display: flex; min-height: 0; gap: 7px; }
.vr-mm-group { display: flex; gap: 12px; }
.vr-mm-meter { display: flex; gap: 2px; }
.vr-mm-scale { display: flex; flex-direction: column; justify-content: space-between; padding: 9px 0; font-size: 6px; line-height: 1; color: #aaa; text-align: right; }
.vr-mm-col { display: flex; flex-direction: column; align-items: center; width: 9px; }
.vr-mm-unit, .vr-mm-label { height: 9px; font-size: 6.5px; line-height: 9px; color: #aaa; white-space: nowrap; }
.vr-mm-label { color: #fff; }
.vr-mm-bar { flex: 1 1 auto; align-self: stretch; padding: 1px; }
.vr-mm-signal { min-width: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 1px; white-space: nowrap; font-family: "Titillium Web", "SF Pro Text", Arial, Helvetica, sans-serif; border-radius: 8px; background: rgba(148, 163, 184, 0.08); }
.vr-mm-heading { font-size: 12px; color: #38bdf8; text-transform: uppercase; letter-spacing: 0.04em; }
.vr-mm-bw { font-size: 7.5px; font-weight: 500; color: #aaa; }
.vr-mm-peak { font-size: 8px; opacity: 0.7; }
.vr-mm-value { font-size: 18px; font-weight: 300; line-height: 1.05; font-variant-numeric: tabular-nums; }
.vr-mm-dec { font-size: 70%; opacity: 0.7; }
.vr-mm-sig-unit { font-size: 40%; color: #888; }
.vr-mm-mp { font-size: 8px; }
.vr-mm-mp-label { color: #38bdf8; }
.vr-mm-icon { font-family: "Font Awesome 6 Free"; font-weight: 900; font-style: normal; }
/* Portrait ("9:16 Aspect Ratio"): two columns, the wide items on rows of their own */
.vr-portrait .vr-row { display: contents; }
.vr-portrait .vr-data { grid-template-columns: repeat(2, minmax(0, 1fr)); grid-template-areas: "ps ps" "freq freq" "pi signal" "aci cci" "status status" "rt rt" "tx tx"; }
.vr-portrait .vr-data.vr-mm { grid-template-columns: repeat(2, minmax(0, 1fr)); grid-template-areas: "ps ps" "freq freq" "pi pi" "aci cci" "mm mm" "rt rt" "tx tx"; }
.vr-portrait .vr-cell-ps { grid-area: ps; }
.vr-portrait .vr-cell-freq { grid-area: freq; }
.vr-portrait .vr-cell-pi { grid-area: pi; }
.vr-portrait .vr-cell-signal { grid-area: signal; }
.vr-portrait .vr-cell-aci { grid-area: aci; }
.vr-portrait .vr-cell-cci { grid-area: cci; }
.vr-portrait .vr-cell-logo { grid-row: aci; grid-column: 1 / -1; }
.vr-portrait .vr-status { grid-area: status; }
/* Its content is positioned inside, so the row needs a height of its own */
.vr-portrait .vr-mm-cell { grid-area: mm; min-height: 150px; }
.vr-portrait .vr-cell-rt { grid-area: rt; }
.vr-portrait .vr-cell-tx { grid-area: tx; }`;

    // "Webserver Theme" colours.
    const THEME_CSS = `
.vr-stage, .vr-data { color: var(--color-text, #e5e7eb); }
.vr-header { background: var(--color-1, #0b1220); border-bottom-color: var(--color-2, rgba(148, 163, 184, 0.2)); }
.vr-body { background: var(--color-main, #000); }
.vr-cell { background: var(--color-1-transparent, rgba(15, 23, 42, 0.85)); border-color: var(--color-2-transparent, rgba(148, 163, 184, 0.2)); }
.vr-label { color: var(--color-4, #38bdf8); }
.vr-pty, .vr-tx-name { color: var(--color-main-bright, #38bdf8); }
.vr-mm-cell.vr-mm-rds-on { background: var(--color-2-transparent, rgba(30, 41, 59, 0.85)); }
.vr-mm-signal { background: var(--color-1-transparent, rgba(148, 163, 184, 0.08)); }
.vr-mm-heading, .vr-mm-mp-label { color: var(--color-4, #38bdf8); }`;

    const PS_HTML = '<span class="vr-label">PS</span><span class="vr-value vr-ps" data-vr="ps"></span>';
    // Long PS under PS, only when the recording has it. Monospace at 9px fits its 32 characters, the ellipsis is a fallback.
    const LPS_HTML = '<span class="vr-sub vr-lps" data-vr="lps"></span>';
    const PI_FREQ_HTML = `
        <div class="vr-cell vr-span-2 vr-cell-pi"><span class="vr-label">PI code</span><span class="vr-sub" data-vr="regularPi"></span><span class="vr-value" data-vr="pi"></span></div>
        <div class="vr-cell vr-span-2 vr-cell-freq"><span class="vr-label">Frequency</span><span class="vr-sub" data-vr="tuner"></span><span class="vr-value" data-vr="freq"></span></div>`;
    const RT_TX_HTML = `
        <div class="vr-cell vr-span-4 vr-keep vr-cell-rt"><span class="vr-label">RadioText</span><span class="vr-value vr-rt" data-vr="rt"></span></div>
        <div class="vr-cell vr-span-2 vr-keep vr-cell-tx">
            <div class="vr-tx-body" data-vr="txBody" hidden>
                <span class="vr-tx-name" data-vr="txName"></span>
                <span class="vr-tx-city"><span data-vr="txCity"></span> <span class="vr-tx-small">[<span data-vr="txItu"></span>]</span></span>
                <span class="vr-tx-small"><span data-vr="txPower"></span> <span class="vr-tx-sep">\u{2022}</span> <span data-vr="txDist"></span> <span class="vr-tx-sep">\u{2022}</span> <span data-vr="txAzi"></span></span>
            </div>
        </div>`;

    const ACI_CCI_HTML = `
        <div class="vr-cell vr-cell-aci"><span class="vr-label">ACI</span><span class="vr-value" data-vr="aci"></span></div>
        <div class="vr-cell vr-cell-cci"><span class="vr-label">CCI</span><span class="vr-value" data-vr="cci"></span></div>`;
    // "Station Logo": the logo panel takes the ACI and CCI cells' place.
    const LOGO_HTML = `
        <div class="vr-cell vr-span-2 vr-cell-logo"><span class="vr-logo"></span></div>`;

    // parts: { logo, lps } for the optional parts.
    function panelHtml(parts) {
        return `
<div class="vr-data">
    <div class="vr-row">
        <div class="vr-cell vr-span-2 vr-cell-ps">${PS_HTML}${parts.lps ? LPS_HTML : ''}</div>${parts.logo ? LOGO_HTML : ACI_CCI_HTML}
        <div class="vr-cell vr-span-2 vr-status">
            <span class="vr-pty" data-vr="pty"></span>
            <span class="vr-flags">
                <span data-vr="tp">TP</span>
                <span data-vr="ta">TA</span>
                <span class="vr-flag-slot"><img class="vr-flag" data-vr="flag" alt="" hidden></span>
                <span class="vr-stereo" data-vr="stereo"><span class="vr-circle vr-circle1"></span><span class="vr-circle vr-circle2"></span></span>
                <span data-vr="ms"><span data-vr="music">M</span><span data-vr="speech">S</span></span>
            </span>
        </div>
    </div>
    <div class="vr-row">${PI_FREQ_HTML}
        <div class="vr-cell vr-span-2 vr-cell-signal">
            <span class="vr-label">Signal</span>
            <span class="vr-peak" data-vr="peak"></span>
            <span class="vr-value"><span data-vr="sigInt"></span><span class="vr-faint" data-vr="sigDec"></span> <span class="vr-unit" data-vr="sigUnit"></span></span>
        </div>
    </div>
    <div class="vr-row">${RT_TX_HTML}
    </div>
</div>`;
    }

    const METRICS_PERCENT_SCALE = ['100', '90', '80', '70', '60', '50', '40', '30', '20', '10', '0'];

    // "Metrics Monitor Style": one MetricsMonitor panel replaces the PTY and Signal cells.
    function metricsPanelHtml(parts) {
        return `
<div class="vr-data vr-mm">
    <div class="vr-cell vr-span-2 vr-cell-ps">${PS_HTML}${parts.lps ? LPS_HTML : ''}</div>${parts.logo ? LOGO_HTML : ACI_CCI_HTML}
    <div class="vr-cell vr-mm-cell">
        <div class="vr-mm-inner">
            <span class="vr-mm-left">
                <span class="vr-mm-badge vr-mm-text" data-mm="ecc">ECC</span>
                <span class="vr-mm-stereo" data-mm="stereo"></span>
                <span class="vr-mm-badge vr-mm-text vr-mm-pty" data-mm="pty">PTY</span>
            </span>
            <span class="vr-mm-right">
                <span class="vr-mm-badge" data-mm="tp">TP</span>
                <span class="vr-mm-badge" data-mm="ta">TA</span>
                <span class="vr-mm-rds" data-mm="rds">R\u{00B7}D\u{00B7}S</span>
            </span>
            <div class="vr-mm-meters">
                <div class="vr-mm-group">
                    ${metricsMeterHtml('left', 'LEFT', 'dB', ['+5', '0', '-5', '-10', '-15', '-20', '-26'])}
                    ${metricsMeterHtml('right', 'RIGHT', 'dB', null)}
                </div>
                ${metricsMeterHtml('aci', 'ACI', '%', METRICS_PERCENT_SCALE)}
                ${metricsMeterHtml('cci', 'CCI', '%', METRICS_PERCENT_SCALE)}
            </div>
            <div class="vr-mm-signal" data-mm="signal">
                <span class="vr-mm-heading" data-mm="heading">Signal</span>
                <span class="vr-mm-bw" data-mm="bw"><i class="vr-mm-icon" data-mm="bwIcon">\u{f07e}</i> <span data-mm="bwText">000 kHz</span></span>
                <span class="vr-mm-peak" data-mm="peak"><i class="vr-mm-icon" data-mm="peakIcon">\u{f062}</i> <span data-mm="peakText">00.0 dBf</span></span>
                <span class="vr-mm-value" data-mm="value"><span data-mm="int">00</span><span class="vr-mm-dec" data-mm="dec">.0</span> <span class="vr-mm-sig-unit" data-mm="unit">dBf</span></span>
                <span class="vr-mm-mp" data-mm="mp"><span class="vr-mm-mp-label" data-mm="mpLabel">Multipath:</span> <span data-mm="mpValue">00%</span></span>
            </div>
        </div>
    </div>${PI_FREQ_HTML}${RT_TX_HTML}
</div>`;
    }

    const HEADER_HTML = `<div class="vr-header"><span class="vr-title">VideoRec</span><span class="vr-time">0</span><span class="vr-users"><i class="vr-users-icon">\u{f007}</i> <span class="vr-users-count">0</span></span></div>`;

    let recording = null;
    let encoding = null;
    let robotoMono = null;
    let tunerName = null;
    let quality = loadQuality();
    let includeTimestamp = loadTimestamp();
    let useTheme = loadTheme();
    let showServerName = loadServerName();
    let averageSignal = loadAverageSignal();
    let metricsStyle = loadMetricsStyle();
    let stationLogo = loadStationLogo();
    let aspect169 = loadAspect169();
    let aspect916 = loadAspect916() && !aspect169;
    let quickTimeCopy = loadQuickTimeCopy();
    let preRollOn = loadPreRoll();
    let preRoll = null;
    let preRollRetry = 0;
    let tooltip = null;
    let tooltipTimer = null;
    let menu = null;

    // ---- Button ----

    function setButton(state, label) {
        const button = document.getElementById(BUTTON_ID);
        if (!button) return;
        button.classList.toggle('vr-active', state === 'active');
        const text = button.querySelector('span');
        if (text) text.textContent = label || 'Video';
    }

    function formatElapsed(ms) {
        const seconds = Math.floor(ms / 1000);
        return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
    }

    function notify(type, title, message) {
        if (typeof sendToast === 'function') {
            sendToast(type, title, message, false, false);
        } else {
            console.log(`[${pluginName}] ${title}: ${message}`);
        }
    }

    function loadQuality() {
        try {
            return window.localStorage.getItem(QUALITY_KEY) === 'low' ? 'low' : 'high';
        } catch (_error) {
            return 'high';
        }
    }

    function saveQuality(value) {
        quality = value;
        try {
            window.localStorage.setItem(QUALITY_KEY, value);
        } catch (_error) {}
    }

    function loadTimestamp() {
        try {
            return window.localStorage.getItem(TIMESTAMP_KEY) !== '0';
        } catch (_error) {
            return true;
        }
    }

    function saveTimestamp(value) {
        includeTimestamp = value;
        try {
            window.localStorage.setItem(TIMESTAMP_KEY, value ? '1' : '0');
        } catch (_error) {}
    }

    function loadTheme() {
        try {
            return window.localStorage.getItem(THEME_KEY) === '1';
        } catch (_error) {
            return false;
        }
    }

    function saveTheme(value) {
        useTheme = value;
        try {
            window.localStorage.setItem(THEME_KEY, value ? '1' : '0');
        } catch (_error) {}
    }

    function loadServerName() {
        try {
            return window.localStorage.getItem(SERVER_NAME_KEY) !== '0';
        } catch (_error) {
            return true;
        }
    }

    function saveServerName(value) {
        showServerName = value;
        try {
            window.localStorage.setItem(SERVER_NAME_KEY, value ? '1' : '0');
        } catch (_error) {}
    }

    function loadAverageSignal() {
        try {
            return window.localStorage.getItem(AVERAGE_SIGNAL_KEY) === '1';
        } catch (_error) {
            return false;
        }
    }

    function saveAverageSignal(value) {
        averageSignal = value;
        try {
            window.localStorage.setItem(AVERAGE_SIGNAL_KEY, value ? '1' : '0');
        } catch (_error) {}
    }

    function loadMetricsStyle() {
        try {
            return window.localStorage.getItem(METRICS_STYLE_KEY) === '1';
        } catch (_error) {
            return false;
        }
    }

    function saveMetricsStyle(value) {
        metricsStyle = value;
        try {
            window.localStorage.setItem(METRICS_STYLE_KEY, value ? '1' : '0');
        } catch (_error) {}
    }

    function loadStationLogo() {
        try {
            return window.localStorage.getItem(STATION_LOGO_KEY) === '1';
        } catch (_error) {
            return false;
        }
    }

    function saveStationLogo(value) {
        stationLogo = value;
        try {
            window.localStorage.setItem(STATION_LOGO_KEY, value ? '1' : '0');
        } catch (_error) {}
    }

    function loadAspect169() {
        try {
            return window.localStorage.getItem(ASPECT_169_KEY) === '1';
        } catch (_error) {
            return false;
        }
    }

    function saveAspect169(value) {
        aspect169 = value;
        if (value) saveAspect916(false);
        try {
            window.localStorage.setItem(ASPECT_169_KEY, value ? '1' : '0');
        } catch (_error) {}
    }

    function loadAspect916() {
        try {
            return window.localStorage.getItem(ASPECT_916_KEY) === '1';
        } catch (_error) {
            return false;
        }
    }

    function saveAspect916(value) {
        aspect916 = value;
        if (value) saveAspect169(false);
        try {
            window.localStorage.setItem(ASPECT_916_KEY, value ? '1' : '0');
        } catch (_error) {}
    }

    function loadQuickTimeCopy() {
        try {
            return window.localStorage.getItem(QUICKTIME_COPY_KEY) === '1';
        } catch (_error) {
            return false;
        }
    }

    function saveQuickTimeCopy(value) {
        quickTimeCopy = value;
        try {
            window.localStorage.setItem(QUICKTIME_COPY_KEY, value ? '1' : '0');
        } catch (_error) {}
    }

    function loadPreRoll() {
        try {
            return window.localStorage.getItem(PRE_ROLL_KEY) === '1';
        } catch (_error) {
            return false;
        }
    }

    function savePreRoll(value) {
        preRollOn = value;
        try {
            window.localStorage.setItem(PRE_ROLL_KEY, value ? '1' : '0');
        } catch (_error) {}
        if (value) startPreRoll();
        else stopPreRoll();
    }

    function hideTooltip() {
        clearTimeout(tooltipTimer);
        if (!tooltip) return;
        const tip = tooltip;
        tooltip = null;
        tip.style.opacity = '0';
        setTimeout(() => tip.remove(), 300);
    }

    function showTooltip(button) {
        clearTimeout(tooltipTimer);
        tooltipTimer = setTimeout(() => {
            const tip = document.createElement('div');
            tip.style.cssText = 'position:fixed;z-index:1001;background:var(--color-2,#333);border:2px solid var(--color-3,#666);border-radius:15px;padding:5px 25px;pointer-events:none;white-space:nowrap;font-size:14px;color:var(--color-text,#eee);text-align:center;opacity:0;transition:opacity 0.3s ease;';
            const title = document.createElement('div');
            title.textContent = encoding ? 'Cancel the video' : (recording ? 'Stop video recording' : 'Start video recording');
            const hint = document.createElement('div');
            hint.textContent = 'Right-click for video options';
            hint.style.cssText = 'font-size:11px;opacity:0.6;margin-top:2px;';
            tip.append(title, hint);
            document.body.appendChild(tip);
            const rect = button.getBoundingClientRect();
            const tipRect = tip.getBoundingClientRect();
            const left = Math.max(8, Math.min(rect.left + rect.width / 2 - tipRect.width / 2, window.innerWidth - tipRect.width - 8));
            tip.style.left = `${left}px`;
            tip.style.top = `${rect.bottom + 10}px`;
            tooltip = tip;
            requestAnimationFrame(() => requestAnimationFrame(() => {
                if (tooltip === tip) tip.style.opacity = '1';
            }));
        }, 400);
    }

    function closeMenu() {
        if (!menu) return;
        menu.backdrop.remove();
        menu.list.remove();
        menu = null;
    }

    // A backdrop closes it, so nothing listens page-wide.
    function openMenu(x, y) {
        closeMenu();
        const backdrop = document.createElement('div');
        backdrop.style.cssText = 'position:fixed;inset:0;z-index:1001;';
        const closeFromBackdrop = event => {
            event.preventDefault();
            closeMenu();
        };
        backdrop.addEventListener('click', closeFromBackdrop);
        backdrop.addEventListener('contextmenu', closeFromBackdrop);

        const list = document.createElement('div');
        list.tabIndex = -1;
        list.style.cssText = [
            'position:fixed',
            'z-index:1002',
            'background:var(--color-1,#1a1a2e)',
            'border:1px solid var(--color-2,#444)',
            'border-radius:8px',
            'padding:4px 0',
            'min-width:180px',
            'box-shadow:0 4px 16px rgba(0,0,0,0.4)',
            'user-select:none',
            'font-size:13px',
            'outline:none'
        ].join(';');
        const items = [
            ['Webserver Theme', useTheme, () => saveTheme(!useTheme)],
            ['Metrics Monitor Style', metricsStyle, () => saveMetricsStyle(!metricsStyle)],
            ...(logoPluginFound() ? [['Station Logo', stationLogo, () => saveStationLogo(!stationLogo)]] : []),
            ['Show Server Name', showServerName, () => saveServerName(!showServerName)],
            ['Include Timestamp', includeTimestamp, () => saveTimestamp(!includeTimestamp)],
            ['Average Signal', averageSignal, () => saveAverageSignal(!averageSignal)],
            ['High Quality', quality === 'high', () => saveQuality(quality === 'high' ? 'low' : 'high')],
            ['16:9 Aspect Ratio', aspect169, () => saveAspect169(!aspect169)],
            ['9:16 Aspect Ratio (Shorts)', aspect916, () => saveAspect916(!aspect916)],
            ['QuickTime Compatible Copy', quickTimeCopy, () => saveQuickTimeCopy(!quickTimeCopy)]
        ];
        if (PRE_ROLL_ENABLED) items.push([`Pre-roll (${PRE_ROLL_SECONDS} sec)`, preRollOn, () => savePreRoll(!preRollOn)]);
        items.forEach(([label, on, toggle]) => {
            const item = document.createElement('div');
            item.style.cssText = 'padding:8px 14px;cursor:pointer;color:var(--color-5,#eee);white-space:nowrap;display:flex;align-items:center;gap:8px;';
            if (on) {
                item.style.fontWeight = '600';
                item.style.color = 'var(--color-main-bright,#38bdf8)';
            }
            const check = document.createElement('span');
            check.style.cssText = 'width:14px;flex:0 0 auto;font-size:11px;';
            check.textContent = on ? '\u{2714}' : '';
            const text = document.createElement('span');
            text.textContent = label;
            item.append(check, text);
            item.addEventListener('mouseenter', () => { item.style.background = 'var(--color-2,#333)'; });
            item.addEventListener('mouseleave', () => { item.style.background = ''; });
            item.addEventListener('click', () => {
                toggle();
                closeMenu();
            });
            list.appendChild(item);
        });
        list.addEventListener('keydown', event => {
            if (event.key === 'Escape') closeMenu();
        });
        list.addEventListener('contextmenu', event => event.preventDefault());

        document.body.append(backdrop, list);
        const rect = list.getBoundingClientRect();
        list.style.left = `${Math.min(x, window.innerWidth - rect.width - 8)}px`;
        list.style.top = `${Math.min(y, window.innerHeight - rect.height - 8)}px`;
        list.focus();
        menu = { backdrop, list };
    }

    function onButtonClick() {
        if (encoding) {
            encoding.abort();
            encoding = null;
            setButton('idle');
            notify('info', 'Video recording', 'The video was cancelled.');
            return;
        }
        if (recording) stopRecording();
        else startRecording();
    }

    // ---- Recording ----

    // UTC, like the filename.
    function formatTimestamp(ms) {
        return `${new Date(ms).toISOString().slice(0, 19).replace('T', ' ')} UTC`;
    }

    function videoFilename() {
        const time = new Date().toISOString().slice(0, 19).replaceAll(':', '').replace('T', '_');
        const freq = Number.parseFloat(document.getElementById('data-frequency')?.textContent);
        return `Video_${time}z${Number.isFinite(freq) ? `_${Math.round(freq * 1000)}kHz` : ''}.mp4`;
    }

    // keepMs: pre-roll length, 0 keeps everything.
    function openCapture(keepMs) {
        let audioSocket;
        try {
            audioSocket = new WebSocket(AUDIO_URL);
        } catch (_error) {
            return null;
        }
        audioSocket.binaryType = 'arraybuffer';
        const cap = {
            keepMs,
            audioSocket,
            audio: [],
            signal: [],
            rds: [],
            lastSigRaw: null,
            lastSignalAt: 0,
            lastRdsKey: null,
            readings: 0,
            firstReadingAt: 0,
            lastReadingAt: 0,
            dataSocket: null,
            onData: null,
            onClose: null,
            closed: false,
            ticker: 0,
            limit: 0
        };
        cap.onData = event => recordData(cap, event);
        audioSocket.addEventListener('open', () => audioSocket.send(JSON.stringify({ type: 'fallback', data: 'mp3' })));
        audioSocket.addEventListener('message', event => {
            if (cap.closed || !(event.data instanceof ArrayBuffer)) return;
            const now = Date.now();
            cap.audio.push([now, event.data]);
            if (cap.keepMs) trimCapture(cap, now - cap.keepMs);
        });
        audioSocket.addEventListener('close', () => {
            if (!cap.closed) cap.onClose?.();
        });
        // Start from what the page shows, the audio can arrive before the first data message.
        const shown = window.parsedData;
        if (shown) {
            // The page puts underscores in its copy of the PS when that option is on.
            const ps = document.getElementById('ps-underscores')?.checked ? String(shown.ps || '').replaceAll('_', ' ') : shown.ps;
            recordData(cap, { data: JSON.stringify({ ...shown, ps }) });
            cap.readings = 0;
        }
        attachDataSocket(cap);
        return cap;
    }

    function closeCapture(cap) {
        cap.closed = true;
        clearInterval(cap.ticker);
        clearTimeout(cap.limit);
        cap.dataSocket?.removeEventListener('message', cap.onData);
        try {
            cap.audioSocket.close();
        } catch (_error) {}
    }

    // The last data sample before cutoff is kept as the starting state.
    function trimCapture(cap, cutoff) {
        let audio = 0;
        while (audio < cap.audio.length && cap.audio[audio][0] < cutoff) audio++;
        if (audio) cap.audio.splice(0, audio);
        [[cap.signal, sample => sample[0]], [cap.rds, sample => sample.t]].forEach(([list, timeOf]) => {
            let drop = 0;
            while (drop + 1 < list.length && timeOf(list[drop + 1]) <= cutoff) drop++;
            if (drop) list.splice(0, drop);
        });
    }

    function startPreRoll() {
        clearTimeout(preRollRetry);
        if (!PRE_ROLL_ENABLED || !preRollOn || preRoll || recording) return;
        const cap = openCapture(PRE_ROLL_SECONDS * 1000);
        if (!cap) return;
        cap.onClose = () => {
            closeCapture(cap);
            if (preRoll === cap) preRoll = null;
            preRollRetry = setTimeout(startPreRoll, PRE_ROLL_RETRY_MS);
        };
        cap.ticker = setInterval(() => attachDataSocket(cap), 1000);
        preRoll = cap;
    }

    function stopPreRoll() {
        clearTimeout(preRollRetry);
        if (!preRoll) return;
        closeCapture(preRoll);
        preRoll = null;
    }

    function startRecording() {
        let rec = preRoll;
        preRoll = null;
        clearTimeout(preRollRetry);
        if (rec) {
            clearInterval(rec.ticker);
            trimCapture(rec, Date.now() - rec.keepMs);
            rec.keepMs = 0;
        } else {
            rec = openCapture(0);
            if (!rec) {
                notify('error', 'Video recording failed', 'Could not connect to the audio stream.');
                return;
            }
        }
        rec.filename = videoFilename();
        rec.pressedAt = Date.now();
        rec.onClose = () => {
            if (recording === rec) stopRecording(['warning', 'The audio stream closed, so the recording was stopped.']);
        };
        recording = rec;
        // The page replaces its data socket on reconnect.
        rec.ticker = setInterval(() => {
            attachDataSocket(rec);
            setButton('active', formatElapsed(Date.now() - rec.pressedAt));
        }, 1000);
        rec.limit = setTimeout(() => {
            stopRecording(['info', `Recordings stop after ${Math.round(MAX_RECORDING_SECONDS / 60)} minutes.`]);
        }, MAX_RECORDING_SECONDS * 1000);
        setButton('active', '00:00');
    }

    function attachDataSocket(rec) {
        const socket = window.socket || null;
        if (socket === rec.dataSocket) return;
        rec.dataSocket?.removeEventListener('message', rec.onData);
        rec.dataSocket = socket;
        socket?.addEventListener('message', rec.onData);
    }

    // notice: optional [toast type, message]
    function stopRecording(notice) {
        const rec = recording;
        if (!rec) return;
        recording = null;
        closeCapture(rec);
        if (notice && rec.audio.length) notify(notice[0], 'Video recording', notice[1]);
        makeVideo(rec, Date.now());
        startPreRoll();
    }

    function parseQuality(value) {
        const parsed = Number.parseInt(value, 10);
        return Number.isFinite(parsed) && parsed >= 0 && parsed <= 100 ? parsed : null;
    }

    // StationLogo and StationLogosOCE show the logo in #station-logo, or #station-logo-phone on phones. Only the one in use
    // changes, so the last one to change wins.
    const LOGO_IDS = ['station-logo', 'station-logo-phone'];
    const logoSources = {};
    let logoInUse = null;
    function logoPluginFound() {
        return LOGO_IDS.some(id => document.getElementById(id));
    }

    function readStationLogo() {
        LOGO_IDS.forEach(id => {
            const src = document.getElementById(id)?.src || '';
            if (logoSources[id] && src !== logoSources[id]) logoInUse = id;
            logoSources[id] = src;
        });
        return logoSources[logoInUse || (window.innerWidth <= 768 ? 'station-logo-phone' : 'station-logo')] || logoSources['station-logo'] || '';
    }

    function readTunerSetup() {
        const ant = document.querySelector('.data-ant input');
        const bw = document.querySelector('.data-bw input');
        return {
            ant: ant ? String(ant.value || ant.placeholder || '').trim() : '',
            bw: bw ? String(bw.value || bw.placeholder || '').trim() : ''
        };
    }

    // Same sample format as Visual Logbook's recorder.
    function recordData(rec, event) {
        if (rec.closed || typeof event.data !== 'string' || event.data[0] !== '{') return;
        let data;
        try {
            data = JSON.parse(event.data);
        } catch (_error) {
            return;
        }
        const now = Date.now();
        const freq = Number.parseFloat(data.freq);
        if (!rec.readings++) rec.firstReadingAt = now;
        rec.lastReadingAt = now;

        const sigRaw = String(data.sigRaw || '');
        if (sigRaw !== rec.lastSigRaw || now - rec.lastSignalAt >= SIGNAL_KEEPALIVE_MS) {
            const parts = sigRaw.split(',');
            const sig = Number.parseFloat(data.sig);
            const bw = parts.length > 3 ? Number.parseFloat(parts[3]) : NaN;
            rec.signal.push([
                now,
                Number.isFinite(sig) ? Math.round(sig * 100) / 100 : null,
                parts.length > 1 ? parseQuality(parts[1]) : null,
                parts.length > 2 ? parseQuality(parts[2]) : null,
                data.st ? 1 : 0,
                data.stForced ? 1 : 0,
                Number.isFinite(bw) ? bw : null
            ]);
            rec.lastSigRaw = sigRaw;
            rec.lastSignalAt = now;
        }

        const txInfo = data.txInfo || {};
        const tuner = readTunerSetup();
        const logo = readStationLogo();
        const rdsKey = [
            data.freq, data.pi, data.ps, data.ps_errors, data.rt0, data.rt1, data.rt0_errors, data.rt1_errors,
            data.pty, data.tp, data.ta, data.ms, data.ecc, data.country_iso,
            txInfo.tx, txInfo.city, txInfo.itu, txInfo.erp, txInfo.pol, txInfo.dist, txInfo.azi, txInfo.reg, txInfo.pi,
            tuner.ant, tuner.bw, data.users, data.rds, logo, data.lps
        ].join('\u0001');
        if (rdsKey === rec.lastRdsKey) return;
        rec.lastRdsKey = rdsKey;
        const users = Number.parseInt(data.users, 10);
        const pty = Number.parseInt(data.pty, 10);
        const ms = Number.parseInt(data.ms, 10);
        const ecc = Number.parseInt(data.ecc, 10);
        const dist = Number.parseFloat(txInfo.dist);
        const azi = Number.parseFloat(txInfo.azi);
        rec.rds.push({
            t: now,
            f: Number.isFinite(freq) ? freq : null,
            pi: String(data.pi || ''),
            ps: String(data.ps || ''),
            pse: String(data.ps_errors || ''),
            lps: String(data.lps || ''),
            rt0: String(data.rt0 || ''),
            rt1: String(data.rt1 || ''),
            rte0: String(data.rt0_errors || ''),
            rte1: String(data.rt1_errors || ''),
            pty: Number.isFinite(pty) ? pty : null,
            tp: data.tp ? 1 : 0,
            ta: data.ta ? 1 : 0,
            ms: Number.isFinite(ms) ? ms : -1,
            ecc: Number.isFinite(ecc) ? ecc : null,
            ci: String(data.country_iso || ''),
            cn: String(data.country_name || ''),
            tx: String(txInfo.tx || '').length > 1 ? {
                name: String(txInfo.tx),
                city: String(txInfo.city || ''),
                itu: String(txInfo.itu || ''),
                erp: String(txInfo.erp ?? ''),
                pol: String(txInfo.pol || ''),
                dist: Number.isFinite(dist) ? dist : null,
                azi: Number.isFinite(azi) ? azi : null
            } : null,
            // Matched by regional PI.
            regularPi: txInfo.reg === true ? String(txInfo.pi || '') : '',
            ant: tuner.ant,
            bw: tuner.bw,
            users: Number.isFinite(users) ? users : null,
            rds: data.rds ? 1 : 0,
            logo
        });
    }

    // The last sample before startedAt becomes the one at 0.
    function sliceSamples(list, startedAt, endTime, timeOf, toRecord) {
        const out = [];
        let initial = null;
        for (const sample of list) {
            const t = timeOf(sample);
            if (t < startedAt) {
                initial = sample;
                continue;
            }
            if (t > endTime) break;
            if (initial) {
                if (t > startedAt) out.push(toRecord(initial, 0));
                initial = null;
            }
            out.push(toRecord(sample, t - startedAt));
        }
        if (initial) out.push(toRecord(initial, 0));
        return out;
    }

    // ---- Making the video ----

    function loadScript(url, isLoaded) {
        if (isLoaded()) return Promise.resolve();
        return new Promise((resolve, reject) => {
            const script = document.createElement('script');
            script.src = url;
            script.onload = () => resolve();
            script.onerror = () => {
                script.remove();
                reject(new Error('Could not load the video module.'));
            };
            document.head.appendChild(script);
        });
    }

    function loadRobotoMono() {
        robotoMono ||= new Promise(resolve => {
            const link = document.createElement('link');
            link.rel = 'stylesheet';
            link.href = ROBOTO_MONO_URL;
            link.onload = () => resolve();
            link.onerror = () => resolve();
            setTimeout(resolve, 3000);
            document.head.appendChild(link);
        });
        return robotoMono;
    }

    // Tune name from server config
    function loadTunerName() {
        tunerName ||= fetch(new URL('static_data', window.location.href).href)
            .then(response => response.ok ? response.json() : null)
            .then(data => String(data?.tunerName || '').trim())
            .catch(() => '')
            .then(name => {
                if (!name) tunerName = null;
                return name;
            });
        return tunerName;
    }

    function getPtyNames() {
        try {
            return window.localStorage.getItem('rdsMode') === 'true' ? PTY_NAMES_RBDS : PTY_NAMES_RDS;
        } catch (_error) {
            return PTY_NAMES_RDS;
        }
    }

    function getSignalUnit() {
        try {
            const unit = window.localStorage.getItem('signalUnit');
            return unit === 'dbuv' || unit === 'dbm' ? unit : 'dbf';
        } catch (_error) {
            return 'dbf';
        }
    }

    function formatDistance(km) {
        try {
            if (window.localStorage.getItem('imperialUnits') === 'true') return `${Math.round(km * 0.621371192)} mi`;
        } catch (_error) {}
        return `${Math.round(km)} km`;
    }

    function downloadBlob(blob, filename) {
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = filename;
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 60000);
    }

    // How far apart the webserver's readings arrived, never under its 75 ms minimum.
    function signalReadingMs(rec) {
        if (rec.readings < 2) return SIGNAL_READING_MS;
        return Math.max(SIGNAL_READING_MS, Math.round((rec.lastReadingAt - rec.firstReadingAt) / (rec.readings - 1)));
    }

    async function makeVideo(rec, stoppedAt) {
        if (!rec.audio.length) {
            setButton('idle');
            notify('error', 'Video recording failed', 'No audio was received from the server.');
            return;
        }
        const controller = new AbortController();
        encoding = controller;
        setButton('busy', '0%');
        const settings = QUALITY_SETTINGS[quality] || QUALITY_SETTINGS.high;
        const { width, height } = aspect916 ? settings.aspect916 : (aspect169 ? settings.aspect169 : settings);
        const timestampAt = includeTimestamp ? formatTimestamp : null;
        try {
            const startedAt = rec.audio[0][0];
            const data = {
                startedAt,
                durationMs: Math.max(0, stoppedAt - startedAt),
                signal: sliceSamples(rec.signal, startedAt, stoppedAt, sample => sample[0], (sample, offset) => [offset, ...sample.slice(1)]),
                rds: sliceSamples(rec.rds, startedAt, stoppedAt, sample => sample.t, (sample, offset) => ({ ...sample, t: offset })),
                forcedMonoIsMpx: FORCED_MONO_IS_MPX
            };
            const logoUrls = indexRecordingLogos(data.rds);
            const readingMs = signalReadingMs(rec);
            const withMetrics = metricsStyle;
            const [audio] = await Promise.all([
                new Blob(rec.audio.map(([, data]) => data)).arrayBuffer(),
                loadScript(`${SCRIPT_BASE}videorec-video.js`, () => window.VideoRecVideo),
                loadRobotoMono()
            ]);
            if (controller.signal.aborted) return;
            const metrics = withMetrics ? buildMetricsTimeline(data, await measureAudioPeaks(audio, controller.signal), readingMs) : null;
            const frames = buildRecordingVideoFrames(data, computeRecordingPeaks(data), getPtyNames(), getSignalUnit(), timestampAt, averageSignal ? readingMs : 0, metrics);
            const serverName = showServerName ? (await loadTunerName() || String(document.querySelector('#tuner-name span')?.textContent || '').trim()) : '';
            if (serverName) frames.forEach(frame => { frame.view.title = serverName; });
            const flags = await loadRecordingVideoFlags(frames);
            const logos = stationLogo ? await loadRecordingVideoLogos(logoUrls) : new Map();
            if (controller.signal.aborted) return;
            const parts = { metrics: withMetrics, logo: logos.size > 0, lps: data.rds.some(sample => String(sample.lps || '').trim()) };
            let layout = await measureRecordingVideoLayout(width / height, useTheme, parts);
            if (useTheme && !canvasDrawsColors(layout)) {
                console.info(`[${pluginName}] This browser can't draw the webserver theme's colours, using the default look.`);
                layout = await measureRecordingVideoLayout(width / height, false, parts);
            }
            const videoLogos = prepareRecordingVideoLogos(logos, layout.logo, height / layout.height);
            if (controller.signal.aborted) return;
            const { mp4, quickTime } = await window.VideoRecVideo.createMp4({
                width,
                height,
                qp: settings.qp,
                keyframeIntervalMs: settings.keyframeIntervalMs,
                frames,
                endMs: data.durationMs,
                audio,
                draw: (ctx, frame) => drawRecordingVideoFrame(ctx, frame.view, layout, flags, videoLogos),
                onProgress: progress => {
                    if (encoding === controller) setButton('busy', `${Math.floor(progress * 100)}%`);
                },
                signal: controller.signal,
                creationTime: startedAt,
                quickTimeCopy
            });
            if (controller.signal.aborted) return;
            downloadBlob(mp4, rec.filename);
            if (quickTime) setTimeout(() => downloadBlob(quickTime, rec.filename.replace(/\.mp4$/, '_QuickTime.mp4')), QUICKTIME_COPY_DELAY_MS);
            const name = rec.filename;
            const shown = navigator.userAgent.indexOf('Chrome') === -1 && name.length > 28 ? name.slice(0, 16) + '...' + name.slice(-12) : name;
            notify('success', 'Video recording complete', quickTime ? `${shown} + QuickTime copy` : shown);
        } catch (error) {
            if (error?.name !== 'AbortError') notify('error', 'Video recording failed', error?.message || String(error));
        } finally {
            if (encoding === controller) {
                encoding = null;
                setButton('idle');
            }
        }
    }

    // ---- Panel views (shared with Visual Logbook) ----

    function findRecordingIndex(list, offsetMs, getTime) {
        if (!Array.isArray(list) || !list.length) return -1;
        let lo = 0;
        let hi = list.length - 1;
        let found = -1;
        while (lo <= hi) {
            const mid = (lo + hi) >> 1;
            if (getTime(list[mid]) <= offsetMs) {
                found = mid;
                lo = mid + 1;
            } else {
                hi = mid - 1;
            }
        }
        return found;
    }

    // Resets on frequency change.
    function computeRecordingPeaks(data) {
        const signal = Array.isArray(data?.signal) ? data.signal : [];
        const rds = Array.isArray(data?.rds) ? data.rds : [];
        const peaks = new Array(signal.length);
        let rdsIndex = -1;
        let currentFreq;
        let peak = -Infinity;
        for (let i = 0; i < signal.length; i++) {
            while (rdsIndex + 1 < rds.length && rds[rdsIndex + 1].t <= signal[i][0]) rdsIndex++;
            const freq = rdsIndex >= 0 ? rds[rdsIndex].f : null;
            if (freq !== currentFreq) {
                currentFreq = freq;
                peak = -Infinity;
            }
            const value = Number(signal[i][1]);
            if (Number.isFinite(value) && value > peak) peak = value;
            peaks[i] = Number.isFinite(peak) ? peak : null;
        }
        return peaks;
    }

    function dbmToSUnitLabel(dbm) {
        const overS9 = dbm - S9_DBM;
        if (overS9 >= 0) {
            const rounded = Math.round(overS9);
            return rounded === 0 ? 'S9' : `S9+${rounded} dB`;
        }
        const sUnit = Math.max(0, Math.round(9 + overS9 / 6));
        return `S${sUnit}`;
    }

    function formatSignalValue(dbuv, unit) {
        if (dbuv === null) return '';
        if (unit === 'dbf') return (Math.round((dbuv + DBF_TO_DBUV) * 10) / 10).toFixed(1) + ' dBf';
        if (unit === 'dbm') return (Math.round((dbuv - 108.75) * 10) / 10).toFixed(1) + ' dBm';
        if (unit === 's') return dbmToSUnitLabel(dbuv - 108.75);
        return (Math.round(dbuv * 10) / 10).toFixed(1) + ' dB' + MICRO_SIGN + 'V';
    }

    function formatRecordingSignalParts(dbf, unit) {
        const dbuv = dbf - DBF_TO_DBUV;
        if (unit === 's') return { int: dbmToSUnitLabel(dbuv - 108.75), dec: '', unit: '' };
        let value = dbuv;
        let label = 'dB' + MICRO_SIGN + 'V';
        if (unit === 'dbf') {
            value = dbf;
            label = 'dBf';
        } else if (unit === 'dbm') {
            value = dbuv - 108.75;
            label = 'dBm';
        }
        const text = (Math.round(value * 10) / 10).toFixed(1);
        const dot = text.indexOf('.');
        return { int: text.slice(0, dot), dec: text.slice(dot), unit: label };
    }

    // Same dimming as the webserver's processString().
    function recordingCharOpacity(errorList, index) {
        const alpha = Number.parseInt(errorList[index], 10) * (50 / 11);
        return alpha ? Math.max(0, 70 - alpha) / 100 : 1;
    }

    // Only changes are stored, so each value stands for the readings until the next one, spread evenly.
    function recordingSignalReadings(signal, index, readingMs) {
        const next = signal[index + 1];
        if (!next) return { count: Infinity, spacing: readingMs };
        const count = Math.max(1, Math.round((next[0] - signal[index][0]) / readingMs));
        return { count, spacing: (next[0] - signal[index][0]) / count };
    }

    function averageRecordingSignal(signal, offsetMs, readingMs) {
        let left = SIGNAL_AVERAGE_READINGS;
        let sum = 0;
        let count = 0;
        for (let index = findRecordingIndex(signal, offsetMs, sample => sample[0]), first = true; index >= 0 && left > 0; index--, first = false) {
            const readings = recordingSignalReadings(signal, index, readingMs);
            const take = Math.min(left, first ? Math.floor((offsetMs - signal[index][0]) / readings.spacing + 1e-9) + 1 : readings.count);
            if (Number.isFinite(signal[index][1])) {
                sum += signal[index][1] * take;
                count += take;
            }
            left -= take;
        }
        return count ? sum / count : NaN;
    }

    function getRecordingView(data, peaks, ptyNames, unit, offsetMs, averageMs = 0) {
        const sigIndex = findRecordingIndex(data.signal, offsetMs, sample => sample[0]);
        const rdsIndex = findRecordingIndex(data.rds, offsetMs, sample => sample.t);
        const sig = sigIndex >= 0 ? data.signal[sigIndex] : null;
        const rds = rdsIndex >= 0 ? data.rds[rdsIndex] : null;
        const quality = value => (Number.isFinite(value) ? `${value}%` : '-');
        const sigDbf = averageMs ? averageRecordingSignal(data.signal, offsetMs, averageMs) : (sig ? Number(sig[1]) : NaN);
        const peak = sigIndex >= 0 ? peaks[sigIndex] : null;
        const ms = Number.isInteger(rds?.ms) ? rds.ms : -1;
        const iso = /^[A-Z]{2}$/.test(String(rds?.ci || '')) && rds.ci !== 'UN' ? rds.ci : '';
        const tx = rds?.tx || null;
        return {
            title: [tx?.name, Number.isFinite(rds?.f) ? rds.f.toFixed(2) : ''].filter(Boolean).join(' \u{00B7} '),
            users: Number.isFinite(rds?.users) ? String(rds.users) : '',
            signal: Number.isFinite(sigDbf) ? formatRecordingSignalParts(sigDbf, unit) : { int: '-', dec: '', unit: '' },
            peak: Number.isFinite(peak) ? `\u{2191} ${formatSignalValue(peak - DBF_TO_DBUV, unit)}` : '',
            cci: quality(sig?.[2]),
            aci: quality(sig?.[3]),
            ps: rds?.ps || '',
            psErrors: rds?.pse || '',
            lps: String(rds?.lps || '').trim(),
            pi: rds?.pi || '-',
            regularPi: rds?.regularPi || '',
            freq: Number.isFinite(rds?.f) ? `${rds.f.toFixed(3)} MHz` : '-',
            tuner: [rds?.ant, rds?.bw ? `BW ${rds.bw}` : ''].filter(Boolean).join(' \u{00B7} '),
            rt: [[rds?.rt0, rds?.rte0], [rds?.rt1, rds?.rte1]]
                .map(([text, errors]) => ({ text: String(text || '').trimEnd(), errors: String(errors || '') }))
                .filter(line => line.text.trim()),
            pty: Number.isInteger(rds?.pty) ? (ptyNames[rds.pty] || '') : '',
            ptyCode: Number.isInteger(rds?.pty) ? rds.pty : 0,
            rds: rds?.rds === 1,
            logo: Number.isInteger(rds?.logo) ? rds.logo : -1,
            ecc: Number.isFinite(rds?.ecc),
            bw: Number.isFinite(sig?.[6]) ? `${Math.floor(sig[6])} kHz` : '',
            tp: rds?.tp === 1,
            ta: rds?.ta === 1,
            music: ms === 1,
            speech: ms === 0,
            stereo: sig?.[4] === 1,
            // forcedMonoIsMpx: forced mono means MPX mode, so the circles show the pilot as in stereo mode.
            stereoForced: sig?.[5] === 1 && data.forcedMonoIsMpx !== true,
            flagIso: iso,
            tx: tx ? {
                name: tx.name || '',
                city: tx.city || '',
                itu: tx.itu || '',
                power: `${tx.erp || '?'} kW [${tx.pol || '?'}]`,
                dist: Number.isFinite(tx.dist) ? formatDistance(tx.dist) : '-',
                azi: Number.isFinite(tx.azi) ? `${Math.round(tx.azi)}\u{00B0}` : '-'
            } : null
        };
    }

    // averageMs: reading interval for "Average Signal", 0 = off. metrics: "Metrics Monitor Style" meters, null = off.
    function buildRecordingVideoFrames(data, peaks, ptyNames, unit, timestampAt = null, averageMs = 0, metrics = null) {
        const end = Math.max(0, Number(data.durationMs) || 0);
        const withTime = typeof timestampAt === 'function' && Number.isFinite(data.startedAt);
        const times = new Set([0]);
        (data.signal || []).forEach(sample => times.add(Math.round(sample[0])));
        (data.rds || []).forEach(sample => times.add(Math.round(sample.t)));
        // Whole seconds, so the timestamp ticks.
        if (withTime) for (let t = 1000 - (data.startedAt % 1000); t < end; t += 1000) times.add(t);
        if (averageMs) (data.signal || []).forEach((sample, i) => {
            const readings = recordingSignalReadings(data.signal, i, averageMs);
            for (let m = 1; m < Math.min(readings.count, SIGNAL_AVERAGE_READINGS); m++) times.add(Math.ceil(sample[0] + m * readings.spacing));
        });
        if (metrics) for (let t = METRICS_FRAME_MS; t < end; t += METRICS_FRAME_MS) times.add(t);
        const frames = [];
        let lastKey = null;
        [...times].filter(t => t === 0 || (t > 0 && t < end)).sort((a, b) => a - b).forEach(t => {
            const view = getRecordingView(data, peaks, ptyNames, unit, t, averageMs);
            if (withTime) view.time = timestampAt(data.startedAt + t);
            if (metrics) view.mm = metrics.at(t);
            const key = JSON.stringify(view);
            if (key === lastKey) return;
            lastKey = key;
            frames.push({ t, view });
        });
        return frames;
    }

    async function loadRecordingVideoFlags(frames) {
        const flags = new Map();
        const isos = new Set(frames.map(frame => frame.view.flagIso).filter(Boolean));
        await Promise.all([...isos].map(async iso => {
            const image = new Image();
            image.src = new URL(`images/flags/${iso}.svg`, window.location.href).href;
            try {
                await image.decode();
                flags.set(iso, image);
            } catch (_error) {}
        }));
        return flags;
    }

    // Logo addresses become numbers, so frames stay small and quick to compare. Returns the addresses in number order.
    function indexRecordingLogos(rds) {
        const ids = new Map();
        rds.forEach(sample => {
            if (!sample.logo) {
                sample.logo = -1;
                return;
            }
            if (!ids.has(sample.logo)) ids.set(sample.logo, ids.size);
            sample.logo = ids.get(sample.logo);
        });
        return [...ids.keys()];
    }

    // A canvas can only use another site's image if that site allows it (CORS), so those are fetched again in that mode,
    // past any copy the logo plugin cached without it. Logos that aren't allowed or don't load are left out.
    async function loadRecordingVideoLogos(urls) {
        const logos = new Map();
        await Promise.all(urls.map(async (url, index) => {
            const image = new Image();
            const address = new URL(url, window.location.href);
            if (/^https?:$/.test(address.protocol) && address.origin !== window.location.origin) {
                image.crossOrigin = 'anonymous';
                address.searchParams.set('videorec', '1');
            }
            image.src = address.href;
            try {
                await Promise.race([image.decode(), new Promise((_, reject) => setTimeout(reject, LOGO_TIMEOUT_MS))]);
                logos.set(index, image);
            } catch (_error) {}
        }));
        return logos;
    }

    // Each logo resized once to its exact pixel size in the video. A canvas shrinking an image more than 2x in one go skips
    // pixels and leaves jagged edges, so bitmaps are halved step by step first. Vector logos are drawn straight at the size.
    function prepareRecordingVideoLogos(logos, area, scale) {
        const prepared = new Map();
        if (!area) return prepared;
        logos.forEach((image, index) => {
            const maxWidth = area.w * LOGO_WIDTH;
            const ratio = image.naturalWidth && image.naturalHeight ? image.naturalWidth / image.naturalHeight : maxWidth / area.h;
            const width = Math.min(maxWidth, area.h * ratio);
            const height = width / ratio;
            const targetW = Math.max(1, Math.round(width * scale));
            const targetH = Math.max(1, Math.round(height * scale));
            const draw = (source, w, h) => {
                const canvas = document.createElement('canvas');
                canvas.width = w;
                canvas.height = h;
                const ctx = canvas.getContext('2d');
                ctx.imageSmoothingQuality = 'high';
                ctx.drawImage(source, 0, 0, w, h);
                return canvas;
            };
            let source = image;
            if (!/\.svg([?#]|$)|^data:image\/svg/i.test(image.src)) {
                let w = image.naturalWidth;
                let h = image.naturalHeight;
                while (w / 2 >= targetW && h / 2 >= targetH) {
                    w = Math.round(w / 2);
                    h = Math.round(h / 2);
                    source = draw(source, w, h);
                }
            }
            prepared.set(index, {
                image: draw(source, targetW, targetH),
                x: Math.round((area.x + (area.w - width) / 2) * scale),
                y: Math.round((area.y + (area.h - height) / 2) * scale)
            });
        });
        return prepared;
    }

    // ---- Metrics Monitor Style ----

    function metricsMeterHtml(key, label, unit, scale) {
        const ticks = scale ? `<span class="vr-mm-scale">${scale.map(tick => `<span data-mm-tick="${key}">${tick}</span>`).join('')}</span>` : '';
        return `<div class="vr-mm-meter">${ticks}<span class="vr-mm-col"><span class="vr-mm-unit" data-mm-unit="${key}">${unit}</span><span class="vr-mm-bar" data-mm-bar="${key}"></span><span class="vr-mm-label" data-mm-label="${key}">${label}</span></span></div>`;
    }

    function metricsRgb(value) {
        const match = String(value).match(/rgb\((\d+),\s*(\d+),\s*(\d+)\)/);
        return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : [0, 255, 0];
    }

    function metricsShade(rgb, intensity) {
        return `rgb(${rgb.map(channel => Math.min(255, Math.round(channel * intensity))).join(',')})`;
    }

    // MetricsMonitor's segment colours: LEFT/RIGHT green with the top 5 red, ACI/CCI green to 10%, yellow to 30%, red above.
    const METRICS_STEREO_COLORS = Array.from({ length: METRICS_SEGMENTS }, (_, i) => (i >= METRICS_SEGMENTS - 5
        ? metricsShade(metricsRgb(METRICSMONITOR.colorDanger), 0.8 + 0.2 * (i / METRICS_SEGMENTS))
        : metricsShade(metricsRgb(METRICSMONITOR.colorSafe), 0.4 + (i / METRICS_SEGMENTS) * 0.6)));
    const METRICS_QUALITY_COLORS = Array.from({ length: METRICS_SEGMENTS }, (_, i) => {
        const yellow = Math.round(0.1 * METRICS_SEGMENTS);
        const red = Math.round(0.3 * METRICS_SEGMENTS);
        if (i < yellow) return metricsShade(metricsRgb(METRICSMONITOR.colorSafe), 0.45 + 0.3 * (i / Math.max(1, yellow - 1)));
        if (i < red) return metricsShade(metricsRgb(METRICSMONITOR.colorWarning), 0.6 + 0.4 * ((i - yellow) / Math.max(1, red - yellow)));
        return metricsShade(metricsRgb(METRICSMONITOR.colorDanger), 0.6 + 0.4 * ((i - red) / Math.max(1, METRICS_SEGMENTS - red)));
    });

    // Loudest sample in every block, per channel, for LEFT/RIGHT. Decoded in parts, so a long recording doesn't fill the memory.
    async function measureAudioPeaks(audio, signal) {
        const mp3 = window.VideoRecVideo.parseMp3(audio);
        const perFrame = mp3.samplesPerFrame;
        const blocks = Math.ceil(mp3.frames.length * perFrame / METRICS_BLOCK_SAMPLES);
        const left = new Float32Array(blocks);
        const right = new Float32Array(blocks);
        const context = new OfflineAudioContext(mp3.channels, 1, mp3.sampleRate);
        for (let start = 0; start < mp3.frames.length; start += METRICS_DECODE_FRAMES) {
            if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
            // Two frames before each part prime the decoder, their samples are dropped.
            const from = Math.max(0, start - 2);
            const end = Math.min(mp3.frames.length, start + METRICS_DECODE_FRAMES);
            const part = mp3.frames.slice(from, end);
            const bytes = new Uint8Array(part.reduce((sum, frame) => sum + frame.length, 0));
            part.reduce((offset, frame) => {
                bytes.set(frame, offset);
                return offset + frame.length;
            }, 0);
            let decoded;
            try {
                decoded = await context.decodeAudioData(bytes.buffer);
            } catch (_error) {
                continue;
            }
            const skip = (start - from) * perFrame;
            const base = start * perFrame;
            const count = Math.min((end - start) * perFrame, decoded.length - skip);
            const channelL = decoded.getChannelData(0);
            const channelR = decoded.numberOfChannels > 1 ? decoded.getChannelData(1) : channelL;
            for (let i = 0; i < count; i++) {
                const block = Math.floor((base + i) / METRICS_BLOCK_SAMPLES);
                const l = Math.abs(channelL[skip + i]);
                const r = Math.abs(channelR[skip + i]);
                if (l > left[block]) left[block] = l;
                if (r > right[block]) right[block] = r;
            }
        }
        return { left, right, sampleRate: mp3.sampleRate };
    }

    // MetricsMonitor's meters played through at its redraw rate. LEFT/RIGHT rise 0.8 and fall 0.6 of the way per redraw and
    // hold their peak 5 s, ACI/CCI and multipath blank on a frequency change and hold their peak 0.2 s.
    function buildMetricsTimeline(data, audio, readingMs) {
        const end = Math.max(0, Number(data.durationMs) || 0);
        const steps = Math.floor(end / METRICS_STEP_MS) + 1;
        const values = new Int8Array(steps * 9);
        const boost = Number(window.MetricsMonitor?.Config?.StereoBoost) || METRICSMONITOR.stereoBoost;
        // It reads the first message at least 250 ms after the last one it read.
        const updateMs = Math.ceil(METRICS_UPDATE_MS / readingMs) * readingMs;
        const toPercent = amplitude => {
            if (amplitude < 0.00001) return 0;
            return Math.max(0, Math.min(100, (20 * Math.log10(amplitude * boost) + 26) / 31 * 100));
        };
        const toMultipath = raw => {
            if (METRICSMONITOR.multipathMode !== 1) return Math.min(99, Math.max(0, Math.trunc(raw)));
            if (raw <= 3) return 0;
            if (raw >= 40) return 99;
            return Math.trunc((raw - 3) / 37 * 99);
        };
        const holdPeak = (peak, current, now, holdMs, decay) => {
            if (current < 0) {
                peak.value = -1;
                return;
            }
            if (current >= peak.value) {
                peak.value = current;
                peak.at = now;
            } else if (now - peak.at > holdMs) {
                peak.value = Math.max(current, peak.value - decay);
                if (peak.value <= current + 0.5) peak.value = current;
            }
        };
        const segments = level => (level < 0 ? 0 : Math.round(level / 100 * METRICS_SEGMENTS));
        const peakSegment = value => (value < 0 ? -1 : Math.max(0, Math.min(METRICS_SEGMENTS - 1, Math.round(value / 100 * METRICS_SEGMENTS) - 1)));
        const loudest = (list, endSample) => {
            const last = Math.min(list.length, Math.ceil(endSample / METRICS_BLOCK_SAMPLES));
            let max = 0;
            for (let b = Math.max(0, Math.floor((endSample - METRICS_WINDOW_SAMPLES) / METRICS_BLOCK_SAMPLES)); b < last; b++) {
                if (list[b] > max) max = list[b];
            }
            return max;
        };
        const valid = value => (Number.isFinite(value) && value >= 0 && value <= 100 ? value : -1);
        const signal = data.signal || [];
        const rds = data.rds || [];
        const peaks = { left: { value: 0, at: 0 }, right: { value: 0, at: 0 }, aci: { value: 0, at: 0 }, cci: { value: 0, at: 0 } };
        let left = 0;
        let right = 0;
        let aci = -1;
        let cci = -1;
        let multipath = -1;
        let rdsIndex = -1;
        let freq;
        let nextUpdate = 0;
        for (let k = 0; k < steps; k++) {
            const t = k * METRICS_STEP_MS;
            while (rdsIndex + 1 < rds.length && rds[rdsIndex + 1].t <= t) {
                rdsIndex++;
                if (freq !== undefined && rds[rdsIndex].f !== freq) {
                    aci = cci = multipath = -1;
                    nextUpdate = Math.max(nextUpdate, rds[rdsIndex].t + readingMs);
                }
                freq = rds[rdsIndex].f;
            }
            if (t >= nextUpdate) {
                const sample = signal[findRecordingIndex(signal, t, s => s[0])];
                cci = valid(sample?.[2]);
                aci = valid(sample?.[3]);
                // Multipath is the same reading as CCI, shown above 25 dBf.
                multipath = Number.isFinite(sample?.[1]) && Math.trunc(sample[1]) > 25 && cci >= 0 ? toMultipath(cci) : -1;
                nextUpdate = t + updateMs;
            }
            const endSample = Math.round(t / 1000 * audio.sampleRate);
            const rawLeft = toPercent(loudest(audio.left, endSample));
            const rawRight = toPercent(loudest(audio.right, endSample));
            left += (rawLeft - left) * (rawLeft > left ? 0.8 : 0.6);
            right += (rawRight - right) * (rawRight > right ? 0.8 : 0.6);
            // Its audio and render loops both update the LEFT/RIGHT peaks every redraw.
            for (let pass = 0; pass < 2; pass++) {
                holdPeak(peaks.left, left, t, 5000, 2);
                holdPeak(peaks.right, right, t, 5000, 2);
            }
            holdPeak(peaks.aci, aci, t, 200, 8);
            holdPeak(peaks.cci, cci, t, 200, 8);
            values.set([
                segments(left), segments(right), peakSegment(peaks.left.value), peakSegment(peaks.right.value),
                segments(aci), segments(cci), peakSegment(peaks.aci.value), peakSegment(peaks.cci.value), multipath
            ], k * 9);
        }
        return {
            at(t) {
                const o = Math.min(steps - 1, Math.floor(t / METRICS_STEP_MS + 1e-9)) * 9;
                return { l: values[o], r: values[o + 1], lp: values[o + 2], rp: values[o + 3], a: values[o + 4], c: values[o + 5], ap: values[o + 6], cp: values[o + 7], mp: values[o + 8] };
            }
        };
    }

    function drawMetricsPanel(ctx, view, m, flags) {
        const mm = view.mm;
        const panel = m.signalBox;
        canvasRoundRect(ctx, panel.x, panel.y, panel.w, panel.h, Math.min(panel.radius, panel.w / 2, panel.h / 2));
        ctx.globalAlpha = 1;
        ctx.fillStyle = panel.background;
        ctx.fill();
        const color = on => (on ? METRICS_ON : METRICS_OFF);
        const outline = (b, stroke) => {
            const inset = b.border / 2;
            canvasRoundRect(ctx, b.x + inset, b.y + inset, b.w - b.border, b.h - b.border, Math.max(0, b.radius - inset));
            ctx.globalAlpha = 1;
            ctx.strokeStyle = stroke;
            ctx.lineWidth = b.border;
            ctx.stroke();
        };
        const badge = (b, text, on) => {
            outline(b, color(on));
            drawLayoutText(ctx, { ...b.text, color: color(on), alpha: 1 }, text);
        };

        // ECC: the country flag once ECC has been received, otherwise a grey badge.
        const flag = view.ecc ? flags.get(view.flagIso) : null;
        if (flag) {
            const e = m.ecc;
            const w = flag.naturalWidth && flag.naturalHeight ? e.h * flag.naturalWidth / flag.naturalHeight : e.h * 4 / 3;
            const x = e.x + (e.w - w) / 2;
            ctx.save();
            canvasRoundRect(ctx, x, e.y, w, e.h, e.radius);
            ctx.clip();
            ctx.globalAlpha = 1;
            ctx.drawImage(flag, x, e.y, w, e.h);
            ctx.restore();
        } else {
            badge(m.ecc, 'ECC', false);
        }

        // Two circles for stereo, one for mono or forced mono, lit while there's a pilot.
        const s = m.stereo;
        const lineWidth = s.h * 0.1;
        const radius = (s.h - lineWidth) / 2;
        const centers = view.stereo && !view.stereoForced ? [s.x + s.h / 2, s.x + s.w - s.h / 2] : [s.x + s.w / 2];
        ctx.globalAlpha = 1;
        ctx.strokeStyle = color(view.stereo);
        ctx.lineWidth = lineWidth;
        ctx.beginPath();
        centers.forEach(x => {
            ctx.moveTo(x + radius, s.y + s.h / 2);
            ctx.arc(x, s.y + s.h / 2, radius, 0, Math.PI * 2);
        });
        ctx.stroke();

        const ptyOn = view.ptyCode > 0 && Boolean(view.pty);
        outline(m.pty, ptyOn ? '#fff' : METRICS_OFF);
        drawLayoutText(ctx, { ...(ptyOn ? m.pty.on : m.pty.text), color: ptyOn ? '#fff' : METRICS_OFF, alpha: 1 }, ptyOn ? view.pty : 'PTY');
        badge(m.tp, 'TP', view.tp);
        badge(m.ta, 'TA', view.ta);
        drawLayoutText(ctx, { ...m.rds, color: color(view.rds), alpha: 1 }, m.rds.text, 'left');

        const meter = (key, active, peakIndex, colors, peakColor) => {
            const { bar, unit, label, ticks } = m.meters[key];
            const segment = bar.h / METRICS_SEGMENTS;
            const line = segment * 0.2;
            ctx.globalAlpha = 1;
            for (let i = 0; i < METRICS_SEGMENTS; i++) {
                const top = bar.y + bar.h - (i + 1) * segment;
                ctx.fillStyle = i === peakIndex ? peakColor(i) : (i < active ? colors[i] : '#333');
                ctx.fillRect(bar.x, top, bar.w, segment - line);
                ctx.fillStyle = 'rgba(0, 0, 0, 0.8)';
                ctx.fillRect(bar.x, top + segment - line, bar.w, line);
            }
            drawLayoutText(ctx, unit, unit.text);
            drawLayoutText(ctx, label, label.text);
            ticks.forEach(tick => {
                setLayoutFont(ctx, tick);
                fillCanvasText(ctx, tick.text, tick.right - measureCanvasText(ctx, tick.text, false), tick.baseline, false);
            });
        };
        const stereoPeak = i => (METRICSMONITOR.peakMode === 'fixed' ? METRICSMONITOR.peakColorFixed : METRICS_STEREO_COLORS[i]);
        const qualityPeak = i => METRICS_QUALITY_COLORS[i];
        meter('left', mm.l, mm.lp, METRICS_STEREO_COLORS, stereoPeak);
        meter('right', mm.r, mm.rp, METRICS_STEREO_COLORS, stereoPeak);
        meter('aci', mm.a, mm.ap, METRICS_QUALITY_COLORS, qualityPeak);
        meter('cci', mm.c, mm.cp, METRICS_QUALITY_COLORS, qualityPeak);

        drawLayoutText(ctx, m.heading, m.heading.text);
        if (view.bw) drawLayoutRuns(ctx, m.bw.line, [[m.bw.icon, m.bw.icon.text], [m.bw.line, ' '], [m.bw.value, view.bw]]);
        const peak = view.peak.replace(/^\u{2191} /u, '');
        if (peak) drawLayoutRuns(ctx, m.peak.line, [[m.peak.icon, m.peak.icon.text], [m.peak.line, ' '], [m.peak.value, peak]]);
        drawLayoutRuns(ctx, m.value.line, [[m.value.int, view.signal.int], [m.value.dec, view.signal.dec], [m.value.line, ' '], [m.value.unit, view.signal.unit]]);
        drawLayoutRuns(ctx, m.mp.line, [[m.mp.label, m.mp.label.text], [m.mp.line, ' '], [m.mp.value, mm.mp < 0 ? '--%' : `${mm.mp}%`]]);
    }

    // ---- Layout and drawing ----

    function canvasFontOf(style) {
        return `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    }

    // "16:9 Aspect Ratio": the widest values the grown text must still fit.
    const GROW_SAMPLES = { ps: 'MMMMMMMM', aci: '100%', cci: '100%', pi: 'DDDD', freq: '107.900 MHz', sigInt: '-120', sigDec: '.5', sigUnit: `dB${MICRO_SIGN}V` };
    const PTY_LONGEST = [...PTY_NAMES_RDS, ...PTY_NAMES_RBDS].reduce((longest, name) => (name.length > longest.length ? name : longest), '');

    // A taller video's extra height lets the text outside RadioText and TX grow up to grow times, as far as the widest
    // values fit their cells and the rows fit the height. PTY grows only as far as its longest name fits.
    function growRecordingVideoText(stage, panel, grow) {
        const field = key => panel.querySelector(`[data-vr="${key}"]`);
        const innerWidth = el => {
            const s = getComputedStyle(el);
            return el.clientWidth - (Number.parseFloat(s.paddingLeft) || 0) - (Number.parseFloat(s.paddingRight) || 0);
        };
        // 1 or more: fits its cell.
        const room = el => (el && el.scrollWidth ? (innerWidth(el.closest('.vr-cell')) - 2) / el.scrollWidth : Infinity);
        const saved = [];
        const show = (el, text) => {
            if (!el) return;
            saved.push([el, el.textContent]);
            el.textContent = text;
        };
        Object.entries(GROW_SAMPLES).forEach(([key, text]) => show(field(key), text));
        show(field('pty'), PTY_LONGEST);
        const whole = [field('ps'), field('aci'), field('cci'), field('pi'), field('freq'), field('sigInt')?.parentElement, panel.querySelector('.vr-flags')];
        let value = grow;
        for (let i = 0; i < 8; i++) {
            stage.style.setProperty('--vr-grow', String(value));
            const fit = Math.min(...whole.map(room));
            if (fit < 1) value = Math.max(1, value * fit);
            else if (panel.scrollHeight > panel.clientHeight + 1) value = 1 + (value - 1) * 0.8;
            else break;
        }
        stage.style.setProperty('--vr-grow', String(value));
        const pty = field('pty');
        const ptyFit = room(pty);
        if (ptyFit < 1) pty.style.setProperty('--vr-grow', String(Math.max(1, value * ptyFit)));
        saved.forEach(([el, text]) => { el.textContent = text; });
    }

    // Portrait "Station Logo": the logo panel gets PORTRAIT_LOGO_SHARE of the height. The PTY panel keeps its size and
    // RadioText/TX never grow, so the other text gives up room if needed.
    function growPortraitLogo(stage, panel, height) {
        const logo = panel.querySelector('.vr-cell-logo');
        if (!logo) return;
        const grown = Number.parseFloat(stage.style.getPropertyValue('--vr-grow')) || 1;
        panel.querySelector('.vr-status')?.style.setProperty('--vr-grow', String(grown));
        logo.style.minHeight = `${height * PORTRAIT_LOGO_SHARE}px`;
        let value = grown;
        for (let i = 0; i < 12 && value > 1 && panel.scrollHeight > panel.clientHeight + 1; i++) {
            value = Math.max(1, 1 + (value - 1) * 0.8 - 0.005);
            stage.style.setProperty('--vr-grow', String(value));
        }
        const over = panel.scrollHeight - panel.clientHeight;
        if (over > 1) logo.style.minHeight = `${Math.max(0, height * PORTRAIT_LOGO_SHARE - over)}px`;
    }

    // Shadow root, so the page's CSS can't reach it.
    // parts: { metrics, logo, lps } picks the layout.
    async function measureRecordingVideoLayout(aspect, themed = false, parts = {}) {
        const host = document.createElement('div');
        host.style.cssText = 'position:fixed;left:0;top:0;visibility:hidden;pointer-events:none;';
        const root = host.attachShadow({ mode: 'open' });
        root.innerHTML = `<style>${PANEL_CSS}${themed ? THEME_CSS : ''}</style><div class="vr-stage${aspect < 1 ? ' vr-portrait' : ''}">${HEADER_HTML}<div class="vr-body">${parts.metrics ? metricsPanelHtml(parts) : panelHtml(parts)}</div></div>`;
        const stage = root.querySelector('.vr-stage');
        const header = root.querySelector('.vr-header');
        const titleEl = header.querySelector('.vr-title');
        const timeEl = header.querySelector('.vr-time');
        const body = root.querySelector('.vr-body');
        const panel = root.querySelector('.vr-data');
        // Placeholders, so empty lines take space.
        panel.querySelectorAll('[data-vr]').forEach(node => {
            if (node.tagName === 'IMG') return;
            node.hidden = false;
            if (!node.children.length && !node.textContent) node.textContent = '0';
        });
        document.body.appendChild(host);
        try {
            const fonts = new Set([...stage.querySelectorAll('*')].map(el => canvasFontOf(getComputedStyle(el))));
            if (document.fonts?.load) await Promise.all([...fonts].map(font => document.fonts.load(font).catch(() => {})));
            if (document.fonts?.ready) await document.fonts.ready;

            if (aspect < 1) {
                stage.style.width = `${PORTRAIT_WIDTH}px`;
                const natural = stage.getBoundingClientRect().height;
                const height = Math.max(natural, PORTRAIT_WIDTH / aspect);
                stage.style.width = `${height * aspect}px`;
                stage.style.height = `${height}px`;
                if (height > natural) growRecordingVideoText(stage, panel, height / natural);
                growPortraitLogo(stage, panel, height);
            } else {
                const fitAspect = Math.max(aspect, LAYOUT_MIN_ASPECT);
                let width = 800;
                for (let i = 0; i < 4; i++) {
                    stage.style.width = `${width}px`;
                    const next = stage.getBoundingClientRect().height * fitAspect;
                    if (Math.abs(next - width) < 0.5) break;
                    width = next;
                }
                if (aspect < fitAspect) {
                    stage.style.height = `${stage.getBoundingClientRect().width / aspect}px`;
                    growRecordingVideoText(stage, panel, fitAspect / aspect);
                }
            }

            const origin = stage.getBoundingClientRect();
            const px = value => Number.parseFloat(value) || 0;
            const box = el => {
                const rect = el.getBoundingClientRect();
                return { x: rect.left - origin.left, y: rect.top - origin.top, w: rect.width, h: rect.height };
            };
            const contentBox = el => {
                const b = box(el);
                const s = getComputedStyle(el);
                const left = px(s.borderLeftWidth) + px(s.paddingLeft);
                const top = px(s.borderTopWidth) + px(s.paddingTop);
                return {
                    x: b.x + left,
                    y: b.y + top,
                    w: b.w - left - px(s.borderRightWidth) - px(s.paddingRight),
                    h: b.h - top - px(s.borderBottomWidth) - px(s.paddingBottom)
                };
            };
            const alphaOf = el => {
                let alpha = 1;
                for (let node = el; node && node !== stage; node = node.parentElement) {
                    const opacity = Number.parseFloat(getComputedStyle(node).opacity);
                    if (Number.isFinite(opacity)) alpha *= opacity;
                }
                return alpha;
            };
            // areaEl: what the text is centred in, its cell unless given.
            const textStyle = (el, areaEl = null) => {
                if (!el) return null;
                const style = getComputedStyle(el);
                // Baseline probe.
                const probe = document.createElement('span');
                probe.style.cssText = 'display:inline-block;width:0;height:0;margin:0;padding:0;border:0;vertical-align:baseline;';
                el.insertBefore(probe, el.firstChild);
                const baseline = probe.getBoundingClientRect().bottom - origin.top;
                probe.remove();
                const own = contentBox(el);
                const area = contentBox(areaEl || el.closest('.vr-cell') || header);
                return {
                    text: el.textContent,
                    font: canvasFontOf(style),
                    color: style.color,
                    alpha: alphaOf(el),
                    letterSpacing: style.letterSpacing === 'normal' ? '0px' : style.letterSpacing,
                    upper: style.textTransform === 'uppercase',
                    tabular: String(style.fontVariantNumeric || '').includes('tabular-nums'),
                    baseline,
                    left: own.x,
                    right: own.x + own.w,
                    top: own.y,
                    width: own.w,
                    lineHeight: px(style.lineHeight) || px(style.fontSize) * 1.2,
                    center: area.x + area.w / 2,
                    maxWidth: area.w,
                    bottom: area.y + area.h
                };
            };

            const field = key => panel.querySelector(`[data-vr="${key}"]`);
            const text = {};
            ['ps', 'lps', 'aci', 'cci', 'pty', 'tp', 'ta', 'music', 'speech', 'pi', 'regularPi', 'freq', 'tuner', 'peak',
                'sigInt', 'sigDec', 'sigUnit', 'rt', 'txName', 'txCity', 'txPower', 'txDist', 'txAzi'].forEach(key => {
                text[key] = textStyle(field(key));
            });
            text.sigLine = textStyle(field('sigInt')?.parentElement);
            text.txCityLine = textStyle(field('txCity')?.parentElement);
            text.txItu = textStyle(field('txItu')?.parentElement);
            text.txMetaLine = textStyle(field('txPower')?.parentElement);
            text.txSep = textStyle(panel.querySelector('.vr-tx-sep'));

            const tp = field('tp');
            tp?.classList.add('vr-dim');
            const dim = tp ? Number.parseFloat(getComputedStyle(tp).opacity) : NaN;
            tp?.classList.remove('vr-dim');

            const stereo = field('stereo');
            const circles = () => [...(stereo?.querySelectorAll('.vr-circle') || [])]
                .filter(circle => getComputedStyle(circle).display !== 'none')
                .map(box);
            const stereoCircles = circles();
            stereo?.classList.add('vr-stereo-forced');
            const forcedCircles = circles();
            stereo?.classList.remove('vr-stereo-forced');
            const circleStyle = stereo?.querySelector('.vr-circle') ? getComputedStyle(stereo.querySelector('.vr-circle')) : null;

            const flagImg = field('flag');
            const flagSlot = flagImg?.parentElement;
            const flagsRow = panel.querySelector('.vr-flags');
            const headerStyle = getComputedStyle(header);
            const title = textStyle(titleEl);

            const mmField = key => panel.querySelector(`[data-mm="${key}"]`);
            const mmCell = panel.querySelector('.vr-mm-cell');
            let metricsLayout = null;
            let rdsBackground = '';
            if (mmCell) {
                const own = el => ({ ...textStyle(el, el), maxWidth: Infinity });
                const inSignal = key => textStyle(mmField(key), mmField('signal'));
                // Browsers put Titillium's baseline in a short line differently, so ECC/PTY centre the capitals instead.
                const capCentred = (style, el) => {
                    if (!el.classList.contains('vr-mm-text')) return style;
                    const ctx = document.createElement('canvas').getContext('2d');
                    ctx.font = style.font.replace(/[\d.]+px/, '100px');
                    const cap = ctx.measureText('H').actualBoundingBoxAscent * px(getComputedStyle(el).fontSize) / 100;
                    if (!(cap > 0)) return style;
                    const area = contentBox(el);
                    return { ...style, baseline: area.y + (area.h + cap) / 2 };
                };
                const badge = key => {
                    const el = mmField(key);
                    const s = getComputedStyle(el);
                    return { ...box(el), border: px(s.borderTopWidth), radius: px(s.borderTopLeftRadius), text: capCentred(own(el), el) };
                };
                const ptyEl = mmField('pty');
                const pty = { ...badge('pty'), text: capCentred(textStyle(ptyEl, ptyEl), ptyEl) };
                ptyEl.classList.add('vr-mm-on');
                pty.on = capCentred(textStyle(ptyEl, ptyEl), ptyEl);
                ptyEl.classList.remove('vr-mm-on');
                mmCell.classList.add('vr-mm-rds-on');
                rdsBackground = getComputedStyle(mmCell).backgroundColor;
                mmCell.classList.remove('vr-mm-rds-on');
                const meterPart = (part, key) => panel.querySelector(`[data-mm-${part}="${key}"]`);
                metricsLayout = {
                    ecc: badge('ecc'),
                    tp: badge('tp'),
                    ta: badge('ta'),
                    pty,
                    stereo: box(mmField('stereo')),
                    rds: own(mmField('rds')),
                    // On the webserver this box is also a panel, so its background is drawn again over MetricsMonitor's.
                    signalBox: (() => {
                        const s = getComputedStyle(mmField('signal'));
                        return { ...box(mmField('signal')), radius: px(s.borderTopLeftRadius), background: s.backgroundColor };
                    })(),
                    meters: Object.fromEntries(['left', 'right', 'aci', 'cci'].map(key => [key, {
                        bar: contentBox(meterPart('bar', key)),
                        unit: own(meterPart('unit', key)),
                        label: own(meterPart('label', key)),
                        ticks: [...panel.querySelectorAll(`[data-mm-tick="${key}"]`)].map(tick => own(tick))
                    }])),
                    heading: inSignal('heading'),
                    bw: { line: inSignal('bw'), icon: inSignal('bwIcon'), value: inSignal('bwText') },
                    peak: { line: inSignal('peak'), icon: inSignal('peakIcon'), value: inSignal('peakText') },
                    value: { line: inSignal('value'), int: inSignal('int'), dec: inSignal('dec'), unit: inSignal('unit') },
                    mp: { line: inSignal('mp'), label: inSignal('mpLabel'), value: inSignal('mpValue') }
                };
            }
            return {
                height: stage.getBoundingClientRect().height,
                background: getComputedStyle(body).backgroundColor,
                header: {
                    h: box(header).h,
                    background: headerStyle.backgroundColor,
                    border: px(headerStyle.borderBottomWidth),
                    borderColor: headerStyle.borderBottomColor,
                    gap: px(headerStyle.columnGap)
                },
                title,
                time: textStyle(timeEl),
                users: {
                    line: textStyle(header.querySelector('.vr-users')),
                    icon: textStyle(header.querySelector('.vr-users-icon')),
                    count: textStyle(header.querySelector('.vr-users-count'))
                },
                cells: [...panel.querySelectorAll('.vr-cell')].map(cell => {
                    const s = getComputedStyle(cell);
                    return {
                        ...box(cell), radius: px(s.borderTopLeftRadius), background: s.backgroundColor, border: px(s.borderTopWidth), borderColor: s.borderTopColor,
                        // The MetricsMonitor panel turns lighter while RDS is received.
                        rds: cell === mmCell ? { background: rdsBackground } : null
                    };
                }),
                labels: [...panel.querySelectorAll('.vr-label')].map(el => textStyle(el)),
                logo: panel.querySelector('.vr-logo') ? contentBox(panel.querySelector('.vr-logo')) : null,
                metrics: metricsLayout,
                text,
                rtLines: text.rt ? Math.max(1, Math.floor((text.rt.bottom - text.rt.top) / text.rt.lineHeight + 0.01)) : 0,
                dim: Number.isFinite(dim) ? dim : 0.2,
                flag: flagSlot && flagsRow ? {
                    x: box(flagSlot).x,
                    slotWidth: box(flagSlot).w,
                    width: px(getComputedStyle(flagImg).width) || 20,
                    center: box(flagsRow).y + box(flagsRow).h / 2,
                    alpha: alphaOf(flagSlot)
                } : null,
                stereo: stereoCircles.length && circleStyle ? {
                    circles: stereoCircles,
                    forced: forcedCircles,
                    // Border widths are rounded to screen pixels, the variable isn't.
                    lineWidth: px(circleStyle.getPropertyValue('--vr-circle-line')) || px(circleStyle.borderTopWidth),
                    color: circleStyle.borderTopColor,
                    alpha: alphaOf(stereo)
                } : null
            };
        } finally {
            host.remove();
        }
    }

    // Theme shades are color-mix() results, which a canvas may not accept.
    function canvasDrawsColors(layout) {
        const ctx = document.createElement('canvas').getContext('2d');
        const colors = [];
        const collect = value => {
            if (!value || typeof value !== 'object') return;
            Object.entries(value).forEach(([key, item]) => {
                if (typeof item === 'string' && (key === 'color' || key === 'background' || key === 'borderColor')) colors.push(item);
                else collect(item);
            });
        };
        collect(layout);
        return colors.every(color => {
            ctx.fillStyle = '#000';
            ctx.fillStyle = color;
            const first = ctx.fillStyle;
            ctx.fillStyle = '#fff';
            ctx.fillStyle = color;
            return ctx.fillStyle === first;
        });
    }

    function fitCanvasText(ctx, text, maxWidth) {
        if (ctx.measureText(text).width <= maxWidth) return text;
        let end = text.length;
        while (end > 0 && ctx.measureText(`${text.slice(0, end)}\u{2026}`).width > maxWidth) end--;
        return `${text.slice(0, end)}\u{2026}`;
    }

    // Canvas has no tabular-nums.
    function tabularDigitWidth(ctx) {
        return Math.max(...[...'0123456789'].map(digit => ctx.measureText(digit).width));
    }

    function measureCanvasText(ctx, text, tabular) {
        if (!tabular) return ctx.measureText(text).width;
        const digit = tabularDigitWidth(ctx);
        return (String(text).match(/\d+|\D+/g) || [])
            .reduce((sum, part) => sum + (/\d/.test(part) ? part.length * digit : ctx.measureText(part).width), 0);
    }

    function fillCanvasText(ctx, text, x, y, tabular) {
        ctx.textAlign = 'left';
        if (!tabular) {
            ctx.fillText(text, x, y);
            return;
        }
        const digit = tabularDigitWidth(ctx);
        (String(text).match(/\d+|\D+/g) || []).forEach(part => {
            if (/\d/.test(part)) {
                ctx.textAlign = 'center';
                for (let i = 0; i < part.length; i++) ctx.fillText(part[i], x + digit * (i + 0.5), y);
                ctx.textAlign = 'left';
                x += part.length * digit;
            } else {
                ctx.fillText(part, x, y);
                x += ctx.measureText(part).width;
            }
        });
    }

    function setLayoutFont(ctx, style, alpha = 1) {
        ctx.font = style.font;
        ctx.fillStyle = style.color;
        ctx.globalAlpha = style.alpha * alpha;
        ctx.textAlign = 'left';
        if ('letterSpacing' in ctx) ctx.letterSpacing = style.letterSpacing;
    }

    function drawLayoutText(ctx, style, text, align = 'center', alpha = 1) {
        if (!style || !text) return;
        setLayoutFont(ctx, style, alpha);
        const shown = fitCanvasText(ctx, style.upper ? text.toUpperCase() : text, style.maxWidth);
        const x = align === 'left' ? style.left : style.center - measureCanvasText(ctx, shown, style.tabular) / 2;
        fillCanvasText(ctx, shown, x, style.baseline, style.tabular);
    }

    // runs: [[style, text]] drawn as one line.
    function drawLayoutRuns(ctx, line, runs, align = 'center') {
        if (!line) return 0;
        const parts = runs.filter(([style, text]) => style && text);
        const widths = parts.map(([style, text]) => {
            setLayoutFont(ctx, style);
            return measureCanvasText(ctx, text, style.tabular);
        });
        const total = widths.reduce((sum, width) => sum + width, 0);
        let x = align === 'right' ? line.right - total : line.center - total / 2;
        parts.forEach(([style, text], i) => {
            setLayoutFont(ctx, style);
            fillCanvasText(ctx, text, x, line.baseline, style.tabular);
            x += widths[i];
        });
        return total;
    }

    function canvasRoundRect(ctx, x, y, w, h, r) {
        ctx.beginPath();
        ctx.moveTo(x + r, y);
        ctx.arcTo(x + w, y, x + w, y + h, r);
        ctx.arcTo(x + w, y + h, x, y + h, r);
        ctx.arcTo(x, y + h, x, y, r);
        ctx.arcTo(x, y, x + w, y, r);
        ctx.closePath();
    }

    function drawRecordingVideoFrame(ctx, view, layout, flags, logos = new Map()) {
        const scale = ctx.canvas.height / layout.height;
        const width = ctx.canvas.width / scale;
        ctx.setTransform(scale, 0, 0, scale, 0, 0);
        ctx.globalAlpha = 1;
        ctx.textBaseline = 'alphabetic';
        ctx.fillStyle = layout.background;
        ctx.fillRect(0, 0, width, layout.height);

        const header = layout.header;
        ctx.fillStyle = header.background;
        ctx.fillRect(0, 0, width, header.h);
        ctx.fillStyle = header.borderColor;
        ctx.fillRect(0, header.h - header.border, width, header.border);
        // Right to left: listener count, timestamp, then the title gets what's left.
        const users = layout.users;
        let right = users.line ? users.line.right : width;
        if (view.users) {
            right -= drawLayoutRuns(ctx, users.line, [[users.icon, users.icon?.text], [users.line, ' '], [users.count, view.users]], 'right') + header.gap;
        }
        if (view.time && layout.time) {
            setLayoutFont(ctx, layout.time);
            right -= measureCanvasText(ctx, view.time, layout.time.tabular);
            fillCanvasText(ctx, view.time, right, layout.time.baseline, layout.time.tabular);
            right -= header.gap;
        }
        if (layout.title) drawLayoutText(ctx, { ...layout.title, maxWidth: right - layout.title.left }, view.title, 'left');

        ctx.globalAlpha = 1;
        layout.cells.forEach(cell => {
            const inset = cell.border / 2;
            const radius = Math.min(Math.max(0, cell.radius - inset), cell.w / 2, cell.h / 2);
            canvasRoundRect(ctx, cell.x + inset, cell.y + inset, cell.w - cell.border, cell.h - cell.border, radius);
            ctx.fillStyle = cell.rds && view.rds ? cell.rds.background : cell.background;
            ctx.fill();
            if (cell.border) {
                ctx.strokeStyle = cell.borderColor;
                ctx.lineWidth = cell.border;
                ctx.stroke();
            }
        });
        layout.labels.forEach(label => drawLayoutText(ctx, label, label?.text));

        // Already at its video size, so copied pixel for pixel.
        const logo = layout.logo ? logos.get(view.logo) : null;
        if (logo) {
            ctx.setTransform(1, 0, 0, 1, 0, 0);
            ctx.globalAlpha = 1;
            ctx.drawImage(logo.image, logo.x, logo.y);
            ctx.setTransform(scale, 0, 0, scale, 0, 0);
        }

        const t = layout.text;
        if (t.ps) {
            setLayoutFont(ctx, t.ps);
            const ps = String(view.ps || '').padEnd(8, ' ');
            const errors = String(view.psErrors || '').split(',');
            const charWidth = ctx.measureText('M').width;
            const left = t.ps.center - charWidth * ps.length / 2;
            for (let i = 0; i < ps.length; i++) {
                ctx.globalAlpha = t.ps.alpha * recordingCharOpacity(errors, i);
                ctx.fillText(ps[i], left + charWidth * i, t.ps.baseline);
            }
        }
        drawLayoutText(ctx, t.lps, view.lps);
        drawLayoutText(ctx, t.aci, view.aci);
        drawLayoutText(ctx, t.cci, view.cci);
        drawLayoutText(ctx, t.pty, view.pty);

        const dim = on => (on ? 1 : layout.dim);
        drawLayoutText(ctx, t.tp, t.tp?.text, 'left', dim(view.tp));
        drawLayoutText(ctx, t.ta, t.ta?.text, 'left', dim(view.ta));
        drawLayoutText(ctx, t.music, t.music?.text, 'left', dim(view.music));
        drawLayoutText(ctx, t.speech, t.speech?.text, 'left', dim(view.speech));
        const flag = flags.get(view.flagIso);
        if (flag && layout.flag) {
            const f = layout.flag;
            const height = flag.naturalWidth ? f.width * flag.naturalHeight / flag.naturalWidth : f.width * 0.75;
            ctx.globalAlpha = f.alpha;
            ctx.drawImage(flag, f.x + (f.slotWidth - f.width) / 2, f.center - height / 2, f.width, height);
        }
        const stereo = layout.stereo;
        if (stereo) {
            ctx.globalAlpha = stereo.alpha * dim(view.stereo);
            ctx.strokeStyle = stereo.color;
            ctx.lineWidth = stereo.lineWidth;
            ctx.beginPath();
            (view.stereoForced ? stereo.forced : stereo.circles).forEach(circle => {
                const radius = (circle.w - stereo.lineWidth) / 2;
                ctx.moveTo(circle.x + circle.w / 2 + radius, circle.y + circle.h / 2);
                ctx.arc(circle.x + circle.w / 2, circle.y + circle.h / 2, radius, 0, Math.PI * 2);
            });
            ctx.stroke();
        }

        drawLayoutText(ctx, t.pi, view.pi);
        drawLayoutText(ctx, t.regularPi, view.regularPi);
        drawLayoutText(ctx, t.freq, view.freq);
        drawLayoutText(ctx, t.tuner, view.tuner);
        drawLayoutText(ctx, t.peak, view.peak);
        drawLayoutRuns(ctx, t.sigLine, [
            [t.sigInt, view.signal.int],
            [t.sigDec, view.signal.dec],
            [t.sigLine, ' '],
            [t.sigUnit, view.signal.unit]
        ]);

        const rt = t.rt;
        if (rt) {
            setLayoutFont(ctx, rt);
            view.rt.slice(0, layout.rtLines).forEach((line, i) => {
                const y = rt.baseline + rt.lineHeight * i;
                const shown = fitCanvasText(ctx, line.text, rt.width);
                const end = shown === line.text ? line.text.length : shown.length - 1;
                const errorList = line.errors.split(',');
                let runStart = 0;
                while (runStart < end) {
                    const opacity = recordingCharOpacity(errorList, runStart);
                    let runEnd = runStart + 1;
                    while (runEnd < end && recordingCharOpacity(errorList, runEnd) === opacity) runEnd++;
                    ctx.globalAlpha = rt.alpha * opacity;
                    ctx.fillText(line.text.slice(runStart, runEnd), rt.left + ctx.measureText(line.text.slice(0, runStart)).width, y);
                    runStart = runEnd;
                }
                if (end < line.text.length) {
                    ctx.globalAlpha = rt.alpha;
                    ctx.fillText('\u{2026}', rt.left + ctx.measureText(line.text.slice(0, end)).width, y);
                }
            });
        }

        const tx = view.tx;
        if (tx) {
            drawLayoutText(ctx, t.txName, tx.name);
            drawLayoutRuns(ctx, t.txCityLine, [[t.txCity, tx.city], [t.txCityLine, ' '], [t.txItu, `[${tx.itu}]`]]);
            const sep = t.txSep?.text || '\u{2022}';
            drawLayoutRuns(ctx, t.txMetaLine, [
                [t.txPower, tx.power], [t.txMetaLine, ' '], [t.txSep, sep], [t.txMetaLine, ' '],
                [t.txDist, tx.dist], [t.txMetaLine, ' '], [t.txSep, sep], [t.txMetaLine, ' '], [t.txAzi, tx.azi]
            ]);
        }
        if (layout.metrics && view.mm) drawMetricsPanel(ctx, view, layout.metrics, flags);
        ctx.globalAlpha = 1;
    }

    // ---- Start-up ----

    // plugins.js loads after plugin scripts.
    function addButton(attempt = 0) {
        if (typeof addIconToPluginPanel !== 'function') {
            if (attempt < 100) setTimeout(() => addButton(attempt + 1), 100);
            else console.error(`[${pluginName}] addIconToPluginPanel not found after 10 seconds.`);
            return;
        }
        addIconToPluginPanel(BUTTON_ID, 'Video', 'solid', 'video', '');
        const style = document.createElement('style');
        style.textContent = BUTTON_CSS;
        document.head.appendChild(style);
        const bind = (tries = 0) => {
            const button = document.getElementById(BUTTON_ID);
            if (!button) {
                if (tries < 50) setTimeout(() => bind(tries + 1), 100);
                return;
            }
            // Replaced by our own tooltip.
            if (typeof $ === 'function') $(button).off('mouseenter mouseleave focusin focusout');
            button.addEventListener('click', () => {
                hideTooltip();
                onButtonClick();
            });
            button.addEventListener('mouseenter', () => {
                if (window.matchMedia('(hover: hover)').matches) showTooltip(button);
            });
            button.addEventListener('mouseleave', hideTooltip);
            button.addEventListener('contextmenu', event => {
                event.preventDefault();
                hideTooltip();
                openMenu(event.clientX, event.clientY);
            });
            startPreRoll();
        };
        bind();
    }

    addButton();

    if (window.location.pathname === '/setup') {
        // Function for update notification in /setup
        function checkUpdate(e,n,t,o){if(e&&"/setup"!==location.pathname)return;let i="undefined"!=typeof pluginVersion?pluginVersion:"undefined"!=typeof plugin_version?plugin_version:"undefined"!=typeof PLUGIN_VERSION?PLUGIN_VERSION:"Unknown";async function r(){try{let e=await fetch(o);if(!e.ok)throw new Error("["+n+"] update check HTTP error! status: "+e.status);let t=(await e.text()).split("\n"),r;if(t.length>2){let e=t.find(e=>e.includes("const pluginVersion =")||e.includes("const plugin_version =")||e.includes("const PLUGIN_VERSION ="));if(e){let n=e.match(/const\s+(?:pluginVersion|plugin_version|PLUGIN_VERSION)\s*=\s*['"]([^'"]+)['"]/);n&&(r=n[1])}}return r||(r=/^\d/.test(t[0].trim())?t[0].trim():"Unknown"),r}catch(e){return console.error("["+n+"] error fetching file:",e),null}}r().then(e=>{e&&e!==i&&(console.log("["+n+"] There is a new version of this plugin available"),function(e,n,t,o){if("/setup"===location.pathname){let i=document.getElementById("plugin-settings");if(i){let r=i.textContent.trim(),l=`<a href="${o}" target="_blank">[${t}] Update available: ${e} --> ${n}</a><br>`;i.innerHTML="No plugin settings are available."===r?l:i.innerHTML+" "+l}let a=document.querySelector(".wrapper-outer #navigation .sidenav-content .fa-puzzle-piece")||document.querySelector(".wrapper-outer .sidenav-content")||document.querySelector(".sidenav-content"),d=document.createElement("span");d.style.cssText="display:block;width:12px;height:12px;border-radius:50%;background:#FE0830;margin-left:82px;margin-top:-12px",a.appendChild(d)}}(i,e,n,t))})}CHECK_FOR_UPDATES&&checkUpdate(pluginSetupOnlyNotify,pluginName,pluginHomepageUrl,pluginUpdateUrl);
    }
})();
