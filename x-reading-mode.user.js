// ==UserScript==
// @name         X/Twitter 極簡閱讀模式
// @namespace    https://github.com/erisiss0/x-reading-mode
// @version      1.2.4
// @description  開啟 X 即進入置中單欄極簡閱讀模式，左／右／頂三側改為滑鼠靠邊自動滑出的懸浮抽屜，內頁支援左側空白區點擊返回（窄視窗自動回退懸浮按鈕），並抑制廣告與互動雜訊。
// @author       erisiss0
// @homepageURL  https://github.com/erisiss0/x-reading-mode
// @supportURL   https://github.com/erisiss0/x-reading-mode/issues
// @updateURL    https://raw.githubusercontent.com/erisiss0/x-reading-mode/main/x-reading-mode.user.js
// @downloadURL  https://raw.githubusercontent.com/erisiss0/x-reading-mode/main/x-reading-mode.user.js
// @icon         https://www.google.com/s2/favicons?sz=64&domain=x.com
// @match        https://x.com/*
// @match        https://twitter.com/*
// @noframes
// @run-at       document-start
// @grant        GM_addStyle
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_registerMenuCommand
// @grant        GM_unregisterMenuCommand
// @grant        unsafeWindow
// @license      MIT
// ==/UserScript==

((w, d) => {
  'use strict';

  const SCRIPT_KEY = 'tm_x_reading_mode';
  if (w[Symbol.for(SCRIPT_KEY)]) return;
  w[Symbol.for(SCRIPT_KEY)] = true;

  const pageWindow = typeof unsafeWindow !== 'undefined' && unsafeWindow ? unsafeWindow : w;
  const rootAbort = new AbortController();
  const { signal: rootSignal } = rootAbort;
  let routeAbort = new AbortController();

  // ==========================================================================
  // 1. Settings & Root State
  // ==========================================================================
  const DEFAULTS = Object.freeze({
    enabled: true,
    readingWidth: 960,
    fontScale: 1.05,
    backBtnY: 0,
    gutterBack: true,
  });
  const LIMITS = Object.freeze({
    readingWidth: [680, 1100],
    fontScale: [1.0, 1.25],
    backBtnY: [0, 100],
  });
  const EXEMPT_PREFIXES = ['/messages', '/settings', '/i/chat'];
  const EDGE_HOTZONE_SIDE_PX = 8;
  const EDGE_HOTZONE_TOP_PX = 14;
  const GUTTER_BUFFER_PX = 20;
  const GUTTER_MIN_WIDTH_PX = 48;

  const clampNum = (val, [min, max], def, digits = 0) => {
    const n = Number(val);
    if (!Number.isFinite(n)) return def;
    const clamped = Math.min(max, Math.max(min, n));
    return digits ? Math.round(clamped * 10 ** digits) / 10 ** digits : Math.round(clamped);
  };

  const readBool = (key, def) => {
    const raw = GM_getValue(key, def);
    return typeof raw === 'boolean' ? raw : def;
  };

  const settings = {
    enabled: readBool('enabled', DEFAULTS.enabled),
    readingWidth: clampNum(GM_getValue('readingWidth', DEFAULTS.readingWidth), LIMITS.readingWidth, DEFAULTS.readingWidth),
    fontScale: clampNum(GM_getValue('fontScale', DEFAULTS.fontScale), LIMITS.fontScale, DEFAULTS.fontScale, 2),
    backBtnY: clampNum(GM_getValue('backBtnY', DEFAULTS.backBtnY), LIMITS.backBtnY, DEFAULTS.backBtnY),
    gutterBack: readBool('gutterBack', DEFAULTS.gutterBack),
  };

  const saveSetting = (key, value) => {
    const clean = (key === 'enabled' || key === 'gutterBack')
      ? Boolean(value)
      : clampNum(value, LIMITS[key], DEFAULTS[key], key === 'fontScale' ? 2 : 0);
    settings[key] = clean;
    GM_setValue(key, clean);
  };

  const isExemptPath = () => {
    const p = location.pathname;
    return EXEMPT_PREFIXES.some(prefix => p === prefix || p.startsWith(`${prefix}/`));
  };
  const isHomePath = () => location.pathname === '/' || location.pathname === '/home';
  const isReadingActive = () => settings.enabled && !isExemptPath();

  const isGutterBackReady = () => {
    if (!isReadingActive() || !settings.gutterBack) return false;
    const vw = d.documentElement?.clientWidth || w.innerWidth || 0;
    const usableLeftGutter = (vw - settings.readingWidth) / 2 - EDGE_HOTZONE_SIDE_PX - GUTTER_BUFFER_PX;
    return usableLeftGutter >= GUTTER_MIN_WIDTH_PX;
  };

  const syncRootState = () => {
    const root = d.documentElement;
    if (!root) return;
    const setAttr = (k, v) => { if (root.getAttribute(k) !== v) root.setAttribute(k, v); };
    const setVar = (k, v) => { if (root.style.getPropertyValue(k) !== v) root.style.setProperty(k, v); };
    setAttr('data-tm-reading', isReadingActive() ? '1' : '0');
    setAttr('data-tm-home', isHomePath() ? '1' : '0');
    setAttr('data-tm-gutter-back', isGutterBackReady() ? '1' : '0');
    setVar('--tm-reading-width', `${settings.readingWidth}px`);
    setVar('--tm-font-scale', String(settings.fontScale));
    setVar('--tm-back-y', String(settings.backBtnY));
  };

  syncRootState();

  // ==========================================================================
  // 2. Constants & Safe SVG Helper
  // ==========================================================================
  const LEFT_NAV_LABELS = new Set([
    '通話', '歷史記錄', '工作機會', '創作者工作室', '社群', '商業', 'Premium', '已認證組織', '營利', '廣告',
  ]);
  const LEFT_NAV_HREFS = ['/i/calls', '/i/history', '/i/jf/creators/studio', '/i/premium_sign_up'];
  const SUBSCRIBE_LABEL = '訂閱 Premium';
  const FOOTER_LABEL = '頁尾';
  const LIKES_LABEL = '喜歡的內容';
  const EXIT_READING_LABEL = '退出閱讀模式';
  const ENTER_READING_LABEL = '開啟閱讀模式';
  const BACK_LABEL = '返回';

  const CUSTOM_LIKES_ID = 'custom-likes-nav-item';
  const READING_TOGGLE_ID = 'tm-reading-toggle-nav-item';
  const FLOATING_BACK_ID = 'tm-floating-back-btn';
  const GUTTER_BACK_ID = 'tm-back-zone-left';
  const BACK_POS_POPOVER_ID = 'tm-back-pos-popover';
  const BACK_BTN_SIZE = 44;
  const BACK_BTN_MARGIN = 20;
  const DRAG_THRESHOLD_PX = 6;

  const EDGE_IDS = Object.freeze({ left: 'tm-edge-left', right: 'tm-edge-right', top: 'tm-edge-top' });
  const DRAWER_SELECTORS = Object.freeze({
    left: '[data-tm="left"]',
    right: '[data-tm="aside"], [data-tm="sidebar"]',
    top: '[data-tm="top"], [data-tm="top-sub"], [data-tm-new-posts="1"]',
  });
  const RESERVED_PATHS = new Set([
    '/home', '/explore', '/notifications', '/messages', '/i/grok', '/i/bookmarks',
    '/jobs', '/lists', '/communities', '/premium', '/search', '/bookmarks', '/settings',
  ]);
  const NEW_POSTS_PILL_RE = /^(?:(?:顯示|显示)\s*\d+\s*(?:則|则|篇|條|条)(?:新)?(?:貼文|帖子|推文)|查看新(?:貼文|帖子|推文)|Show\s+\d+\s+(?:new\s+)?(?:posts?|tweets?)|(?:See|View)\s+new\s+(?:posts?|tweets?)|\d+\s*件の(?:新しい)?(?:ポスト|ツイート)を表示|新しい(?:ポスト|ツイート)を表示)$/i;

  const ICONS = Object.freeze({
    heart: 'M17.06 3a5.7 5.7 0 0 1 4.81 3.16c.94 1.9.89 4.36-.54 6.98-1.42 2.61-4.2 5.4-8.83 8.09l-.5.29-.5-.3c-4.62-2.68-7.4-5.47-8.83-8.08S1.2 8.05 2.13 6.16a5.7 5.7 0 0 1 4.8-3.15c1.75-.09 3.56.6 5.07 2.15a6.6 6.6 0 0 1 5.06-2.15m-.1 2c-1.3-.06-2.86.55-4.15 2.3L12 8.4l-.81-1.1C9.9 5.55 8.35 4.94 7.04 5a3.7 3.7 0 0 0-3.12 2.05c-.6 1.2-.67 2.97.5 5.14 1.15 2.1 3.47 4.53 7.58 7 4.1-2.47 6.43-4.9 7.57-7 1.18-2.17 1.1-3.94.5-5.14A3.7 3.7 0 0 0 16.98 5',
    bookOpen: 'M12 6.042A8.967 8.967 0 0 0 6 3.75c-1.052 0-2.062.18-3 .512v14.25A8.987 8.987 0 0 1 6 18c2.305 0 4.408.867 6 2.292m0-14.25a8.966 8.966 0 0 1 6-2.292c1.052 0 2.062.18 3 .512v14.25A8.987 8.987 0 0 0 18 18a8.967 8.967 0 0 0-6 2.292m0-14.25v14.25',
    bookClosed: 'M6 3.75h12a1.5 1.5 0 0 1 1.5 1.5v13.5a1.5 1.5 0 0 1-1.5 1.5H6a1.5 1.5 0 0 1-1.5-1.5V5.25A1.5 1.5 0 0 1 6 3.75Zm0 1.5v13.5h12V5.25H6Zm2.25 3h7.5v1.5h-7.5v-1.5Zm0 3.75h5.25v1.5H8.25V12Z',
    arrowLeft: 'M10.5 19.5 3 12m0 0 7.5-7.5M3 12h18',
  });

  const createSvgIcon = (pathData, strokeMode = false) => {
    const NS = 'http://www.w3.org/2000/svg';
    const svg = d.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', '1em');
    svg.setAttribute('height', '1em');
    svg.setAttribute('aria-hidden', 'true');
    if (strokeMode) {
      svg.setAttribute('fill', 'none');
      svg.setAttribute('stroke', 'currentColor');
      svg.setAttribute('stroke-width', '1.8');
      svg.setAttribute('stroke-linecap', 'round');
      svg.setAttribute('stroke-linejoin', 'round');
    } else {
      svg.setAttribute('fill', 'currentColor');
    }
    const path = d.createElementNS(NS, 'path');
    path.setAttribute('d', pathData);
    svg.appendChild(path);
    return svg;
  };

  // ==========================================================================
  // 3. Single Static Stylesheet Injection (CSP-Safe)
  // ==========================================================================
  const CSS_TEXT = `
    /* Reading mode centered single-column layout */
    :root[data-tm-reading="1"] [data-tm="root"] {
      display: block !important;
      inline-size: 100% !important;
      max-inline-size: none !important;
      margin-inline: 0 !important;
      padding-inline: 0 !important;
    }
    :root[data-tm-reading="1"] [data-tm="content"],
    :root[data-tm-reading="1"] [data-tm="pwrap"],
    :root[data-tm-reading="1"] [data-tm="wide"] {
      display: block !important;
      flex: 1 1 auto !important;
      inline-size: 100% !important;
      max-inline-size: none !important;
      min-inline-size: 0 !important;
      margin-inline: 0 !important;
      padding-inline: 0 !important;
    }
    :root[data-tm-reading="1"] [data-tm-unlock] {
      max-inline-size: none !important;
      inline-size: 100% !important;
    }
    :root[data-tm-reading="1"] main,
    :root[data-tm-reading="1"] [data-tm="main"],
    :root[data-tm-reading="1"] [data-testid="primaryColumn"] {
      display: block !important;
      inline-size: min(var(--tm-reading-width, 960px), 100%) !important;
      max-inline-size: min(var(--tm-reading-width, 960px), 100%) !important;
      min-inline-size: 0 !important;
      margin-inline: auto !important;
      float: none !important;
      flex: none !important;
      --x-timeline-max-width: min(var(--tm-reading-width, 960px), 100%) !important;
    }
    :root[data-tm-reading="1"] main [id^="urt:"],
    :root[data-tm-reading="1"] [data-tm="main"] [id^="urt:"] {
      inline-size: 100% !important;
      max-inline-size: none !important;
    }

    /* 3-way overlay drawers (keeps React nodes mounted) */
    :root[data-tm-reading="1"] [data-tm="left"],
    :root[data-tm-reading="1"] [data-tm="aside"],
    :root[data-tm-reading="1"] [data-tm="sidebar"],
    :root[data-tm-reading="1"] [data-tm="top"],
    :root[data-tm-reading="1"] [data-tm="top-sub"] {
      position: fixed !important;
      z-index: 900 !important;
      color-scheme: light dark;
      background-color: light-dark(rgb(255 255 255 / 0.96), rgb(16 20 26 / 0.96)) !important;
      backdrop-filter: blur(12px) !important;
      box-shadow: 0 12px 36px rgb(0 0 0 / 0.24) !important;
      opacity: 0 !important;
      visibility: hidden !important;
      pointer-events: none !important;
      transition: translate 180ms cubic-bezier(0.22, 1, 0.36, 1), opacity 160ms ease, visibility 160ms ease !important;
    }
    :root[data-tm-reading="1"] [data-tm="left"] {
      inset-block: 0 !important;
      inset-inline-start: 0 !important;
      inline-size: min(272px, 85vw) !important;
      max-inline-size: 272px !important;
      block-size: 100dvh !important;
      overflow-y: auto !important;
      overscroll-behavior: contain !important;
      border-inline-end: 1px solid light-dark(rgb(0 0 0 / 0.1), rgb(255 255 255 / 0.12)) !important;
      translate: -100% 0 !important;
    }
    :root[data-tm-reading="1"] [data-tm="aside"],
    :root[data-tm-reading="1"] [data-tm="sidebar"] {
      inset-block: 0 !important;
      inset-inline-end: 0 !important;
      inline-size: min(350px, 88vw) !important;
      max-inline-size: 350px !important;
      block-size: 100dvh !important;
      overflow-y: auto !important;
      overscroll-behavior: contain !important;
      border-inline-start: 1px solid light-dark(rgb(0 0 0 / 0.1), rgb(255 255 255 / 0.12)) !important;
      translate: 100% 0 !important;
    }
    :root[data-tm-reading="1"] [data-tm="top"] {
      inset-block-start: 0 !important;
      inset-inline: 0 !important;
      inline-size: min(var(--tm-reading-width, 960px), 100%) !important;
      max-inline-size: min(var(--tm-reading-width, 960px), 100%) !important;
      margin-inline: auto !important;
      border-block-end: 1px solid light-dark(rgb(0 0 0 / 0.1), rgb(255 255 255 / 0.12)) !important;
      border-end-start-radius: 12px !important;
      border-end-end-radius: 12px !important;
      translate: 0 -100% !important;
    }
    :root[data-tm-reading="1"][data-tm-has-top-sub="1"] [data-tm="top"] {
      border-end-start-radius: 0 !important;
      border-end-end-radius: 0 !important;
      box-shadow: none !important;
    }
    :root[data-tm-reading="1"] [data-tm="top-sub"] {
      inset-block-start: var(--tm-top-height, 0px) !important;
      inset-inline: 0 !important;
      inline-size: min(var(--tm-reading-width, 960px), 100%) !important;
      max-inline-size: min(var(--tm-reading-width, 960px), 100%) !important;
      margin-inline: auto !important;
      border-block-end: 1px solid light-dark(rgb(0 0 0 / 0.1), rgb(255 255 255 / 0.12)) !important;
      border-end-start-radius: 12px !important;
      border-end-end-radius: 12px !important;
      translate: 0 calc(-100% - var(--tm-top-height, 0px)) !important;
    }
    :root[data-tm-reading="1"][data-tm-drawer-left="open"] [data-tm="left"],
    :root[data-tm-reading="1"][data-tm-drawer-right="open"] [data-tm="aside"],
    :root[data-tm-reading="1"][data-tm-drawer-right="open"] [data-tm="sidebar"],
    :root[data-tm-reading="1"][data-tm-drawer-top="open"] [data-tm="top"],
    :root[data-tm-reading="1"][data-tm-drawer-top="open"] [data-tm="top-sub"] {
      translate: 0 0 !important;
      opacity: 1 !important;
      visibility: visible !important;
      pointer-events: auto !important;
    }

    /* Invisible edge hotzones */
    .tm-edge-hotzone { position: fixed; z-index: 890; background: transparent; display: none; }
    :root[data-tm-reading="1"] .tm-edge-hotzone { display: block; }
    #${EDGE_IDS.left}  { inset-block: 0; inset-inline-start: 0; inline-size: ${EDGE_HOTZONE_SIDE_PX}px; }
    #${EDGE_IDS.right} { inset-block: 0; inset-inline-end: 0; inline-size: ${EDGE_HOTZONE_SIDE_PX}px; }
    #${EDGE_IDS.top}   { inset-block-start: 0; inset-inline: 0; margin-inline: auto; inline-size: min(var(--tm-reading-width, 960px), 100%); block-size: ${EDGE_HOTZONE_TOP_PX}px; }

    /* Left blank gutter click-to-back zone (between left hotzone and reading column buffer) */
    #${GUTTER_BACK_ID} {
      position: fixed;
      inset-block: 0;
      inset-inline-start: ${EDGE_HOTZONE_SIDE_PX}px;
      inline-size: max(0px, calc((100% - var(--tm-reading-width, 960px)) / 2 - ${EDGE_HOTZONE_SIDE_PX + GUTTER_BUFFER_PX}px));
      z-index: 870;
      display: none;
      align-items: center;
      justify-content: center;
      background: transparent;
      color-scheme: light dark;
      cursor: pointer;
      user-select: none;
      pointer-events: none;
      transition: background-color 180ms ease;
    }
    #${GUTTER_BACK_ID}::before {
      content: "";
      position: absolute;
      inset: 0;
      background: linear-gradient(
        to right,
        light-dark(rgb(15 20 25 / 0.05), rgb(255 255 255 / 0.055)),
        transparent 88%
      );
      opacity: 0;
      pointer-events: none;
      transition: opacity 180ms ease;
    }
    #${GUTTER_BACK_ID} .tm-gutter-hint {
      position: relative;
      display: grid;
      place-items: center;
      inline-size: 40px;
      block-size: 40px;
      border-radius: 9999px;
      border: 1px solid light-dark(rgb(0 0 0 / 0.09), rgb(255 255 255 / 0.14));
      color: light-dark(rgb(15 20 25 / 0.72), rgb(231 233 234 / 0.78));
      background-color: light-dark(rgb(255 255 255 / 0.72), rgb(22 27 34 / 0.72));
      backdrop-filter: blur(8px);
      font-size: 18px;
      opacity: 0;
      translate: 6px 0;
      pointer-events: none;
      transition: opacity 160ms ease, translate 180ms cubic-bezier(0.22, 1, 0.36, 1), scale 120ms ease;
    }
    :root[data-tm-reading="1"][data-tm-can-back="1"][data-tm-gutter-back="1"] #${GUTTER_BACK_ID} {
      display: flex;
      pointer-events: auto;
    }
    :root[data-tm-reading="1"][data-tm-can-back="1"][data-tm-gutter-back="1"] #${GUTTER_BACK_ID}:hover::before {
      opacity: 1;
    }
    :root[data-tm-reading="1"][data-tm-can-back="1"][data-tm-gutter-back="1"] #${GUTTER_BACK_ID}:hover .tm-gutter-hint {
      opacity: 0.85;
      translate: 0 0;
    }
    :root[data-tm-reading="1"][data-tm-can-back="1"][data-tm-gutter-back="1"] #${GUTTER_BACK_ID}:active .tm-gutter-hint {
      scale: 0.92;
    }
    :root[data-tm-drawer-left="open"] #${GUTTER_BACK_ID},
    :root[data-tm-drawer-right="open"] #${GUTTER_BACK_ID},
    :root[data-tm-drawer-top="open"] #${GUTTER_BACK_ID},
    :root:has(:fullscreen) #${GUTTER_BACK_ID},
    :root:has(#layers :is([role="dialog"], [data-testid="swipe-to-dismiss"]), [data-base-ui-portal] [role="dialog"]) #${GUTTER_BACK_ID} {
      display: none !important;
      pointer-events: none !important;
    }

    /* Floating back button (fallback when gutter-back is disabled or viewport is narrow) */
    #${FLOATING_BACK_ID} {
      position: fixed;
      inset-block-end: clamp(${BACK_BTN_MARGIN}px, calc(${BACK_BTN_MARGIN}px + (100dvh - ${BACK_BTN_MARGIN * 2 + BACK_BTN_SIZE}px) * var(--tm-back-y, 0) / 100), max(${BACK_BTN_MARGIN}px, calc(100dvh - ${BACK_BTN_MARGIN + BACK_BTN_SIZE}px)));
      inset-inline-start: ${BACK_BTN_MARGIN}px;
      z-index: 880;
      display: grid;
      place-items: center;
      inline-size: ${BACK_BTN_SIZE}px;
      block-size: ${BACK_BTN_SIZE}px;
      padding: 0;
      border-radius: 9999px;
      border: 1px solid light-dark(rgb(0 0 0 / 0.12), rgb(255 255 255 / 0.16));
      color-scheme: light dark;
      color: light-dark(#0f1419, #e7e9ea);
      background-color: light-dark(rgb(255 255 255 / 0.85), rgb(22 27 34 / 0.85));
      backdrop-filter: blur(12px);
      box-shadow: 0 4px 16px rgb(0 0 0 / 0.18);
      font-size: 20px;
      cursor: pointer;
      touch-action: none;
      user-select: none;
      opacity: 0;
      visibility: hidden;
      pointer-events: none;
      scale: 0.92;
      transition: opacity 160ms ease, scale 160ms cubic-bezier(0.22, 1, 0.36, 1),
        background-color 160ms ease, box-shadow 160ms ease, visibility 160ms ease;
    }
    #${FLOATING_BACK_ID}[data-tm-dragging="1"] {
      cursor: grabbing !important;
      opacity: 1 !important;
      scale: 1.06 !important;
      background-color: light-dark(rgb(255 255 255 / 0.98), rgb(32 39 49 / 0.98)) !important;
      box-shadow: 0 8px 24px rgb(0 0 0 / 0.3) !important;
      transition: none !important;
    }
    :root[data-tm-reading="1"][data-tm-can-back="1"][data-tm-gutter-back="0"] #${FLOATING_BACK_ID} {
      opacity: 0.45;
      visibility: visible;
      pointer-events: auto;
      scale: 1;
    }
    :root[data-tm-reading="1"][data-tm-can-back="1"][data-tm-gutter-back="0"] #${FLOATING_BACK_ID}:is(:hover, :focus-visible) {
      opacity: 1;
      scale: 1.06;
      background-color: light-dark(rgb(255 255 255 / 0.98), rgb(32 39 49 / 0.98));
      box-shadow: 0 6px 20px rgb(0 0 0 / 0.26);
      outline: none;
    }
    :root[data-tm-reading="1"][data-tm-can-back="1"][data-tm-gutter-back="0"] #${FLOATING_BACK_ID}:active {
      scale: 0.96;
    }
    :root[data-tm-drawer-left="open"] #${FLOATING_BACK_ID},
    :root[data-tm-drawer-top="open"] #${FLOATING_BACK_ID},
    :root:has(:fullscreen) #${FLOATING_BACK_ID},
    :root:has(#layers [role="dialog"], [data-base-ui-portal] [role="dialog"]) #${FLOATING_BACK_ID} {
      opacity: 0 !important;
      visibility: hidden !important;
      pointer-events: none !important;
    }
    :root[data-tm-back-preview="1"] #${FLOATING_BACK_ID} {
      opacity: 1 !important;
      visibility: visible !important;
      pointer-events: auto !important;
      scale: 1 !important;
    }

    /* Native popover slider for floating back button height */
    #${BACK_POS_POPOVER_ID} {
      position: fixed;
      inset-inline-start: ${BACK_BTN_MARGIN + BACK_BTN_SIZE + 20}px;
      inset-block-start: 50%;
      translate: 0 -50%;
      margin: 0;
      inline-size: min(288px, calc(100vw - ${BACK_BTN_MARGIN * 2 + BACK_BTN_SIZE + 20}px));
      padding: 16px 18px;
      border-radius: 16px;
      border: 1px solid light-dark(rgb(0 0 0 / 0.12), rgb(255 255 255 / 0.16));
      color-scheme: light dark;
      color: light-dark(#0f1419, #e7e9ea);
      background-color: light-dark(rgb(255 255 255 / 0.94), rgb(22 27 34 / 0.94));
      backdrop-filter: blur(16px);
      box-shadow: 0 12px 36px rgb(0 0 0 / 0.28);
      font-family: system-ui, -apple-system, "Segoe UI", sans-serif;
      font-size: 13px;
      line-height: 1.4;
      overscroll-behavior: contain;
      opacity: 1;
      transition: opacity 150ms ease, scale 150ms cubic-bezier(0.22, 1, 0.36, 1), overlay 150ms allow-discrete, display 150ms allow-discrete;
    }
    @starting-style {
      #${BACK_POS_POPOVER_ID}:popover-open {
        opacity: 0;
        scale: 0.96;
      }
    }
    #${BACK_POS_POPOVER_ID} .tm-pos-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      margin-block-end: 12px;
      font-weight: 600;
      font-size: 14px;
    }
    #${BACK_POS_POPOVER_ID} .tm-pos-value {
      font-variant-numeric: tabular-nums;
      color: light-dark(#1d9bf0, #58b8ff);
      font-weight: 600;
    }
    #${BACK_POS_POPOVER_ID} .tm-pos-range {
      inline-size: 100%;
      margin: 4px 0 6px;
      accent-color: #1d9bf0;
      cursor: pointer;
    }
    #${BACK_POS_POPOVER_ID} .tm-pos-ticks {
      display: flex;
      justify-content: space-between;
      font-size: 11px;
      color: light-dark(#536471, #8b98a5);
      margin-block-end: 12px;
    }
    #${BACK_POS_POPOVER_ID} .tm-pos-hint {
      margin: 0 0 12px;
      font-size: 12px;
      color: light-dark(#536471, #8b98a5);
    }
    #${BACK_POS_POPOVER_ID} .tm-pos-actions {
      display: flex;
      justify-content: flex-end;
      gap: 8px;
    }
    #${BACK_POS_POPOVER_ID} .tm-pos-btn {
      padding: 6px 12px;
      border-radius: 9999px;
      border: 1px solid light-dark(rgb(0 0 0 / 0.14), rgb(255 255 255 / 0.18));
      background: transparent;
      color: inherit;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
    }
    #${BACK_POS_POPOVER_ID} .tm-pos-btn:hover {
      background-color: light-dark(rgb(0 0 0 / 0.06), rgb(255 255 255 / 0.08));
    }
    #${BACK_POS_POPOVER_ID} .tm-pos-btn-primary {
      border-color: transparent;
      background-color: light-dark(#0f1419, #eff3f4);
      color: light-dark(#ffffff, #0f1419);
    }
    #${BACK_POS_POPOVER_ID} .tm-pos-btn-primary:hover {
      opacity: 0.9;
    }

    /* Virtual-list stability & native CSS ad collapsing */
    :root ul > li[data-index],
    :root[data-reduce-motion="true"] [data-testid="cellInnerDiv"] {
      transition: none !important;
    }
    li[data-index]:has([class*="data-ad-disclosure"]),
    [data-testid="cellInnerDiv"]:has([data-testid="placementTracking"]) {
      block-size: 1px !important;
      min-block-size: 0 !important;
      max-block-size: 1px !important;
      overflow: clip !important;
      opacity: 0 !important;
      visibility: hidden !important;
      pointer-events: none !important;
    }
    html, body, main, [data-tm="main"], [id^="urt:"] { overflow-anchor: none !important; }

    /* Noise suppression */
    [data-slot="xds-dock-window"],
    [data-testid="chat-drawer-root"],
    [data-testid="GrokDrawer"],
    [data-testid="HoverCard"],
    [data-base-ui-portal] [role="presentation"]:not(:has([role="menu"], [role="dialog"], [role="listbox"])):has(
      a[href*="/following"], a[href*="/followers"], a[href*="/verified_followers"], a[href*="/followers_you_follow"], [class*="--avatar-ring"]
    ),
    aside [aria-label="${SUBSCRIBE_LABEL}"],
    [data-testid="sidebarColumn"] [aria-label="${SUBSCRIBE_LABEL}"],
    nav[aria-label="${FOOTER_LABEL}"],
    aside a[href="/i/premium_sign_up"],
    [data-testid="sidebarColumn"] a[href="/i/premium_sign_up"],
    [data-testid="super-upsell-UpsellCardRenderProperties"],
    [data-slot="xds-callout"]:has(a[href="/i/premium_sign_up"]),
    aside div:has(> [data-slot="xds-callout"] a[href="/i/premium_sign_up"]),
    [data-testid="sidebarColumn"] div:has(> [data-slot="xds-callout"] a[href="/i/premium_sign_up"]),
    ${LEFT_NAV_HREFS.map(h => `nav a[href="${h}"]`).join(',\n    ')},
    [data-tm-hidden="1"] {
      display: none !important;
      pointer-events: none !important;
    }

    /* Tweet action bar hover (never match video/fullscreen ancestors or descendants) */
    :root[data-tm-reading="1"] :fullscreen {
      pointer-events: auto !important;
    }
    :root[data-tm-reading="1"] article div[role="group"]:not(:has(video, :fullscreen), :fullscreen *) {
      opacity: 0 !important;
      pointer-events: none !important;
      transition: opacity 150ms ease !important;
    }
    :root[data-tm-reading="1"] article:hover div[role="group"]:not(:has(video, :fullscreen), :fullscreen *),
    :root[data-tm-reading="1"] article:focus-within div[role="group"]:not(:has(video, :fullscreen), :fullscreen *) {
      opacity: 1 !important;
      pointer-events: auto !important;
    }
    :root[data-tm-reading="1"] article a[href$="/analytics"],
    :root[data-tm-reading="1"] article button[aria-label*="Grok"],
    :root[data-tm-reading="1"] article [data-testid="grokImgGen"],
    :root[data-tm-reading="1"] article a[href*="/i/grok"] {
      display: none !important;
    }
    :root[data-tm-reading="1"] article [data-testid="tweetText"],
    :root[data-tm-reading="1"] article div[lang]:not([data-testid="User-Name"]),
    :root[data-tm-reading="1"] article p[lang] {
      font-size: calc(15px * var(--tm-font-scale, 1.05)) !important;
      line-height: 1.5 !important;
    }
    :root[data-tm-reading="1"] article [data-testid="tweetText"] :is(span, a, div),
    :root[data-tm-reading="1"] article div[lang] :is(span, a),
    :root[data-tm-reading="1"] article p[lang] :is(span, a) {
      font-size: inherit !important;
      line-height: inherit !important;
    }
    :root[data-tm-reading="1"][data-tm-home="1"] [data-tm-home-compose="1"] {
      display: none !important;
    }

    /* Tuck "Show N posts" pill into top drawer (hidden during reading, reveals with top drawer) */
    :root[data-tm-reading="1"] [data-tm-new-posts="1"] {
      position: fixed !important;
      inset-block-start: 0 !important;
      inset-inline-start: 50% !important;
      inset-inline-end: auto !important;
      inset-block-end: auto !important;
      inline-size: fit-content !important;
      max-inline-size: min(var(--tm-reading-width, 960px), calc(100vw - 32px)) !important;
      margin: 0 !important;
      transform: none !important;
      translate: -50% -120% !important;
      opacity: 0 !important;
      visibility: hidden !important;
      pointer-events: none !important;
      z-index: 895 !important;
      transition: translate 180ms cubic-bezier(0.22, 1, 0.36, 1), opacity 160ms ease, visibility 160ms ease !important;
    }
    :root[data-tm-reading="1"][data-tm-drawer-top="open"] [data-tm-new-posts="1"] {
      translate: -50% calc(var(--tm-top-total-height, 0px) + 8px) !important;
      opacity: 1 !important;
      visibility: visible !important;
      pointer-events: auto !important;
    }
  `;

  if (typeof GM_addStyle === 'function') {
    GM_addStyle(CSS_TEXT);
  } else {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(CSS_TEXT);
    d.adoptedStyleSheets = [...d.adoptedStyleSheets, sheet];
  }

  // ==========================================================================
  // 4. Layout Detection & Tagging (Modern + Legacy X)
  // ==========================================================================
  const unlockChecked = new WeakMap();
  let navCooldownUntil = 0;

  const isInvalidTopTarget = (el, scope) => {
    if (!el || el === scope || el.contains(scope) || el.closest('article')) return true;
    // Never capture timeline / profile body / feed wrappers as the fixed top drawer
    if (el.querySelector('article, section, ul > li[data-index], [data-testid="cellInnerDiv"], [data-testid="UserDescription"]')) {
      return true;
    }
    return el.getBoundingClientRect().height > 260;
  };

  const findTopHeader = (main, primary) => {
    const scope = primary || main;
    if (!scope) return null;

    // Preserve already-tagged top bar (its CSS position becomes fixed, no longer sticky)
    const existing = scope.querySelector('[data-tm="top"]');
    if (existing && !isInvalidTopTarget(existing, scope)) return existing;

    const direct = scope.querySelector(':scope > div > header, :scope > div > div:first-child');
    if (direct && !isInvalidTopTarget(direct, scope)) {
      const pos = direct.style?.position || getComputedStyle(direct).position;
      if (direct.tagName === 'HEADER' || pos === 'sticky' || direct.querySelector('[role="tablist"], [data-testid="app-bar-back"]')) {
        return direct;
      }
    }

    for (const candidate of scope.querySelectorAll('header, [role="tablist"]')) {
      if (candidate.closest('article')) continue;
      let node = candidate.closest('header') || candidate;
      let foundSticky = false;
      while (node?.parentElement && node.parentElement !== scope) {
        const pos = node.style?.position || getComputedStyle(node).position;
        if (pos === 'sticky') {
          foundSticky = true;
          break;
        }
        if (node.parentElement.childElementCount > 1 && node.parentElement.parentElement === scope) break;
        node = node.parentElement;
      }
      if (!isInvalidTopTarget(node, scope) && (foundSticky || node.tagName === 'HEADER')) return node;
    }
    return null;
  };

  const findTopSubHeader = (main, primary, topEl) => {
    const scope = primary || main;
    if (!scope) return null;

    const existing = scope.querySelector('[data-tm="top-sub"]');
    if (existing && existing !== topEl && !topEl?.contains(existing) && !isInvalidTopTarget(existing, scope)) {
      return existing;
    }

    for (const tablist of scope.querySelectorAll('[role="tablist"]')) {
      if (tablist.closest('article') || topEl?.contains(tablist)) continue;
      let node = tablist;
      let foundSticky = false;
      while (node?.parentElement && node.parentElement !== scope) {
        const pos = node.style?.position || getComputedStyle(node).position;
        if (pos === 'sticky') {
          foundSticky = true;
          break;
        }
        if (node.parentElement.childElementCount > 1 && node.parentElement.parentElement === scope) break;
        node = node.parentElement;
      }
      if (foundSticky && node !== topEl && !topEl?.contains(node) && !isInvalidTopTarget(node, scope)) {
        return node;
      }
    }
    return null;
  };

  const findNativeBackButton = (topEl = d.querySelector('[data-tm="top"]')) => {
    if (!topEl) return null;
    const direct = topEl.querySelector(
      '[data-testid="app-bar-back"], button[aria-label="返回"], button[aria-label="Back"], button[aria-label="戻る"], a[aria-label="返回"], a[aria-label="Back"]'
    );
    if (direct) return direct;
    if (isHomePath()) return null;

    const topRect = topEl.getBoundingClientRect();
    for (const btn of topEl.querySelectorAll('button')) {
      if (btn.closest('[role="tablist"]') || btn.hasAttribute('aria-haspopup')) continue;
      const label = (btn.getAttribute('aria-label') || '').toLowerCase();
      if (/(設定|setting|更多|more|搜尋|search|關閉|close|篩選|filter|排序|sort)/.test(label)) continue;
      if (btn.textContent.trim() || !btn.querySelector('svg')) continue;
      const rect = btn.getBoundingClientRect();
      if (rect.width > 0 && rect.left - topRect.left < 80) return btn;
    }
    return null;
  };

  const syncBackButtonState = (topEl = d.querySelector('[data-tm="top"]')) => {
    const rootEl = d.documentElement;
    if (!rootEl) return;
    const canBack = isReadingActive() && Boolean(findNativeBackButton(topEl)) ? '1' : '0';
    if (rootEl.getAttribute('data-tm-can-back') !== canBack) {
      rootEl.setAttribute('data-tm-can-back', canBack);
    }
  };

  let suppressBackClick = false;
  let backPosSliderEl = null;
  let backPosValueEl = null;

  const syncBackPosUi = () => {
    if (backPosSliderEl) backPosSliderEl.value = String(settings.backBtnY);
    if (backPosValueEl) backPosValueEl.textContent = `${settings.backBtnY}%`;
  };

  const applyBackBtnY = (pct, persist = false) => {
    const clean = clampNum(pct, LIMITS.backBtnY, DEFAULTS.backBtnY);
    settings.backBtnY = clean;
    if (persist) GM_setValue('backBtnY', clean);
    d.documentElement?.style.setProperty('--tm-back-y', String(clean));
    syncBackPosUi();
    if (persist) registerMenus();
  };

  const triggerBackNavigation = () => {
    const prevHref = location.href;
    const fallbackBack = () => {
      if (pageWindow.history.length > 1) {
        pageWindow.history.back();
      } else {
        try {
          pageWindow.history.pushState({}, '', '/home');
          pageWindow.dispatchEvent(new (pageWindow.PopStateEvent || PopStateEvent)('popstate'));
        } catch {
          location.href = '/home';
        }
      }
    };

    const nativeBtn = findNativeBackButton();
    if (nativeBtn?.isConnected) {
      nativeBtn.click();
      setTimeout(() => {
        if (!rootSignal.aborted && location.href === prevHref) fallbackBack();
      }, 150);
      return;
    }
    fallbackBack();
  };

  const onFloatingBackClick = e => {
    e.preventDefault();
    e.stopPropagation();
    if (suppressBackClick) {
      suppressBackClick = false;
      return;
    }
    if (d.documentElement?.getAttribute('data-tm-back-preview') === '1'
      && d.documentElement?.getAttribute('data-tm-can-back') !== '1') {
      return;
    }
    triggerBackNavigation();
  };

  const mountLeftGutterBackZone = () => {
    let zone = d.getElementById(GUTTER_BACK_ID);
    if (!zone) {
      zone = d.createElement('div');
      zone.id = GUTTER_BACK_ID;
      zone.setAttribute('role', 'button');
      zone.setAttribute('tabindex', '-1');
      zone.setAttribute('aria-label', `${BACK_LABEL}（點擊左側空白區返回上一層）`);
      zone.setAttribute('title', `${BACK_LABEL}（點擊空白處返回）`);

      const hint = d.createElement('span');
      hint.className = 'tm-gutter-hint';
      hint.setAttribute('aria-hidden', 'true');
      hint.appendChild(createSvgIcon(ICONS.arrowLeft, true));
      zone.appendChild(hint);
      d.body.appendChild(zone);
    }

    // Track whether press started inside the gutter so text drag-selection from content never misfires,
    // while stale selections (e.g. after right-click "Search the web" & tab switch) never lock out back clicks.
    let pointerDownInZone = false;
    zone.addEventListener('pointerdown', e => {
      if (e.button !== 0) return;
      pointerDownInZone = true;
    }, { signal: rootSignal });

    zone.addEventListener('pointercancel', () => {
      pointerDownInZone = false;
    }, { signal: rootSignal });

    zone.addEventListener('click', e => {
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const fromZone = pointerDownInZone;
      pointerDownInZone = false;
      if (!fromZone) return;
      if (!isGutterBackReady() || d.documentElement?.getAttribute('data-tm-can-back') !== '1') return;
      if (hasVisiblePopup()) return;
      e.preventDefault();
      e.stopPropagation();
      w.getSelection?.()?.removeAllRanges();
      triggerBackNavigation();
    }, { signal: rootSignal });

    rootSignal.addEventListener('abort', () => zone.remove(), { once: true });
  };

  const mountFloatingBackButton = () => {
    let btn = d.getElementById(FLOATING_BACK_ID);
    if (!btn) {
      btn = d.createElement('button');
      btn.id = FLOATING_BACK_ID;
      btn.type = 'button';
      btn.setAttribute('aria-label', BACK_LABEL);
      btn.setAttribute('title', `${BACK_LABEL}（可上下拖曳調整高度）`);
      btn.appendChild(createSvgIcon(ICONS.arrowLeft, true));
      d.body.appendChild(btn);
    }

    let dragPointerId = null;
    let dragStartY = 0;
    let dragStartPct = settings.backBtnY;
    let isDragging = false;

    btn.addEventListener('pointerdown', e => {
      if (e.button !== 0) return;
      dragPointerId = e.pointerId;
      dragStartY = e.clientY;
      dragStartPct = settings.backBtnY;
      isDragging = false;
      try { btn.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    }, { signal: rootSignal });

    btn.addEventListener('pointermove', e => {
      if (e.pointerId !== dragPointerId) return;
      const dy = dragStartY - e.clientY;
      if (!isDragging && Math.abs(dy) >= DRAG_THRESHOLD_PX) {
        isDragging = true;
        btn.dataset.tmDragging = '1';
      }
      if (!isDragging) return;
      const travel = Math.max(1, w.innerHeight - BACK_BTN_MARGIN * 2 - BACK_BTN_SIZE);
      applyBackBtnY(dragStartPct + (dy / travel) * 100, false);
    }, { signal: rootSignal });

    const finishDrag = (e, commit) => {
      if (e.pointerId !== dragPointerId) return;
      try { btn.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
      dragPointerId = null;
      if (!isDragging) return;
      isDragging = false;
      delete btn.dataset.tmDragging;
      if (commit) {
        suppressBackClick = true;
        setTimeout(() => { suppressBackClick = false; }, 0);
        applyBackBtnY(settings.backBtnY, true);
      } else {
        applyBackBtnY(dragStartPct, false);
      }
    };

    btn.addEventListener('pointerup', e => finishDrag(e, true), { signal: rootSignal });
    btn.addEventListener('pointercancel', e => finishDrag(e, false), { signal: rootSignal });
    w.addEventListener('blur', () => {
      if (dragPointerId === null) return;
      dragPointerId = null;
      if (isDragging) {
        isDragging = false;
        delete btn.dataset.tmDragging;
        applyBackBtnY(dragStartPct, false);
      }
    }, { signal: rootSignal });
    btn.addEventListener('click', onFloatingBackClick, { signal: rootSignal });
    rootSignal.addEventListener('abort', () => btn.remove(), { once: true });
  };

  const ensureBackPosPopover = () => {
    let pop = d.getElementById(BACK_POS_POPOVER_ID);
    if (pop) return pop;
    if (!d.body) return null;

    pop = d.createElement('div');
    pop.id = BACK_POS_POPOVER_ID;
    pop.setAttribute('popover', 'auto');
    pop.setAttribute('role', 'region');
    pop.setAttribute('aria-label', '調整懸浮返回按鈕高度');

    const header = d.createElement('div');
    header.className = 'tm-pos-header';
    const title = d.createElement('span');
    title.textContent = '懸浮返回按鈕高度';
    const valEl = d.createElement('span');
    valEl.className = 'tm-pos-value';
    valEl.textContent = `${settings.backBtnY}%`;
    header.append(title, valEl);

    const slider = d.createElement('input');
    slider.className = 'tm-pos-range';
    slider.type = 'range';
    slider.min = String(LIMITS.backBtnY[0]);
    slider.max = String(LIMITS.backBtnY[1]);
    slider.step = '1';
    slider.value = String(settings.backBtnY);
    slider.setAttribute('aria-label', '返回按鈕垂直高度百分比');

    const ticks = d.createElement('div');
    ticks.className = 'tm-pos-ticks';
    ['底部 0%', '置中 50%', '頂部 100%'].forEach(txt => {
      const s = d.createElement('span');
      s.textContent = txt;
      ticks.appendChild(s);
    });

    const hint = d.createElement('p');
    hint.className = 'tm-pos-hint';
    hint.textContent = '橫座標固定於左側；僅於關閉空白區返回或窄視窗時顯示。';

    const actions = d.createElement('div');
    actions.className = 'tm-pos-actions';
    const resetBtn = d.createElement('button');
    resetBtn.type = 'button';
    resetBtn.className = 'tm-pos-btn';
    resetBtn.textContent = '重設預設 (0%)';
    const doneBtn = d.createElement('button');
    doneBtn.type = 'button';
    doneBtn.className = 'tm-pos-btn tm-pos-btn-primary';
    doneBtn.textContent = '完成';
    actions.append(resetBtn, doneBtn);

    pop.append(header, slider, ticks, hint, actions);
    d.body.appendChild(pop);

    backPosSliderEl = slider;
    backPosValueEl = valEl;

    // Isolate X single-key shortcuts while interacting with the slider popover
    const stopShortcut = e => { if (e.key !== 'Escape') e.stopPropagation(); };
    pop.addEventListener('keydown', stopShortcut, { signal: rootSignal });
    pop.addEventListener('keypress', stopShortcut, { signal: rootSignal });
    pop.addEventListener('keyup', stopShortcut, { signal: rootSignal });

    slider.addEventListener('input', () => applyBackBtnY(Number(slider.value), false), { signal: rootSignal });
    slider.addEventListener('change', () => applyBackBtnY(Number(slider.value), true), { signal: rootSignal });
    resetBtn.addEventListener('click', () => applyBackBtnY(DEFAULTS.backBtnY, true), { signal: rootSignal });
    doneBtn.addEventListener('click', () => pop.hidePopover?.(), { signal: rootSignal });

    pop.addEventListener('toggle', e => {
      const rootEl = d.documentElement;
      if (e.newState === 'open') {
        rootEl?.setAttribute('data-tm-back-preview', '1');
        syncBackPosUi();
        slider.focus({ preventScroll: true });
      } else {
        rootEl?.removeAttribute('data-tm-back-preview');
        applyBackBtnY(settings.backBtnY, true);
      }
    }, { signal: rootSignal });

    rootSignal.addEventListener('abort', () => pop.remove(), { once: true });
    return pop;
  };

  function openBackPositionPopover() {
    const pop = ensureBackPosPopover();
    if (!pop) return;
    if (typeof pop.showPopover === 'function') {
      if (pop.matches(':popover-open')) pop.hidePopover();
      else pop.showPopover();
    } else {
      promptSetting('backBtnY', '設定懸浮返回按鈕高度（0=底，100=頂）', '%');
    }
  }

  const syncTopMetrics = (topEl = d.querySelector('[data-tm="top"]'), topSubEl = d.querySelector('[data-tm="top-sub"]')) => {
    const rootEl = d.documentElement;
    if (!rootEl) return;
    const topH = topEl ? Math.round(topEl.getBoundingClientRect().height) : 0;
    const hVal = `${topH}px`;
    if (rootEl.style.getPropertyValue('--tm-top-height') !== hVal) {
      rootEl.style.setProperty('--tm-top-height', hVal);
    }
    const subH = topEl && topSubEl ? Math.round(topSubEl.getBoundingClientRect().height) : 0;
    const totalVal = `${topH + subH}px`;
    if (rootEl.style.getPropertyValue('--tm-top-total-height') !== totalVal) {
      rootEl.style.setProperty('--tm-top-total-height', totalVal);
    }
    const hasSub = topEl && topSubEl ? '1' : '0';
    if (rootEl.getAttribute('data-tm-has-top-sub') !== hasSub) {
      rootEl.setAttribute('data-tm-has-top-sub', hasSub);
    }
  };

  const findLayout = () => {
    const looksLikeLeftbar = el => Boolean(
      el && (el.matches('header') || el.querySelector('header, a[href="/home"], #sidebar-compose-post, [data-testid="SideNav_NewTweet_Button"]'))
    );
    const main = d.querySelector('main[role="main"], main');
    const primary = main?.querySelector('[data-testid="primaryColumn"]') || null;

    if (main && primary) {
      const root = main.parentElement;
      let left = d.querySelector('header[role="banner"], header');
      while (left?.parentElement && left.parentElement !== root) left = left.parentElement;
      if (left?.parentElement !== root) left = null;
      const top = findTopHeader(main, primary);
      return {
        legacy: true, main, left, root, primary,
        sidebar: d.querySelector('[data-testid="sidebarColumn"]'),
        top,
        topSub: findTopSubHeader(main, primary, top),
      };
    }

    if (main) {
      for (let el = main; el && el !== d.body && el.parentElement; el = el.parentElement) {
        const prev = el.previousElementSibling;
        if (prev && !prev.contains(main) && looksLikeLeftbar(prev)) {
          const aside = Array.from(el.children).find(c =>
            c !== main && !c.contains(main) && (c.tagName === 'ASIDE' || c.querySelector('aside, [data-testid="sidebarColumn"]'))
          ) || null;
          const top = findTopHeader(main, null);
          return {
            legacy: false, main, content: el, left: prev, root: el.parentElement, aside,
            top,
            topSub: findTopSubHeader(main, null, top),
          };
        }
      }
    }

    const compose = d.getElementById('sidebar-compose-post') || d.querySelector('[data-testid="SideNav_NewTweet_Button"]');
    const left = compose?.closest('header, .hidden') || compose?.parentElement;
    if (left?.parentElement && left.nextElementSibling) {
      const content = left.nextElementSibling;
      const foundMain = content.querySelector(':scope > main, main');
      const top = findTopHeader(foundMain, null);
      return {
        legacy: false, main: foundMain, content, left, root: left.parentElement,
        aside: content.querySelector(':scope > aside'),
        top,
        topSub: findTopSubHeader(foundMain, null, top),
      };
    }
    return null;
  };

  const unlockTree = root => {
    if (!root || root.closest?.('article')) return;
    const walker = d.createTreeWalker(root, NodeFilter.SHOW_ELEMENT, {
      acceptNode: n => (n.tagName === 'ARTICLE' ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
    });
    for (let n = walker.currentNode; n; n = walker.nextNode()) {
      if (n.tagName !== 'DIV' && n.tagName !== 'SECTION') continue;
      if (n.hasAttribute('data-tm')) {
        n.removeAttribute('data-tm-unlock');
        continue;
      }
      const inlineMw = n.style?.maxWidth || '';
      const sig = `${typeof n.className === 'string' ? n.className : ''}|${inlineMw}`;
      if (unlockChecked.get(n) === sig) continue;
      unlockChecked.set(n, sig);

      const mw = /px$/.test(inlineMw) ? inlineMw : getComputedStyle(n).maxWidth;
      const v = /px$/.test(mw) ? parseFloat(mw) : 0;
      if (v >= 500 && v <= 1000) n.setAttribute('data-tm-unlock', '');
    }
  };

  const markHomeCompose = () => {
    const existing = d.querySelectorAll('[data-tm-home-compose="1"]');
    if (!isHomePath() || !isReadingActive()) {
      existing.forEach(el => el.removeAttribute('data-tm-home-compose'));
      return;
    }
    const scope = d.querySelector('[data-testid="primaryColumn"], [data-tm="main"], main');
    if (!scope) return;

    const wanted = new Set();
    const editors = scope.querySelectorAll(
      '[data-testid="tweetTextarea_0"], [data-testid="tweetTextarea_0RichTextInputContainer"], [role="textbox"][contenteditable="true"]'
    );
    for (const editor of editors) {
      if (editor.closest('article, [role="dialog"], [data-testid="reply"], [data-tm="left"], [data-tm="aside"], [data-tm="sidebar"]')) continue;
      let box = editor;
      while (box.parentElement && box.parentElement !== scope) {
        if (box.parentElement.querySelector('ul > li[data-index], [data-testid="cellInnerDiv"], article, [role="tablist"], header')) break;
        box = box.parentElement;
      }
      if (box !== scope && !box.querySelector('article, ul > li[data-index]')) wanted.add(box);
    }
    wanted.forEach(el => el.setAttribute('data-tm-home-compose', '1'));
    existing.forEach(el => { if (!wanted.has(el)) el.removeAttribute('data-tm-home-compose'); });
  };

  const markNewPostsPill = () => {
    const existing = d.querySelectorAll('[data-tm-new-posts="1"]');
    if (!isReadingActive()) {
      existing.forEach(el => el.removeAttribute('data-tm-new-posts'));
      return;
    }
    const scope = d.querySelector('[data-testid="primaryColumn"], [data-tm="main"], main');
    if (!scope) {
      existing.forEach(el => el.removeAttribute('data-tm-new-posts'));
      return;
    }

    const wanted = new Set();
    const candidates = scope.querySelectorAll('button, [role="button"]');
    for (const btn of candidates) {
      if (btn.closest('article, [role="dialog"], [data-tm="left"], [data-tm="aside"], [data-tm="sidebar"], [data-tm="top"], [data-tm="top-sub"]')) continue;
      const text = (btn.textContent || btn.getAttribute('aria-label') || '').trim().replace(/\s+/g, ' ');
      if (!text || text.length > 48 || !NEW_POSTS_PILL_RE.test(text)) continue;

      let target = btn;
      let positioned = btn.getAttribute('data-tm-new-posts') === '1' ? btn : null;
      for (let node = btn.parentElement; node && node !== scope; node = node.parentElement) {
        if (node.querySelector('article, section, [role="tablist"], ul > li[data-index], [data-testid="cellInnerDiv"], header')) break;
        if (node.getBoundingClientRect().height > 140) break;
        if (node.getAttribute('data-tm-new-posts') === '1') {
          positioned = node;
          break;
        }
        const pos = node.style?.position || getComputedStyle(node).position;
        if (pos === 'fixed' || pos === 'sticky' || pos === 'absolute') {
          positioned = node;
        }
      }
      if (positioned) target = positioned;
      wanted.add(target);
      break;
    }

    wanted.forEach(el => {
      if (el.getAttribute('data-tm-new-posts') !== '1') el.setAttribute('data-tm-new-posts', '1');
    });
    existing.forEach(el => {
      if (!wanted.has(el)) el.removeAttribute('data-tm-new-posts');
    });
  };

  const markLayout = () => {
    const found = findLayout();
    if (!found) {
      syncBackButtonState(null);
      return;
    }

    const wanted = new Map();
    const add = (el, name) => { if (el) wanted.set(el, name); };
    add(found.left, 'left');
    add(found.root, 'root');
    add(found.content, 'content');
    add(found.main, 'main');
    add(found.aside, 'aside');
    add(found.top, 'top');
    add(found.topSub, 'top-sub');

    if (found.legacy && found.primary) {
      const { primary, sidebar, main } = found;
      let lca = null;
      if (sidebar) {
        for (let el = primary.parentElement; el && el !== main.parentElement; el = el.parentElement) {
          if (el.contains(sidebar)) { lca = el; break; }
        }
      }
      for (let el = primary.parentElement; el && el !== main; el = el.parentElement) {
        add(el, lca && el.parentElement === lca ? 'pwrap' : 'wide');
      }
      if (sidebar) {
        let s = sidebar;
        while (lca && s.parentElement !== lca) s = s.parentElement;
        add(s, 'sidebar');
      }
    }

    wanted.forEach((name, el) => {
      if (el.getAttribute('data-tm') !== name) el.setAttribute('data-tm', name);
      el.removeAttribute('data-tm-unlock');
    });
    if (performance.now() >= navCooldownUntil) {
      d.querySelectorAll('[data-tm]').forEach(el => {
        if (wanted.get(el) !== el.getAttribute('data-tm')) el.removeAttribute('data-tm');
      });
    }
    syncTopMetrics(found.top, found.topSub);
    syncBackButtonState(found.top);
    if (found.legacy && found.primary && isReadingActive()) unlockTree(found.primary);
    markHomeCompose();
    markNewPostsPill();
  };

  // ==========================================================================
  // 5. Left Nav Label Filtering & Custom Buttons
  // ==========================================================================
  const isSidebarNav = nav => Boolean(nav?.querySelector(':scope > a[href="/home"]'));

  const hideTextMatchedNoise = () => {
    d.querySelectorAll('nav > a[href]').forEach(link => {
      if (link.id === CUSTOM_LIKES_ID || link.id === READING_TOGGLE_ID || !isSidebarNav(link.parentElement)) return;
      const label = (link.getAttribute('aria-label') || link.textContent || '').trim();
      if (LEFT_NAV_LABELS.has(label) && link.dataset.tmHidden !== '1') link.dataset.tmHidden = '1';
    });

    d.querySelectorAll('aside h2, [data-testid="sidebarColumn"] h2').forEach(h2 => {
      if (h2.textContent.trim() !== SUBSCRIBE_LABEL) return;
      const aside = h2.closest('aside, [data-testid="sidebarColumn"]');
      let node = h2.parentElement;
      if (!node || node === aside) return;
      while (node.parentElement && node.parentElement !== aside && node.parentElement.children.length === 1) {
        node = node.parentElement;
      }
      if (node.textContent.length <= 300 && node.dataset.tmHidden !== '1') node.dataset.tmHidden = '1';
    });
  };

  const findSidebarNav = () => {
    const compose = d.getElementById('sidebar-compose-post');
    const nav = compose?.closest('header, aside, .sticky')?.querySelector('nav');
    return isSidebarNav(nav) ? nav : (d.querySelector('nav > a[href="/home"]')?.parentElement || null);
  };

  const findProfileLink = nav => {
    const byTestId = nav.querySelector(':scope > a[data-testid="AppTabBar_Profile_Link"]');
    if (byTestId) return byTestId;
    const links = Array.from(nav.children).filter(
      el => el.tagName === 'A' && el.id !== CUSTOM_LIKES_ID && el.id !== READING_TOGGLE_ID
    );
    const handle = (nav.closest('header, aside') || d).querySelector('img[alt^="@"]')?.getAttribute('alt')?.slice(1);
    return (handle && links.find(a => a.getAttribute('href') === `/${handle}`))
      || links.find(a => /^\/[A-Za-z0-9_]{1,15}$/.test(a.getAttribute('href') || '') && !RESERVED_PATHS.has((a.getAttribute('href') || '').toLowerCase()))
      || null;
  };

  const findLabelEl = btn => {
    const modern = btn.querySelector('span.text-headline2');
    if (modern) return modern;
    for (const el of btn.querySelectorAll('span, div')) {
      if (!el.children.length && el.textContent.trim()) return el;
    }
    return null;
  };

  const setNavIcon = (btn, pathData, strokeMode) => {
    const icon = createSvgIcon(pathData, strokeMode);
    const iconBox = btn.querySelector('span[aria-hidden="true"] > span');
    if (iconBox) {
      const wrap = d.createElement('span');
      wrap.className = 'col-start-1 row-start-1 flex';
      wrap.appendChild(icon);
      iconBox.replaceChildren(wrap);
      return;
    }
    const svgs = btn.querySelectorAll('svg');
    if (svgs.length) {
      icon.removeAttribute('width');
      icon.removeAttribute('height');
      const cls = svgs[0].getAttribute('class');
      if (cls) icon.setAttribute('class', cls);
      svgs[0].replaceWith(icon);
      svgs.forEach((el, i) => { if (i > 0) el.remove(); });
      return;
    }
    btn.querySelectorAll('img').forEach(img => img.remove());
    btn.prepend(icon);
  };

  const updateNavBtn = (btn, text, href) => {
    const label = findLabelEl(btn);
    if (label && label.textContent !== text) label.textContent = text;
    if (btn.getAttribute('aria-label') !== text) {
      btn.setAttribute('aria-label', text);
      btn.setAttribute('title', text);
    }
    if (href) {
      if (btn.getAttribute('href') !== href) btn.setAttribute('href', href);
    } else if (btn.hasAttribute('href')) {
      btn.removeAttribute('href');
    }
  };

  const makeNavClone = (profileLink, id, pathData, strokeMode, text, href) => {
    const btn = profileLink.cloneNode(true);
    btn.id = id;
    btn.querySelectorAll('[id]').forEach(el => el.removeAttribute('id'));
    ['aria-current', 'data-status', 'data-testid'].forEach(a => btn.removeAttribute(a));
    btn.classList.remove('active');
    setNavIcon(btn, pathData, strokeMode);
    const label = findLabelEl(btn);
    if (label) {
      label.classList.remove('font-bold');
      for (let el = label; el && el !== btn; el = el.parentElement) {
        if (el.style?.fontWeight) el.style.fontWeight = '';
      }
    }
    updateNavBtn(btn, text, href);
    return btn;
  };

  const onLikesClick = e => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const href = e.currentTarget.getAttribute('href');
    if (!href?.startsWith('/')) return;
    e.preventDefault();
    if (location.pathname === href) return;
    try {
      pageWindow.history.pushState({}, '', href);
      pageWindow.dispatchEvent(new (pageWindow.PopStateEvent || PopStateEvent)('popstate'));
    } catch {
      location.href = href;
    }
  };

  const onToggleClick = e => {
    e.preventDefault();
    e.stopPropagation();
    toggleReadingMode();
  };

  const syncCustomNavButtons = () => {
    const nav = findSidebarNav();
    const profileLink = nav && findProfileLink(nav);
    const likesEl = d.getElementById(CUSTOM_LIKES_ID);
    const toggleEl = d.getElementById(READING_TOGGLE_ID);

    if (!profileLink) {
      likesEl?.remove();
      toggleEl?.remove();
      return;
    }

    const profileHref = profileLink.getAttribute('href') || '';
    if (/^\/[A-Za-z0-9_]{1,15}$/.test(profileHref)) {
      const likesHref = `${profileHref}/likes`;
      if (likesEl?.isConnected) {
        updateNavBtn(likesEl, LIKES_LABEL, likesHref);
        if (likesEl.nextElementSibling !== profileLink) profileLink.parentNode.insertBefore(likesEl, profileLink);
      } else {
        likesEl?.remove();
        const btn = makeNavClone(profileLink, CUSTOM_LIKES_ID, ICONS.heart, false, LIKES_LABEL, likesHref);
        btn.addEventListener('click', onLikesClick, { signal: rootSignal });
        profileLink.parentNode.insertBefore(btn, profileLink);
      }
    } else {
      likesEl?.remove();
    }

    const label = settings.enabled ? EXIT_READING_LABEL : ENTER_READING_LABEL;
    const iconPath = settings.enabled ? ICONS.bookOpen : ICONS.bookClosed;
    const state = settings.enabled ? 'on' : 'off';
    if (toggleEl?.isConnected) {
      updateNavBtn(toggleEl, label, null);
      if (toggleEl.dataset.tmState !== state) {
        toggleEl.dataset.tmState = state;
        setNavIcon(toggleEl, iconPath, settings.enabled);
      }
      if (profileLink.nextElementSibling !== toggleEl) {
        profileLink.parentNode.insertBefore(toggleEl, profileLink.nextElementSibling);
      }
    } else {
      toggleEl?.remove();
      const btn = makeNavClone(profileLink, READING_TOGGLE_ID, iconPath, settings.enabled, label, null);
      btn.setAttribute('role', 'button');
      btn.setAttribute('tabindex', '0');
      btn.dataset.tmState = state;
      btn.addEventListener('click', onToggleClick, { signal: rootSignal });
      btn.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') onToggleClick(e); }, { signal: rootSignal });
      profileLink.parentNode.insertBefore(btn, profileLink.nextElementSibling);
    }
  };

  // ==========================================================================
  // 6. 3-Way Edge Drawer Controller
  // ==========================================================================
  const OPEN_DELAY_MS = Object.freeze({ left: 300, right: 300, top: 150 });
  const CLOSE_DELAY_MS = 250;

  const hasVisiblePopup = () => {
    const nodes = d.querySelectorAll(
      '[data-base-ui-portal] :is([role="menu"], [role="listbox"], [role="dialog"], [data-testid="typeaheadDropdown"]), #layers :is([role="menu"], [role="listbox"], [role="dialog"], [data-testid="typeaheadDropdown"], [data-testid="swipe-to-dismiss"])'
    );
    for (const node of nodes) {
      if (node.closest('[data-testid="HoverCard"]')) continue;
      const r = node.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) continue;
      const cs = getComputedStyle(node);
      if (cs.visibility !== 'hidden' && cs.display !== 'none' && cs.opacity !== '0' && cs.pointerEvents !== 'none') {
        return true;
      }
    }
    return false;
  };

  const createDrawer = side => {
    const attr = `data-tm-drawer-${side}`;
    let isOpen = false;
    let inZone = false;
    let inDrawer = false;
    let openTimer = 0;
    let closeTimer = 0;
    let boundEls = new Set();

    const getEls = () => Array.from(d.querySelectorAll(DRAWER_SELECTORS[side]));
    const containsTarget = target => Boolean(target && getEls().some(el => el === target || el.contains(target)));
    const clearTimers = () => { clearTimeout(openTimer); clearTimeout(closeTimer); openTimer = closeTimer = 0; };
    const isLocked = () => {
      const els = getEls();
      return Boolean(els.length && (els.some(el => el.matches(':focus-within')) || hasVisiblePopup()));
    };

    const close = () => {
      clearTimers();
      inZone = inDrawer = isOpen = false;
      d.documentElement?.removeAttribute(attr);
    };

    const scheduleOpen = () => {
      if (!isReadingActive() || !getEls().length || isOpen || openTimer) return;
      clearTimeout(closeTimer);
      closeTimer = 0;
      openTimer = setTimeout(() => {
        openTimer = 0;
        if (!isReadingActive() || !inZone || !getEls().length) return;
        if (side === 'top') syncTopMetrics();
        isOpen = true;
        d.documentElement?.setAttribute(attr, 'open');
      }, OPEN_DELAY_MS[side]);
    };

    const scheduleClose = () => {
      clearTimeout(openTimer);
      openTimer = 0;
      if (!isOpen || closeTimer || inZone || inDrawer || isLocked()) return;
      closeTimer = setTimeout(() => {
        closeTimer = 0;
        if (!inZone && !inDrawer && !isLocked()) close();
      }, CLOSE_DELAY_MS);
    };

    const bind = () => {
      const els = getEls();
      const sig = routeAbort.signal;
      for (const el of els) {
        if (boundEls.has(el)) continue;
        boundEls.add(el);
        el.addEventListener('pointerenter', () => { inDrawer = true; clearTimeout(closeTimer); closeTimer = 0; }, { signal: sig });
        el.addEventListener('pointerleave', e => {
          if (containsTarget(e.relatedTarget)) return;
          inDrawer = false;
          scheduleClose();
        }, { signal: sig });
        el.addEventListener('focusin', () => { if (isOpen) { clearTimeout(closeTimer); closeTimer = 0; } }, { signal: sig });
        el.addEventListener('focusout', () => queueMicrotask(scheduleClose), { signal: sig });
      }
    };

    const mountHotzone = () => {
      let zone = d.getElementById(EDGE_IDS[side]);
      if (!zone) {
        zone = d.createElement('div');
        zone.id = EDGE_IDS[side];
        zone.className = 'tm-edge-hotzone';
        zone.setAttribute('aria-hidden', 'true');
        d.body.appendChild(zone);
      }
      zone.addEventListener('pointerenter', () => { inZone = true; scheduleOpen(); }, { signal: rootSignal });
      zone.addEventListener('pointerleave', e => {
        inZone = false;
        if (containsTarget(e.relatedTarget)) {
          inDrawer = true;
          clearTimeout(closeTimer);
          closeTimer = 0;
          return;
        }
        scheduleClose();
      }, { signal: rootSignal });
    };

    const recheck = () => {
      if (!isOpen) return;
      if (!isReadingActive() || !getEls().length) close();
      else scheduleClose();
    };

    return { mountHotzone, bind, recheck, close, reset: () => { boundEls = new Set(); } };
  };

  const drawers = [createDrawer('left'), createDrawer('right'), createDrawer('top')];
  const closeAllDrawers = () => drawers.forEach(dr => dr.close());

  // ==========================================================================
  // 7. Throttled Sync Pipeline & SPA Router
  // ==========================================================================
  let syncTimer = 0;
  let isScrolling = false;
  let scrollIdleTimer = 0;

  const syncAll = () => {
    syncRootState();
    markLayout();
    drawers.forEach(dr => dr.bind());
    syncCustomNavButtons();
    hideTextMatchedNoise();
    drawers.forEach(dr => dr.recheck());
  };

  const scheduleSync = (delayMs = isScrolling ? 180 : 90) => {
    if (syncTimer) return;
    syncTimer = setTimeout(() => {
      syncTimer = 0;
      requestAnimationFrame(syncAll);
    }, delayMs);
  };

  const initSpaAndScroll = () => {
    const onScrollEnd = () => {
      isScrolling = false;
      clearTimeout(scrollIdleTimer);
      scheduleSync(16);
    };
    w.addEventListener('scroll', () => {
      isScrolling = true;
      clearTimeout(scrollIdleTimer);
      scrollIdleTimer = setTimeout(onScrollEnd, 160);
    }, { passive: true, signal: rootSignal });
    w.addEventListener('scrollend', onScrollEnd, { passive: true, signal: rootSignal });
    w.addEventListener('resize', () => syncRootState(), { passive: true, signal: rootSignal });
    w.addEventListener('blur', closeAllDrawers, { signal: rootSignal });
    d.addEventListener('visibilitychange', () => {
      if (d.visibilityState === 'hidden') {
        closeAllDrawers();
      } else {
        closeAllDrawers();
        scheduleSync(0);
      }
    }, { signal: rootSignal });

    let lastPath = location.pathname;
    let settleTimer = 0;
    const onRouteChange = () => {
      if (location.pathname === lastPath) return;
      lastPath = location.pathname;
      navCooldownUntil = performance.now() + 350;
      closeAllDrawers();
      routeAbort.abort();
      routeAbort = new AbortController();
      drawers.forEach(dr => dr.reset());
      syncRootState();
      markLayout();
      drawers.forEach(dr => dr.bind());
      scheduleSync(60);
      clearTimeout(settleTimer);
      settleTimer = setTimeout(() => scheduleSync(0), 380);
    };

    rootSignal.addEventListener('abort', () => {
      clearTimeout(syncTimer);
      clearTimeout(scrollIdleTimer);
      clearTimeout(settleTimer);
    }, { once: true });

    const nav = pageWindow.navigation || w.navigation;
    if (nav?.addEventListener) nav.addEventListener('currententrychange', onRouteChange, { signal: rootSignal });
    w.addEventListener('popstate', onRouteChange, { signal: rootSignal });
  };

  // ==========================================================================
  // 8. Tampermonkey Menu
  // ==========================================================================
  let menuIds = [];

  function toggleReadingMode() {
    saveSetting('enabled', !settings.enabled);
    if (!settings.enabled) closeAllDrawers();
    syncAll();
    registerMenus();
  }

  function toggleGutterBack() {
    saveSetting('gutterBack', !settings.gutterBack);
    syncRootState();
    registerMenus();
  }

  function promptSetting(key, title, unit = '') {
    const [min, max] = LIMITS[key];
    const raw = w.prompt(`${title}（${min}–${max}${unit}，預設 ${DEFAULTS[key]}）：`, String(settings[key]));
    if (raw === null || !Number.isFinite(Number(raw.trim()))) return;
    saveSetting(key, Number(raw.trim()));
    syncRootState();
    registerMenus();
  }

  function registerMenus() {
    if (typeof GM_unregisterMenuCommand === 'function') menuIds.forEach(GM_unregisterMenuCommand);
    menuIds = [
      GM_registerMenuCommand(`${settings.enabled ? '✓' : '○'} 閱讀模式（目前：${settings.enabled ? '開啟' : '關閉'}）`, toggleReadingMode),
      GM_registerMenuCommand(`${settings.gutterBack ? '✓' : '○'} 左側空白點擊返回（目前：${settings.gutterBack ? '開啟' : '關閉'}）`, toggleGutterBack),
      GM_registerMenuCommand(`↔ 閱讀欄寬度：${settings.readingWidth}px`, () => promptSetting('readingWidth', '設定閱讀欄寬度', ' px')),
      GM_registerMenuCommand(`Aa 推文字級倍率：${settings.fontScale}`, () => promptSetting('fontScale', '設定推文字級倍率')),
      GM_registerMenuCommand(`↕ 返回按鈕高度：${settings.backBtnY}%`, openBackPositionPopover),
      GM_registerMenuCommand('↺ 重設預設值', () => {
        Object.entries(DEFAULTS).forEach(([k, v]) => saveSetting(k, v));
        syncBackPosUi();
        syncAll();
        registerMenus();
      }),
    ];
  }

  // ==========================================================================
  // 9. Bootstrap
  // ==========================================================================
  const bootstrap = () => {
    registerMenus();
    initSpaAndScroll();

    const start = () => {
      drawers.forEach(dr => dr.mountHotzone());
      mountLeftGutterBackZone();
      mountFloatingBackButton();
      const obs = new MutationObserver(() => scheduleSync());
      obs.observe(d.body, { childList: true, subtree: true });
      rootSignal.addEventListener('abort', () => {
        obs.disconnect();
        routeAbort.abort();
        closeAllDrawers();
      }, { once: true });
      syncAll();
    };

    if (d.body) start();
    else d.addEventListener('DOMContentLoaded', start, { once: true, signal: rootSignal });
  };

  bootstrap();
})(window, document);
