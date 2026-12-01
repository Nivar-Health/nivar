/**
 * Shared singleton Google Maps JavaScript API loader, strict TS interfaces
 * (zero `@types/google.maps` dependency), auth-failure hook, Nivar calm
 * healthcare map styling, and a lightweight HTML `OverlayView` helper.
 */

export const GOOGLE_MAPS_BROWSER_KEY = (process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY || "").trim();

const GOOGLE_MAPS_SCRIPT_BASE = "https://maps.googleapis.com/maps/api/js";
const LOAD_TIMEOUT_MS = 10_000;
const READY_POLL_MS = 50;

// ---------------------------------------------------------------------------
// Strict TypeScript interfaces for the Google Maps JS API surface we use
// ---------------------------------------------------------------------------

export interface GoogleMapsLatLngLiteral {
  lat: number;
  lng: number;
}

export interface GoogleMapsPadding {
  top?: number;
  right?: number;
  bottom?: number;
  left?: number;
}

export interface GoogleMapsLatLng {
  lat(): number;
  lng(): number;
  toJSON(): GoogleMapsLatLngLiteral;
}

export interface GoogleMapsLatLngBounds {
  extend(point: GoogleMapsLatLng | GoogleMapsLatLngLiteral): GoogleMapsLatLngBounds;
  contains(latLng: GoogleMapsLatLng | GoogleMapsLatLngLiteral): boolean;
  getNorthEast(): GoogleMapsLatLng;
  getSouthWest(): GoogleMapsLatLng;
  getCenter(): GoogleMapsLatLng;
  isEmpty(): boolean;
}

export interface GoogleMapsPoint {
  x: number;
  y: number;
}

export interface GoogleMapsSize {
  width: number;
  height: number;
}

export interface GoogleMapsMapTypeStyle {
  elementType?: string;
  featureType?: string;
  stylers: Array<Record<string, string | number | boolean>>;
}

export interface GoogleMapsEventListener {
  remove(): void;
}

export interface GoogleMapsControlPosition {
  TOP_LEFT: number;
  TOP_CENTER: number;
  TOP_RIGHT: number;
  LEFT_TOP: number;
  LEFT_CENTER: number;
  LEFT_BOTTOM: number;
  RIGHT_TOP: number;
  RIGHT_CENTER: number;
  RIGHT_BOTTOM: number;
  BOTTOM_LEFT: number;
  BOTTOM_CENTER: number;
  BOTTOM_RIGHT: number;
}

export interface GoogleMapsSymbolPath {
  CIRCLE: number;
  FORWARD_CLOSED_ARROW: number;
  FORWARD_OPEN_ARROW: number;
  BACKWARD_CLOSED_ARROW: number;
  BACKWARD_OPEN_ARROW: number;
}

export interface GoogleMapsIconSymbol {
  path: string | number;
  scale?: number;
  strokeColor?: string;
  strokeOpacity?: number;
  strokeWeight?: number;
  fillColor?: string;
  fillOpacity?: number;
  anchor?: GoogleMapsPoint;
}

export interface GoogleMapsIconSequence {
  icon?: GoogleMapsIconSymbol;
  offset?: string;
  repeat?: string;
  fixedRotation?: boolean;
}

export interface GoogleMapsMapOptions {
  center?: GoogleMapsLatLng | GoogleMapsLatLngLiteral;
  zoom?: number;
  minZoom?: number;
  maxZoom?: number;
  styles?: GoogleMapsMapTypeStyle[];
  disableDefaultUI?: boolean;
  zoomControl?: boolean;
  zoomControlOptions?: { position?: number };
  streetViewControl?: boolean;
  mapTypeControl?: boolean;
  fullscreenControl?: boolean;
  clickableIcons?: boolean;
  gestureHandling?: "cooperative" | "greedy" | "none" | "auto";
  backgroundColor?: string;
  keyboardShortcuts?: boolean;
}

export interface GoogleMapsMap {
  setCenter(latLng: GoogleMapsLatLng | GoogleMapsLatLngLiteral): void;
  getCenter(): GoogleMapsLatLng | undefined;
  setZoom(zoom: number): void;
  getZoom(): number | undefined;
  panTo(latLng: GoogleMapsLatLng | GoogleMapsLatLngLiteral): void;
  fitBounds(bounds: GoogleMapsLatLngBounds, padding?: number | GoogleMapsPadding): void;
  getBounds(): GoogleMapsLatLngBounds | undefined;
  setOptions(options: GoogleMapsMapOptions): void;
  getDiv(): HTMLElement;
  addListener(eventName: string, handler: (...args: unknown[]) => void): GoogleMapsEventListener;
}

export interface GoogleMapsPolylineOptions {
  map?: GoogleMapsMap | null;
  path?: Array<GoogleMapsLatLng | GoogleMapsLatLngLiteral>;
  strokeColor?: string;
  strokeOpacity?: number;
  strokeWeight?: number;
  geodesic?: boolean;
  clickable?: boolean;
  zIndex?: number;
  icons?: GoogleMapsIconSequence[];
}

export interface GoogleMapsPolyline {
  setMap(map: GoogleMapsMap | null): void;
  getMap(): GoogleMapsMap | null;
  setPath(path: Array<GoogleMapsLatLng | GoogleMapsLatLngLiteral>): void;
  setOptions(options: GoogleMapsPolylineOptions): void;
}

export interface GoogleMapsCircleOptions {
  map?: GoogleMapsMap | null;
  center?: GoogleMapsLatLng | GoogleMapsLatLngLiteral;
  radius?: number;
  strokeColor?: string;
  strokeOpacity?: number;
  strokeWeight?: number;
  fillColor?: string;
  fillOpacity?: number;
  clickable?: boolean;
  zIndex?: number;
}

export interface GoogleMapsCircle {
  setMap(map: GoogleMapsMap | null): void;
  setOptions(options: GoogleMapsCircleOptions): void;
  getCenter(): GoogleMapsLatLng | null;
  addListener(
    eventName: string,
    handler: (event?: { latLng?: GoogleMapsLatLng }) => void,
  ): GoogleMapsEventListener;
}

export interface GoogleMapsInfoWindowOptions {
  content?: string | Node | null;
  position?: GoogleMapsLatLng | GoogleMapsLatLngLiteral;
  pixelOffset?: GoogleMapsSize;
  maxWidth?: number;
  ariaLabel?: string;
}

export interface GoogleMapsInfoWindow {
  open(options?: { map?: GoogleMapsMap; anchor?: unknown; shouldFocus?: boolean } | GoogleMapsMap): void;
  close(): void;
  setContent(content: string | Node | null): void;
  setPosition(position: GoogleMapsLatLng | GoogleMapsLatLngLiteral): void;
  setOptions(options: GoogleMapsInfoWindowOptions): void;
  addListener(eventName: string, handler: () => void): GoogleMapsEventListener;
}

export interface GoogleMapsMapPanes {
  floatPane: HTMLElement;
  mapPane: HTMLElement;
  markerLayer: HTMLElement;
  overlayLayer: HTMLElement;
  overlayMouseTarget: HTMLElement;
}

export interface GoogleMapsMapCanvasProjection {
  fromLatLngToDivPixel(latLng: GoogleMapsLatLng | GoogleMapsLatLngLiteral): GoogleMapsPoint | null;
  fromLatLngToContainerPixel(latLng: GoogleMapsLatLng | GoogleMapsLatLngLiteral): GoogleMapsPoint | null;
  getWorldWidth(): number;
}

export interface GoogleMapsOverlayView {
  setMap(map: GoogleMapsMap | null): void;
  getMap(): GoogleMapsMap | null;
  getPanes(): GoogleMapsMapPanes | null;
  getProjection(): GoogleMapsMapCanvasProjection | null;
  onAdd(): void;
  draw(): void;
  onRemove(): void;
}

export interface GoogleMapsOverlayViewConstructor {
  new (): GoogleMapsOverlayView;
  preventMapHitsFrom?(element: Element): void;
  preventMapHitsAndGesturesFrom?(element: Element): void;
}

export interface GoogleMapsEventNamespace {
  addListener(instance: object, eventName: string, handler: (...args: unknown[]) => void): GoogleMapsEventListener;
  addListenerOnce(instance: object, eventName: string, handler: (...args: unknown[]) => void): GoogleMapsEventListener;
  removeListener(listener: GoogleMapsEventListener): void;
  clearInstanceListeners(instance: object): void;
  trigger(instance: object, eventName: string, ...args: unknown[]): void;
}

export interface GoogleMapsNamespace {
  Map: new (mapDiv: HTMLElement, opts?: GoogleMapsMapOptions) => GoogleMapsMap;
  Polyline: new (opts?: GoogleMapsPolylineOptions) => GoogleMapsPolyline;
  Circle: new (opts?: GoogleMapsCircleOptions) => GoogleMapsCircle;
  InfoWindow: new (opts?: GoogleMapsInfoWindowOptions) => GoogleMapsInfoWindow;
  OverlayView: GoogleMapsOverlayViewConstructor;
  LatLng: new (lat: number, lng: number) => GoogleMapsLatLng;
  LatLngBounds: new (
    sw?: GoogleMapsLatLng | GoogleMapsLatLngLiteral,
    ne?: GoogleMapsLatLng | GoogleMapsLatLngLiteral,
  ) => GoogleMapsLatLngBounds;
  Size: new (width: number, height: number) => GoogleMapsSize;
  Point: new (x: number, y: number) => GoogleMapsPoint;
  ControlPosition: GoogleMapsControlPosition;
  SymbolPath: GoogleMapsSymbolPath;
  event: GoogleMapsEventNamespace;
  importLibrary?: (name: string) => Promise<Record<string, unknown>>;
}

interface GoogleMapsWindow extends Window {
  google?: {
    maps?: Partial<GoogleMapsNamespace>;
  };
  gm_authFailure?: () => void;
}

// ---------------------------------------------------------------------------
// Calm Healthcare Map Style (Bengaluru residential clarity + Nivar palette)
// ---------------------------------------------------------------------------

export const NIVAR_GOOGLE_MAP_STYLES: GoogleMapsMapTypeStyle[] = [
  // Calm warm-neutral base canvas so #014c5e brand pins & routes lead visually
  {
    elementType: "geometry",
    stylers: [{ color: "#f4f7f7" }],
  },
  {
    elementType: "labels.text.stroke",
    stylers: [{ color: "#ffffff" }, { weight: 3 }],
  },
  {
    elementType: "labels.text.fill",
    stylers: [{ color: "#3d555d" }],
  },
  // Keep Bengaluru neighborhoods, HSR sectors & residential landmarks crisp
  {
    featureType: "administrative.locality",
    elementType: "labels.text.fill",
    stylers: [{ color: "#1d3d47" }],
  },
  {
    featureType: "administrative.neighborhood",
    elementType: "labels.text.fill",
    stylers: [{ color: "#2d515c" }],
  },
  {
    featureType: "administrative.land_parcel",
    elementType: "labels.text.fill",
    stylers: [{ color: "#68828a" }],
  },
  // Subtle man-made building footprints for apartment/society context
  {
    featureType: "landscape.man_made",
    elementType: "geometry.fill",
    stylers: [{ color: "#edf2f3" }],
  },
  {
    featureType: "landscape.man_made",
    elementType: "geometry.stroke",
    stylers: [{ color: "#dfe8ea" }],
  },
  // Clean sage parks & natural green spaces
  {
    featureType: "landscape.natural",
    elementType: "geometry.fill",
    stylers: [{ color: "#e8f0ec" }],
  },
  {
    featureType: "poi.park",
    elementType: "geometry.fill",
    stylers: [{ color: "#dcebe4" }],
  },
  {
    featureType: "poi.park",
    elementType: "labels.text.fill",
    stylers: [{ color: "#446e5e" }],
  },
  // Suppress noisy commercial POI clutter
  {
    featureType: "poi.business",
    stylers: [{ visibility: "off" }],
  },
  {
    featureType: "poi.attraction",
    stylers: [{ visibility: "off" }],
  },
  {
    featureType: "poi.government",
    stylers: [{ visibility: "off" }],
  },
  {
    featureType: "poi.place_of_worship",
    stylers: [{ visibility: "off" }],
  },
  {
    featureType: "poi.sports_complex",
    stylers: [{ visibility: "off" }],
  },
  // Preserve hospitals & clinics with calm clinical teal accent
  {
    featureType: "poi.medical",
    stylers: [{ visibility: "simplified" }],
  },
  {
    featureType: "poi.medical",
    elementType: "geometry.fill",
    stylers: [{ color: "#e3f0f2" }],
  },
  {
    featureType: "poi.medical",
    elementType: "labels.text.fill",
    stylers: [{ color: "#014c5e" }],
  },
  // Crisp road hierarchy (local cross/main streets, arterials, ORR/highways)
  {
    featureType: "road",
    elementType: "geometry.fill",
    stylers: [{ color: "#ffffff" }],
  },
  {
    featureType: "road",
    elementType: "geometry.stroke",
    stylers: [{ color: "#d6e2e5" }],
  },
  {
    featureType: "road",
    elementType: "labels.text.fill",
    stylers: [{ color: "#3d5962" }],
  },
  {
    featureType: "road.arterial",
    elementType: "geometry.fill",
    stylers: [{ color: "#ffffff" }],
  },
  {
    featureType: "road.arterial",
    elementType: "geometry.stroke",
    stylers: [{ color: "#cad8dc" }],
  },
  {
    featureType: "road.highway",
    elementType: "geometry.fill",
    stylers: [{ color: "#e6eff1" }],
  },
  {
    featureType: "road.highway",
    elementType: "geometry.stroke",
    stylers: [{ color: "#b9cdd3" }],
  },
  {
    featureType: "road.highway",
    elementType: "labels.text.fill",
    stylers: [{ color: "#284954" }],
  },
  // Subtle transit labels (Namma Metro & main bus hubs)
  {
    featureType: "transit.line",
    elementType: "geometry",
    stylers: [{ color: "#d2e0e4" }],
  },
  {
    featureType: "transit.station",
    elementType: "labels.text.fill",
    stylers: [{ color: "#395d68" }],
  },
  // Clean teal-tinted Bengaluru lakes & water bodies
  {
    featureType: "water",
    elementType: "geometry.fill",
    stylers: [{ color: "#cae3e9" }],
  },
  {
    featureType: "water",
    elementType: "labels.text.fill",
    stylers: [{ color: "#3c7280" }],
  },
];

// ---------------------------------------------------------------------------
// Auth failure hook (`window.gm_authFailure`) & singleton script loader
// ---------------------------------------------------------------------------

const authFailureListeners = new Set<() => void>();
let authHookInstalled = false;
let authFailed = false;
let previousAuthFailure: (() => void) | undefined;

let loaderPromise: Promise<GoogleMapsNamespace> | null = null;
let loadedKey: string | null = null;

function installAuthFailureHook(): void {
  if (typeof window === "undefined" || authHookInstalled) return;
  const win = window as GoogleMapsWindow;
  previousAuthFailure = typeof win.gm_authFailure === "function" ? win.gm_authFailure : undefined;
  authHookInstalled = true;

  win.gm_authFailure = () => {
    authFailed = true;
    for (const listener of Array.from(authFailureListeners)) {
      try {
        listener();
      } catch {
        // Isolate subscriber errors so every mounted map falls back safely.
      }
    }
    if (previousAuthFailure) {
      try {
        previousAuthFailure();
      } catch {
        // Ignore errors from chained third-party handler.
      }
    }
  };
}

/**
 * Subscribe to Google Maps JS authentication / billing / referrer failures (`window.gm_authFailure`).
 * Safely chains any pre-existing `gm_authFailure` handler and returns an unsubscribe function.
 */
export function onGoogleMapsAuthFailure(cb: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  installAuthFailureHook();

  let active = true;
  const wrapped = () => {
    if (active) cb();
  };
  authFailureListeners.add(wrapped);

  if (authFailed) {
    queueMicrotask(() => {
      if (active) cb();
    });
  }

  return () => {
    active = false;
    authFailureListeners.delete(wrapped);
  };
}

function isGoogleMapsReady(maps?: Partial<GoogleMapsNamespace>): maps is GoogleMapsNamespace {
  return Boolean(
    maps &&
      typeof maps.Map === "function" &&
      typeof maps.Polyline === "function" &&
      typeof maps.Circle === "function" &&
      typeof maps.InfoWindow === "function" &&
      typeof maps.OverlayView === "function" &&
      typeof maps.LatLng === "function" &&
      typeof maps.LatLngBounds === "function" &&
      typeof maps.Size === "function" &&
      maps.ControlPosition &&
      maps.event,
  );
}

async function resolveReadyNamespace(
  deadlineMs: number,
  isCancelled: () => boolean = () => false,
): Promise<GoogleMapsNamespace> {
  const win = window as GoogleMapsWindow;

  const tryImportLibraries = async (): Promise<void> => {
    const gm = win.google?.maps;
    if (!gm || typeof gm.importLibrary !== "function") return;
    await gm.importLibrary("maps");
    try {
      await gm.importLibrary("core");
    } catch {
      // Core classes are already loaded as a dependency of "maps" in standard builds.
    }
  };

  if (win.google?.maps && !isGoogleMapsReady(win.google.maps) && typeof win.google.maps.importLibrary === "function") {
    await tryImportLibraries();
  }

  if (isCancelled()) {
    throw new Error("Google Maps load cancelled");
  }

  if (authFailed) {
    throw new Error("Google Maps authentication failed");
  }

  if (isGoogleMapsReady(win.google?.maps)) {
    return win.google.maps;
  }

  return new Promise<GoogleMapsNamespace>((resolve, reject) => {
    let settled = false;
    let importing = false;

    const cleanup = () => {
      clearInterval(pollTimer);
      clearTimeout(timeoutTimer);
      unsubAuth();
    };

    const succeed = (ns: GoogleMapsNamespace) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(ns);
    };

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };

    const unsubAuth = onGoogleMapsAuthFailure(() => {
      fail(new Error("Google Maps authentication failed"));
    });

    const check = () => {
      if (settled) return;
      if (isCancelled()) {
        fail(new Error("Google Maps load cancelled"));
        return;
      }
      if (authFailed) {
        fail(new Error("Google Maps authentication failed"));
        return;
      }
      const gm = win.google?.maps;
      if (isGoogleMapsReady(gm)) {
        succeed(gm);
        return;
      }
      if (!importing && gm && typeof gm.importLibrary === "function") {
        importing = true;
        tryImportLibraries()
          .then(() => {
            if (isCancelled()) {
              fail(new Error("Google Maps load cancelled"));
            } else if (authFailed) {
              fail(new Error("Google Maps authentication failed"));
            } else if (isGoogleMapsReady(win.google?.maps)) {
              succeed(win.google.maps);
            } else {
              importing = false;
            }
          })
          .catch((err) => {
            fail(err instanceof Error ? err : new Error("Failed to import Google Maps library"));
          });
      }
    };

    const remaining = Math.max(100, deadlineMs - Date.now());
    const timeoutTimer = setTimeout(() => {
      fail(new Error("Timed out waiting for Google Maps JavaScript API"));
    }, remaining);

    const pollTimer = setInterval(check, READY_POLL_MS);
    check();
  });
}

/**
 * Loads the Google Maps JavaScript API once per page as a shared singleton.
 * Rejects cleanly on missing key, network/script error, timeout (10s), or `gm_authFailure`.
 */
export function loadGoogleMapsJs(apiKey: string): Promise<GoogleMapsNamespace> {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return Promise.reject(new Error("Google Maps JS API requires a browser environment"));
  }

  const trimmedKey = apiKey.trim();
  if (!trimmedKey) {
    return Promise.reject(new Error("Google Maps API key is not configured"));
  }

  installAuthFailureHook();

  if (authFailed) {
    return Promise.reject(new Error("Google Maps authentication failed"));
  }

  const win = window as GoogleMapsWindow;
  if (isGoogleMapsReady(win.google?.maps)) {
    return Promise.resolve(win.google.maps);
  }

  if (loaderPromise && loadedKey === trimmedKey) {
    return loaderPromise;
  }

  loadedKey = trimmedKey;
  const deadlineMs = Date.now() + LOAD_TIMEOUT_MS;

  const promise = new Promise<GoogleMapsNamespace>((resolve, reject) => {
    let settled = false;
    let injectedScript: HTMLScriptElement | null = null;

    const existingScript = document.querySelector<HTMLScriptElement>(
      'script[data-nivar-gmaps="true"], script[src*="maps.googleapis.com/maps/api/js"]',
    );

    const cleanup = () => {
      clearTimeout(timeoutTimer);
      unsubAuth();
      if (targetScript) {
        targetScript.removeEventListener("load", handleLoad);
        targetScript.removeEventListener("error", handleError);
      }
    };

    const succeed = (ns: GoogleMapsNamespace) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(ns);
    };

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (!authFailed && injectedScript && injectedScript.parentNode) {
        injectedScript.parentNode.removeChild(injectedScript);
      }
      if (!authFailed && loaderPromise === promise) {
        loaderPromise = null;
        loadedKey = null;
      }
      reject(err);
    };

    const unsubAuth = onGoogleMapsAuthFailure(() => {
      fail(new Error("Google Maps authentication failed"));
    });

    const timeoutTimer = setTimeout(() => {
      fail(new Error("Timed out loading Google Maps JavaScript API"));
    }, LOAD_TIMEOUT_MS);

    const handleLoad = () => {
      resolveReadyNamespace(deadlineMs, () => settled).then(succeed, (err) => {
        fail(err instanceof Error ? err : new Error("Google Maps JavaScript API failed to initialize"));
      });
    };

    const handleError = () => {
      fail(new Error("Failed to load Google Maps JavaScript API script"));
    };

    let targetScript: HTMLScriptElement | null = existingScript;

    if (existingScript) {
      if (win.google?.maps) {
        handleLoad();
        return;
      }
      existingScript.addEventListener("load", handleLoad, { once: true });
      existingScript.addEventListener("error", handleError, { once: true });
      // Also poll in case the existing script finished loading before our listener attached.
      resolveReadyNamespace(deadlineMs, () => settled).then(succeed, () => {
        // Error/timeout handlers above govern final rejection.
      });
      return;
    }

    const script = document.createElement("script");
    script.src = `${GOOGLE_MAPS_SCRIPT_BASE}?key=${encodeURIComponent(trimmedKey)}&v=weekly&loading=async`;
    script.async = true;
    script.defer = true;
    script.dataset.nivarGmaps = "true";
    injectedScript = script;
    targetScript = script;

    script.addEventListener("load", handleLoad, { once: true });
    script.addEventListener("error", handleError, { once: true });
    document.head.appendChild(script);
  });

  loaderPromise = promise;
  return promise;
}

// ---------------------------------------------------------------------------
// Reusable HTML OverlayView Marker (60fps glide + interactive DOM support)
// ---------------------------------------------------------------------------

export interface HtmlMarkerOverlayOptions {
  position: GoogleMapsLatLngLiteral;
  content: string | HTMLElement;
  /** Pixel offset `[x, y]` anchored to `(lat, lng)`, or `"center"` for auto-centered markers. */
  anchor?: [number, number] | "center";
  pane?: "overlayMouseTarget" | "floatPane";
  zIndex?: number;
  interactive?: boolean;
}

export interface HtmlMarkerOverlayHandle {
  setMap(map: GoogleMapsMap | null): void;
  setPosition(lat: number, lng: number): void;
  getPosition(): GoogleMapsLatLngLiteral;
  setContent(content: string | HTMLElement): void;
  setZIndex(zIndex: number): void;
  getElement(): HTMLDivElement;
  destroy(): void;
}

/**
 * Creates a lightweight custom `google.maps.OverlayView` hosting brand HTML/DOM markers.
 * Uses GPU-accelerated `translate3d` positioning for jitter-free 60fps glide animations.
 */
export function createHtmlMarkerOverlay(
  gmaps: GoogleMapsNamespace,
  options: HtmlMarkerOverlayOptions,
): HtmlMarkerOverlayHandle {
  const paneName = options.pane ?? "overlayMouseTarget";
  const anchor = options.anchor ?? "center";
  const interactive = Boolean(options.interactive);

  class HtmlMarkerOverlay extends gmaps.OverlayView implements HtmlMarkerOverlayHandle {
    private lat: number;
    private lng: number;
    private div: HTMLDivElement;
    private mounted = false;

    constructor() {
      super();
      this.lat = options.position.lat;
      this.lng = options.position.lng;
      this.div = document.createElement("div");
      this.div.className = "nivar-icon";
      this.div.style.position = "absolute";
      this.div.style.left = "0";
      this.div.style.top = "0";
      this.div.style.willChange = "transform";
      this.div.style.pointerEvents = interactive ? "auto" : "none";
      if (typeof options.zIndex === "number") {
        this.div.style.zIndex = String(options.zIndex);
      }
      this.applyContent(options.content);
    }

    private applyContent(content: string | HTMLElement): void {
      if (typeof content === "string") {
        this.div.innerHTML = content;
      } else {
        this.div.replaceChildren(content);
      }
    }

    onAdd(): void {
      const panes = this.getPanes();
      if (!panes) return;
      if (interactive) {
        gmaps.OverlayView.preventMapHitsFrom?.(this.div);
      }
      const targetPane = paneName === "floatPane" ? panes.floatPane : panes.overlayMouseTarget;
      targetPane.appendChild(this.div);
      this.mounted = true;
    }

    draw(): void {
      const projection = this.getProjection();
      if (!projection) return;
      const point = projection.fromLatLngToDivPixel(new gmaps.LatLng(this.lat, this.lng));
      if (!point) return;

      if (anchor === "center") {
        this.div.style.transform = `translate3d(${point.x}px, ${point.y}px, 0) translate(-50%, -50%)`;
      } else {
        this.div.style.transform = `translate3d(${point.x - anchor[0]}px, ${point.y - anchor[1]}px, 0)`;
      }
    }

    onRemove(): void {
      if (this.div.parentNode) {
        this.div.parentNode.removeChild(this.div);
      }
      this.mounted = false;
    }

    setPosition(lat: number, lng: number): void {
      this.lat = lat;
      this.lng = lng;
      if (this.mounted) {
        this.draw();
      }
    }

    getPosition(): GoogleMapsLatLngLiteral {
      return { lat: this.lat, lng: this.lng };
    }

    setContent(content: string | HTMLElement): void {
      this.applyContent(content);
    }

    setZIndex(zIndex: number): void {
      this.div.style.zIndex = String(zIndex);
    }

    getElement(): HTMLDivElement {
      return this.div;
    }

    destroy(): void {
      this.setMap(null);
      if (this.div.parentNode) {
        this.div.parentNode.removeChild(this.div);
      }
      this.mounted = false;
    }
  }

  return new HtmlMarkerOverlay();
}
