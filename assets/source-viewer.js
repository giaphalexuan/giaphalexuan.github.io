const MIN_ZOOM = 50;
const MAX_ZOOM = 400;
const ZOOM_STEP = 25;
const KEYBOARD_PAN_STEP = 80;

const controllers = new Set();

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function createIcon(paths) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", "18");
  svg.setAttribute("height", "18");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");

  for (const pathData of paths) {
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", pathData);
    svg.append(path);
  }

  return svg;
}

function createControl(label, iconPaths, className = "icon-button") {
  const button = document.createElement("button");
  button.type = "button";
  button.className = className;
  button.setAttribute("aria-label", label);
  button.title = label;
  button.append(createIcon(iconPaths));
  return button;
}

function replaceIcon(button, paths) {
  button.querySelector("svg")?.replaceWith(createIcon(paths));
}

function isEnglishViewer(toolbar) {
  return toolbar.querySelector(".source-pages button")?.textContent?.trim().startsWith("Page");
}

function labelsFor(toolbar) {
  if (isEnglishViewer(toolbar)) {
    return {
      controls: "Page view controls",
      zoomOut: "Zoom out",
      zoomIn: "Zoom in",
      fit: "Fit page",
      enterFullscreen: "Enter fullscreen",
      exitFullscreen: "Exit fullscreen",
      viewport: "Interactive genealogy page. Drag to pan and pinch to zoom.",
    };
  }

  return {
    controls: "Điều khiển trang gia phả",
    zoomOut: "Thu nhỏ",
    zoomIn: "Phóng to",
    fit: "Vừa trang",
    enterFullscreen: "Mở toàn màn hình",
    exitFullscreen: "Thoát toàn màn hình",
    viewport: "Trang gia phả tương tác. Kéo để di chuyển và chụm hai ngón để thu phóng.",
  };
}

class SourceViewerController {
  constructor(scroller) {
    this.scroller = scroller;
    this.dialog = scroller.closest("dialog");
    this.toolbar = this.dialog?.querySelector(".source-toolbar");
    this.image = scroller.querySelector("img");
    this.originalZoomControls = this.toolbar?.querySelector(".zoom-actions");
    this.zoom = 100;
    this.pointers = new Map();
    this.dragState = null;
    this.pinchState = null;
    this.fallbackFullscreen = false;
    this.resizeFrame = 0;

    if (!this.dialog || !this.toolbar || !this.image || !this.originalZoomControls) {
      return;
    }

    this.labels = labelsFor(this.toolbar);
    this.createControls();
    this.bindEvents();
    this.prepareViewport();
    this.resetToFit();
    this.scroller.dataset.sourceViewerEnhanced = "true";
    controllers.add(this);
  }

  createControls() {
    this.controls = document.createElement("div");
    this.controls.className = "source-viewer-controls";
    this.controls.setAttribute("role", "group");
    this.controls.setAttribute("aria-label", this.labels.controls);

    this.zoomOutButton = createControl(this.labels.zoomOut, [
      "M11 19a8 8 0 1 1 0-16 8 8 0 0 1 0 16Z",
      "m21 21-4.35-4.35",
      "M8 11h6",
    ]);
    this.zoomInButton = createControl(this.labels.zoomIn, [
      "M11 19a8 8 0 1 1 0-16 8 8 0 0 1 0 16Z",
      "m21 21-4.35-4.35",
      "M11 8v6",
      "M8 11h6",
    ]);
    this.fitButton = createControl(
      this.labels.fit,
      ["M8 3H5a2 2 0 0 0-2 2v3", "M16 3h3a2 2 0 0 1 2 2v3", "M8 21H5a2 2 0 0 1-2-2v-3", "M16 21h3a2 2 0 0 0 2-2v-3"],
      "icon-button source-fit-button",
    );
    this.fullscreenButton = createControl(this.labels.enterFullscreen, [
      "M15 3h6v6",
      "M9 21H3v-6",
      "M21 15v6h-6",
      "M3 9V3h6",
    ]);
    this.zoomOutButton.setAttribute("aria-keyshortcuts", "-");
    this.zoomInButton.setAttribute("aria-keyshortcuts", "+");
    this.fitButton.setAttribute("aria-keyshortcuts", "0");
    this.fullscreenButton.setAttribute("aria-keyshortcuts", "F");

    this.zoomStatus = document.createElement("span");
    this.zoomStatus.className = "source-zoom-status";
    this.zoomStatus.setAttribute("aria-live", "polite");

    this.controls.append(
      this.zoomOutButton,
      this.zoomStatus,
      this.zoomInButton,
      this.fitButton,
      this.fullscreenButton,
    );
    this.originalZoomControls.hidden = true;
    this.originalZoomControls.after(this.controls);
  }

  bindEvents() {
    this.onZoomOut = () => this.setZoom(this.zoom - ZOOM_STEP);
    this.onZoomIn = () => this.setZoom(this.zoom + ZOOM_STEP);
    this.onFit = () => this.resetToFit();
    this.onFullscreen = () => this.toggleFullscreen();
    this.onPointerDown = (event) => this.handlePointerDown(event);
    this.onPointerMove = (event) => this.handlePointerMove(event);
    this.onPointerUp = (event) => this.handlePointerUp(event);
    this.onWheel = (event) => this.handleWheel(event);
    this.onKeyDown = (event) => this.handleKeyDown(event);
    this.onImageLoad = () => this.resetToFit();
    this.onFullscreenChange = () => this.handleFullscreenChange();
    this.onDocumentKeyDown = (event) => this.handleDocumentKeyDown(event);
    this.onResize = () => {
      cancelAnimationFrame(this.resizeFrame);
      this.resizeFrame = requestAnimationFrame(() => {
        const next = this.availableSize();
        const prev = this.fitBase?.available;
        if (prev && Math.abs(prev.width - next.width) < 1 && Math.abs(prev.height - next.height) < 1) {
          return;
        }
        if (this.zoom === 100) {
          this.resetToFit();
        }
      });
    };

    this.zoomOutButton.addEventListener("click", this.onZoomOut);
    this.zoomInButton.addEventListener("click", this.onZoomIn);
    this.fitButton.addEventListener("click", this.onFit);
    this.fullscreenButton.addEventListener("click", this.onFullscreen);
    this.scroller.addEventListener("pointerdown", this.onPointerDown);
    this.scroller.addEventListener("pointermove", this.onPointerMove);
    this.scroller.addEventListener("pointerup", this.onPointerUp);
    this.scroller.addEventListener("pointercancel", this.onPointerUp);
    this.scroller.addEventListener("wheel", this.onWheel, { passive: false });
    this.scroller.addEventListener("keydown", this.onKeyDown);
    this.image.addEventListener("load", this.onImageLoad);
    document.addEventListener("fullscreenchange", this.onFullscreenChange);
    document.addEventListener("keydown", this.onDocumentKeyDown, true);

    this.resizeObserver = new ResizeObserver(this.onResize);
    this.resizeObserver.observe(this.scroller, { box: "border-box" });
  }

  prepareViewport() {
    this.scroller.setAttribute("aria-label", this.labels.viewport);
    this.scroller.classList.add("source-panzoom-viewport");
    this.image.classList.add("source-panzoom-image");
    this.image.draggable = false;
    this.image.style.minWidth = "0";
    this.image.style.maxWidth = "none";
    this.image.style.userSelect = "none";
    this.updateControls();
  }

  viewportCenter() {
    const rect = this.scroller.getBoundingClientRect();
    return {
      clientX: rect.left + rect.width / 2,
      clientY: rect.top + rect.height / 2,
    };
  }

  availableSize() {
    // Measure from the border box so the result does not depend on whether
    // scrollbars are currently shown. Using clientWidth/clientHeight here made
    // the fit size feed back into scrollbar visibility and oscillate.
    const styles = getComputedStyle(this.scroller);
    const horizontalChrome =
      parseFloat(styles.paddingLeft) + parseFloat(styles.paddingRight) +
      parseFloat(styles.borderLeftWidth) + parseFloat(styles.borderRightWidth);
    const verticalChrome =
      parseFloat(styles.paddingTop) + parseFloat(styles.paddingBottom) +
      parseFloat(styles.borderTopWidth) + parseFloat(styles.borderBottomWidth);
    return {
      width: Math.max(1, this.scroller.offsetWidth - horizontalChrome),
      height: Math.max(1, this.scroller.offsetHeight - verticalChrome),
    };
  }

  imageChrome() {
    // The image is border-box with a 1px border: its CSS width includes the
    // border, so the border must be reserved when fitting or it overflows.
    const styles = getComputedStyle(this.image);
    return {
      x: parseFloat(styles.borderLeftWidth) + parseFloat(styles.borderRightWidth) +
        parseFloat(styles.paddingLeft) + parseFloat(styles.paddingRight),
      y: parseFloat(styles.borderTopWidth) + parseFloat(styles.borderBottomWidth) +
        parseFloat(styles.paddingTop) + parseFloat(styles.paddingBottom),
    };
  }

  fitDimensions() {
    const naturalWidth = this.image.naturalWidth || 1;
    const naturalHeight = this.image.naturalHeight || 1;
    const available = this.availableSize();
    const chrome = this.imageChrome();
    const scale = Math.min(
      Math.max(1, available.width - chrome.x) / naturalWidth,
      Math.max(1, available.height - chrome.y) / naturalHeight,
    );
    return {
      // Floor to whole pixels so sub-pixel rounding cannot create a 1px overflow.
      width: Math.floor(naturalWidth * scale),
      height: Math.floor(naturalHeight * scale),
      chrome,
      available,
    };
  }

  resetToFit() {
    this.zoom = 100;
    this.setFitMode(true);
    this.fitBase = this.fitDimensions();
    this.applyZoom(100, null, true);
  }

  setZoom(nextZoom, focalPoint = this.viewportCenter()) {
    this.applyZoom(clamp(Math.round(nextZoom), MIN_ZOOM, MAX_ZOOM), focalPoint);
  }

  applyZoom(nextZoom, focalPoint, resetPosition = false) {
    const previousRect = this.image.getBoundingClientRect();
    const fit = this.fitBase || this.fitDimensions();
    const point = focalPoint || this.viewportCenter();
    const ratioX = previousRect.width
      ? clamp((point.clientX - previousRect.left) / previousRect.width, 0, 1)
      : 0.5;
    const ratioY = previousRect.height
      ? clamp((point.clientY - previousRect.top) / previousRect.height, 0, 1)
      : 0.5;

    this.zoom = clamp(nextZoom, MIN_ZOOM, MAX_ZOOM);
    this.setFitMode(this.zoom <= 100);
    const width = fit.width * (this.zoom / 100) + fit.chrome.x;
    const height = fit.height * (this.zoom / 100) + fit.chrome.y;
    const verticalGap = Math.max(0, (fit.available.height - height) / 2);

    this.image.style.width = `${width}px`;
    this.image.style.marginTop = `${verticalGap}px`;
    this.image.style.marginBottom = `${verticalGap}px`;

    requestAnimationFrame(() => {
      if (resetPosition) {
        this.scroller.scrollTo({ left: 0, top: 0 });
      } else {
        const nextRect = this.image.getBoundingClientRect();
        const deltaX = nextRect.left + ratioX * nextRect.width - point.clientX;
        const deltaY = nextRect.top + ratioY * nextRect.height - point.clientY;
        this.scroller.scrollBy({ left: deltaX, top: deltaY });
      }
      this.updateControls();
    });
  }

  setFitMode(enabled) {
    // At or below fit size nothing can overflow, so hide scrollbars entirely.
    this.scroller.classList.toggle("is-fit", enabled);
  }

  updateControls() {
    this.zoomStatus.textContent = `${Math.round(this.zoom)}%`;
    this.zoomOutButton.disabled = this.zoom <= MIN_ZOOM;
    this.zoomInButton.disabled = this.zoom >= MAX_ZOOM;
    this.fitButton.setAttribute("aria-pressed", String(this.zoom === 100));
    this.fitButton.classList.toggle("is-active", this.zoom === 100);

    const fullscreen = this.isFullscreen();
    const label = fullscreen ? this.labels.exitFullscreen : this.labels.enterFullscreen;
    this.fullscreenButton.setAttribute("aria-label", label);
    this.fullscreenButton.setAttribute("aria-pressed", String(fullscreen));
    this.fullscreenButton.title = label;
    this.fullscreenButton.classList.toggle("is-active", fullscreen);
    if (this.renderedFullscreen !== fullscreen) {
      replaceIcon(
        this.fullscreenButton,
        fullscreen
          ? ["M8 3v5H3", "M16 3v5h5", "M8 21v-5H3", "M16 21v-5h5"]
          : ["M15 3h6v6", "M9 21H3v-6", "M21 15v6h-6", "M3 9V3h6"],
      );
      this.renderedFullscreen = fullscreen;
    }
    this.dialog.classList.toggle("source-viewer-fullscreen", fullscreen);
  }

  handlePointerDown(event) {
    if (!event.isPrimary && event.pointerType === "mouse") {
      return;
    }
    if (event.pointerType === "mouse" && event.button !== 0) {
      return;
    }

    this.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    this.scroller.setPointerCapture(event.pointerId);
    this.scroller.classList.add("is-panning");

    if (this.pointers.size === 1) {
      this.dragState = {
        pointerId: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        scrollLeft: this.scroller.scrollLeft,
        scrollTop: this.scroller.scrollTop,
      };
    } else if (this.pointers.size === 2) {
      this.beginPinch();
    }
  }

  beginPinch() {
    const [first, second] = [...this.pointers.values()];
    this.pinchState = {
      distance: Math.hypot(second.x - first.x, second.y - first.y),
      zoom: this.zoom,
    };
    this.dragState = null;
  }

  handlePointerMove(event) {
    if (!this.pointers.has(event.pointerId)) {
      return;
    }

    this.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });

    if (this.pointers.size === 2 && this.pinchState) {
      event.preventDefault();
      const [first, second] = [...this.pointers.values()];
      const distance = Math.hypot(second.x - first.x, second.y - first.y);
      const midpoint = {
        clientX: (first.x + second.x) / 2,
        clientY: (first.y + second.y) / 2,
      };
      const nextZoom = this.pinchState.zoom * (distance / Math.max(1, this.pinchState.distance));
      this.setZoom(nextZoom, midpoint);
      return;
    }

    if (this.dragState?.pointerId === event.pointerId) {
      event.preventDefault();
      this.scroller.scrollLeft = this.dragState.scrollLeft - (event.clientX - this.dragState.x);
      this.scroller.scrollTop = this.dragState.scrollTop - (event.clientY - this.dragState.y);
    }
  }

  handlePointerUp(event) {
    this.pointers.delete(event.pointerId);
    if (this.scroller.hasPointerCapture(event.pointerId)) {
      this.scroller.releasePointerCapture(event.pointerId);
    }

    if (this.pointers.size === 0) {
      this.dragState = null;
      this.pinchState = null;
      this.scroller.classList.remove("is-panning");
      return;
    }

    if (this.pointers.size === 1) {
      const [pointerId, pointer] = [...this.pointers.entries()][0];
      this.dragState = {
        pointerId,
        x: pointer.x,
        y: pointer.y,
        scrollLeft: this.scroller.scrollLeft,
        scrollTop: this.scroller.scrollTop,
      };
      this.pinchState = null;
    }
  }

  handleWheel(event) {
    if (!event.ctrlKey && !event.metaKey) {
      return;
    }

    event.preventDefault();
    const factor = Math.exp(-event.deltaY * 0.002);
    this.setZoom(this.zoom * factor, {
      clientX: event.clientX,
      clientY: event.clientY,
    });
  }

  handleKeyDown(event) {
    const key = event.key.toLowerCase();
    if (key === "+" || key === "=") {
      event.preventDefault();
      this.setZoom(this.zoom + ZOOM_STEP);
    } else if (key === "-") {
      event.preventDefault();
      this.setZoom(this.zoom - ZOOM_STEP);
    } else if (key === "0") {
      event.preventDefault();
      this.resetToFit();
    } else if (key === "f") {
      event.preventDefault();
      this.toggleFullscreen();
    } else if (key === "arrowleft") {
      event.preventDefault();
      this.scroller.scrollBy({ left: -KEYBOARD_PAN_STEP, behavior: "smooth" });
    } else if (key === "arrowright") {
      event.preventDefault();
      this.scroller.scrollBy({ left: KEYBOARD_PAN_STEP, behavior: "smooth" });
    } else if (key === "arrowup") {
      event.preventDefault();
      this.scroller.scrollBy({ top: -KEYBOARD_PAN_STEP, behavior: "smooth" });
    } else if (key === "arrowdown") {
      event.preventDefault();
      this.scroller.scrollBy({ top: KEYBOARD_PAN_STEP, behavior: "smooth" });
    }
  }

  isFullscreen() {
    return document.fullscreenElement === this.dialog || this.fallbackFullscreen;
  }

  async toggleFullscreen() {
    if (document.fullscreenElement === this.dialog) {
      await document.exitFullscreen();
      return;
    }

    if (this.fallbackFullscreen) {
      this.exitFallbackFullscreen();
      return;
    }

    if (this.dialog.requestFullscreen) {
      try {
        await this.dialog.requestFullscreen();
        return;
      } catch {
        this.enterFallbackFullscreen();
        return;
      }
    }

    this.enterFallbackFullscreen();
  }

  enterFallbackFullscreen() {
    this.fallbackFullscreen = true;
    this.dialog.classList.add("source-fullscreen-fallback");
    document.documentElement.classList.add("source-fullscreen-lock");
    this.handleFullscreenChange();
  }

  exitFallbackFullscreen() {
    this.fallbackFullscreen = false;
    this.dialog.classList.remove("source-fullscreen-fallback");
    document.documentElement.classList.remove("source-fullscreen-lock");
    this.handleFullscreenChange();
  }

  handleFullscreenChange() {
    this.updateControls();
    requestAnimationFrame(() => {
      this.fitBase = this.fitDimensions();
      this.applyZoom(this.zoom, this.zoom === 100 ? null : this.viewportCenter(), this.zoom === 100);
    });
  }

  handleDocumentKeyDown(event) {
    if (event.key === "Escape" && this.fallbackFullscreen) {
      event.preventDefault();
      event.stopImmediatePropagation();
      this.exitFallbackFullscreen();
    }
  }

  dispose() {
    cancelAnimationFrame(this.resizeFrame);
    this.resizeObserver?.disconnect();
    document.removeEventListener("fullscreenchange", this.onFullscreenChange);
    document.removeEventListener("keydown", this.onDocumentKeyDown, true);
    document.documentElement.classList.remove("source-fullscreen-lock");
    controllers.delete(this);
  }
}

function enhanceSourceViewers(root = document) {
  const candidates = [];
  if (root instanceof Element && root.matches(".source-image-scroller")) {
    candidates.push(root);
  }
  candidates.push(...root.querySelectorAll?.(".source-image-scroller") || []);

  for (const scroller of candidates) {
    if (!scroller.dataset.sourceViewerEnhanced) {
      new SourceViewerController(scroller);
    }
  }

  for (const controller of controllers) {
    if (!controller.scroller.isConnected) {
      controller.dispose();
    }
  }
}

const observer = new MutationObserver((mutations) => {
  for (const mutation of mutations) {
    for (const node of mutation.addedNodes) {
      if (node instanceof Element) {
        enhanceSourceViewers(node);
      }
    }
  }
  enhanceSourceViewers();
});

observer.observe(document.body, { childList: true, subtree: true });
enhanceSourceViewers();
