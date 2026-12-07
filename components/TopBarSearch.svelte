<script lang="ts" module>
  import type { GeoPos } from "@/components/hooks.svelte";
  import type { IconDef } from "@/components/icon-paths";
  import type { BaseLayerId, TopBarSearchHandle } from "@/components/topbar";
  import type { GeoHit } from "@/lib/client/api";
  import { highlightIndex } from "@/components/searchHighlight";
  import { normalizeText } from "@/lib/client/format";
  import type { FleetVehicleSummary } from "@/lib/mzk-fleet";
  import type { City } from "@/lib/client/city";
  import type { LineInfo, Stop, Vehicle, VehicleFeatures } from "@/lib/client/types";

  export interface TopBarSearchProps {
    stops: Stop[];
    /** the rail overlay's stations and trains (lib/client/railOverlay.ts): listed after the page's own hits */
    railStops: Stop[];
    railVehicles: Vehicle[];
    geoPos: GeoPos | null;
    onLocate: () => void;
    onPickStop: (s: Stop) => void;
    onPickVehicle: (v: Vehicle) => void;
    onOpenLine: (l: LineInfo, city?: City) => void;
    onToggleStops: () => void;
    stopsVisible: boolean;
    baseLayer: BaseLayerId;
    onBaseLayer: (id: BaseLayerId) => void;
    onClearView: () => void;
    onOpenNearby: () => void;
    onOpenConnections?: () => void;
    /** an address or place from /api/geocode; absent = no address search */
    onPickPlace?: (g: GeoHit) => void;
    /** "Trasa tutaj" on a stop or address hit: the connection search with it as the destination */
    onRouteTo?: (to: Stop | GeoHit) => void;
    /** Pass-through handle to allow parent / sibling buttons to focus search */
    searchRef?: { current: TopBarSearchHandle | null };
    /** Notifies parent when dropdown opens/closes (e.g. to close settings menu) */
    onDropdownChange?: (open: boolean) => void;
    onShowToast?: (msg: string) => void;
  }


  /* ---------- result model ---------- */

  interface ActionDef {
    id: string;
    label: string;
    keywords: string;
    icon: IconDef;
    run: () => void;
  }

  const PL_COLLATOR = new Intl.Collator("pl");

  type Item =
    | { kind: "line"; l: LineInfo; live: number; city: City }
    | { kind: "veh"; v: Vehicle }
    | { kind: "fleet"; f: FleetVehicleSummary }
    | { kind: "stop"; s: Stop; fav: boolean; dist: number | null }
    | { kind: "addr"; g: GeoHit; dist: number | null }
    | { kind: "action"; a: ActionDef };

  interface Section {
    title: string;
    items: Item[];
    best: number;
  }

  /* an addr key carries name + detail: Photon can return two places at one point, and the server
     dedupes on name|detail only; a repeated key would throw in a keyed each */
  const itemKey = (it: Item): string =>
    it.kind === "action" ? `a-${it.a.id}`
    : it.kind === "line" ? `l-${it.city}-${it.l.id}`
    : it.kind === "veh" ? `v-${it.v.id}`
    : it.kind === "fleet" ? `f-${it.f.sideNumber}`
    : it.kind === "addr" ? `p-${it.g.lat},${it.g.lon},${it.g.name},${it.g.detail}`
    : `s-${it.s.id}`;

  const CAP = { lines: 4, vehs: 5, fleet: 5, actions: 3, stops: 6, addr: 4 } as const;
  const NO_ADDR: GeoHit[] = [];
  const FAV_TITLE = "Ulubione przystanki";
  const START_ACTIONS: ReadonlySet<string> = new Set(["nearby", "route", "locate"]);

  const OPERATOR_LABEL = { KB: "KB", MZK: "MZK", GZM: "Metropolia GZM", BOTH: "KB i MZK" } as const;

  interface IndexedFleet {
    f: FleetVehicleSummary;
    ns: string;
    nm: string;
    np: string;
  }

  function matchesFleetKeywords(q: string, idx: IndexedFleet): boolean {
    if (idx.nm.includes(q) || idx.np.includes(q)) return true;
    const { f } = idx;

    if (
      (q === "wodor" || q === "wodorowy" || q === "wodorowe" || q === "wodorowych" || q === "hydrogen" || q === "h2") &&
      (f.fuelType === "hydrogen" || f.features.hydrogen)
    ) {
      return true;
    }
    if (
      (q === "elektryk" || q === "elektryczny" || q === "elektryczne" || q === "elektrycznych" || q === "electric" || q === "ev") &&
      (f.fuelType === "electric" || f.features.electric)
    ) {
      return true;
    }
    if (
      (q === "hybryda" || q === "hybrydowy" || q === "hybrydowe" || q === "hybrid") &&
      (f.fuelType === "hybrid" || f.features.hybrid)
    ) {
      return true;
    }
    if (
      (q === "przegub" || q === "przegubowy" || q === "przegubowe" || q === "przegubowiec" || q === "mega" || q === "dlugi") &&
      (f.lengthCategory === "MEGA" || f.features.longVehicle)
    ) {
      return true;
    }
    if (q === "mini" && f.lengthCategory === "MINI") return true;
    if (q === "midi" && f.lengthCategory === "MIDI") return true;
    if (q === "maxi" && f.lengthCategory === "MAXI") return true;
    if ((q === "klima" || q === "klimatyzacja" || q === "klimatyzowany") && f.features.airCondition) return true;
    if ((q === "niska podloga" || q === "niskopodlogowy") && f.features.lowFloor) return true;

    return false;
  }

  function matchesVehicleKeywords(q: string, v: Vehicle, nm: string): boolean {
    if (nm && nm.includes(q)) return true;
    const feat = v.features;
    if (!feat) return false;
    if (
      (q === "wodor" || q === "wodorowy" || q === "wodorowe" || q === "wodorowych" || q === "hydrogen" || q === "h2") &&
      feat.hydrogen
    ) {
      return true;
    }
    if (
      (q === "elektryk" || q === "elektryczny" || q === "elektryczne" || q === "elektrycznych" || q === "electric" || q === "ev") &&
      feat.electric
    ) {
      return true;
    }
    if ((q === "hybryda" || q === "hybrydowy" || q === "hybrydowe" || q === "hybrid") && feat.hybrid) return true;
    if (
      (q === "przegub" || q === "przegubowy" || q === "przegubowe" || q === "przegubowiec" || q === "mega" || q === "dlugi") &&
      feat.longVehicle
    ) {
      return true;
    }
    if ((q === "klima" || q === "klimatyzacja" || q === "klimatyzowany") && feat.airCondition) return true;
    if ((q === "niska podloga" || q === "niskopodlogowy") && feat.lowFloor) return true;
    return false;
  }
</script>

<script lang="ts">
  import { onMount, untrack } from "svelte";

  import { useLines, useVehicles } from "@/components/hooks.svelte";
  import Icon from "@/components/Icon.svelte";
  import {
    ArrowRightIcon,
    BugIcon,
    BusIcon,
    DropIcon,
    EyeIcon,
    EyeSlashIcon,
    GpsFixIcon,
    HeartIcon,
    LeafIcon,
    LightningIcon,
    MagnifyingGlassIcon,
    MapPinIcon,
    MoonIcon,
    PathIcon,
    PersonSimpleWalkIcon,
    StarIcon,
    SunIcon,
    XCircleIcon,
    XIcon,
  } from "@/components/icon-paths";
  import LineBadge from "@/components/ui/LineBadge.svelte";
  import { geocode, HttpError } from "@/lib/client/api";
  import { CITY, cityOfId, getPageCity, withCity } from "@/lib/client/city";
  import { isFleetCity } from "@/lib/client/fleet";
  import { ownFirst, RAIL_NET } from "@/lib/client/railOverlay";
  import { agencyStyle, isForeignAgency, lineAgency } from "@/lib/shared/cities";
  import { favorites } from "@/lib/client/favorites";
  import { delayTxt, displayStopName, pociagPlural, STOP_COLOR, TRAM_STOP_COLOR, wozPlural, wynikPlural } from "@/lib/client/format";
  import { BUS_GLYPH, STOP_GLYPH_VIEWBOX, TRAM_GLYPH } from "@/lib/client/stopGlyphs";
  import { formatDistance, haversineMeters } from "@/lib/client/geo";
  import { getAllFleetVehicles } from "@/lib/mzk-fleet";

  let {
    stops,
    railStops,
    railVehicles,
    geoPos,
    onLocate,
    onPickStop,
    onPickVehicle,
    onOpenLine,
    onToggleStops,
    stopsVisible,
    baseLayer,
    onBaseLayer,
    onClearView,
    onOpenNearby,
    onOpenConnections,
    onPickPlace,
    onRouteTo,
    searchRef,
    onDropdownChange,
  }: TopBarSearchProps = $props();

  const veh = useVehicles();
  const linesQ = useLines();
  /* the rail overlay's lines & normalized stop index: computed lazily on first search focus */
  let searchPrimed = $state(false);
  const railLinesQ = useLines(RAIL_NET, () => searchPrimed);

  const vehicles = $derived([...(veh.data?.vehicles ?? []), ...railVehicles]);
  const lines = $derived(linesQ.data?.lines ?? []);
  const railLines = $derived(railLinesQ.data?.lines ?? []);
  const city = getPageCity();
  // "GZM" on the wire = any zbiorkom city; its label is its network's name (the page's, or the rail overlay's for
  // a train), or a merged city's operator
  const opLabel = (op: keyof typeof OPERATOR_LABEL, agency?: string, net: City = city): string =>
    op === "GZM" ? (agencyStyle(net, agency)?.name ?? CITY[net].name) : OPERATOR_LABEL[op];
  // the depot fleet list is MZK Bielsko-Biała's: pre-normalized once
  const allFleet: IndexedFleet[] =
    city !== "bb"
      ? []
      : getAllFleetVehicles().map((f) => ({
          f,
          ns: normalizeText(f.sideNumber),
          nm: normalizeText(f.model),
          np: normalizeText(f.producer),
        }));

  let query = $state("");
  let isFocused = $state(false);
  /** the empty field's start list (favorites, shortcuts): opened by a tap, a shortcut or ArrowDown, never by a focus
      the app restores on its own */
  let browse = $state(false);
  /** the highlighted item's key: a position would land on another item when the list reorders under it */
  let hiKey = $state<string | null>(null);

  // address search (/api/geocode), one request per typing pause like ConnectionsModal; a failure
  // lists no addresses, a 404 (search off) stops asking for the page's life. Pure numbers are lines.
  const addrQuery = $derived(onPickPlace ? query.replace(/\s+/g, " ").trim() : "");
  let addr = $state.raw<{ q: string; hits: GeoHit[] } | null>(null);
  let geocoderOff = false;
  $effect(() => {
    const q = addrQuery;
    if (q.length < 3 || /^#|^\d+$/.test(q) || geocoderOff) return;
    const ac = new AbortController();
    const t = setTimeout(() => {
      geocode(q, city, ac.signal).then(
        (hits) => {
          addr = { q, hits };
        },
        (err: unknown) => {
          if (ac.signal.aborted) return;
          if (err instanceof HttpError && err.status === 404) geocoderOff = true;
          addr = { q, hits: [] };
        },
      );
    }, 350);
    return () => {
      clearTimeout(t);
      ac.abort();
    };
  });
  const addrHits = $derived(addr && addr.q === addrQuery ? addr.hits : NO_ADDR);

  let wrap = $state<HTMLDivElement>();
  let input = $state<HTMLInputElement>();
  let dropdown = $state<HTMLDivElement>();
  const listId = $props.id();

  // Expose focus handle via searchRef
  $effect(() => {
    const ref = searchRef;
    if (!ref) return;
    ref.current = {
      focus: () => {
        input?.focus();
        isFocused = true;
        searchPrimed = true;
      },
      blur: () => {
        input?.blur();
        isFocused = false;
      },
      clear: () => {
        query = "";
        hiKey = null;
      },
    };
    return () => {
      ref.current = null;
    };
  });

  // Global Ctrl/Cmd + K and '/' shortcut (outside text inputs)
  onMount(() => {
    const onKey = (e: KeyboardEvent) => {
      // a modal (the vehicle card) covers the bar: focus must not move under it
      const underModal = () => !!document.querySelector('[aria-modal="true"]');
      if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.key === "k" || e.key === "K")) {
        if (underModal()) return;
        e.preventDefault();
        input?.focus();
        input?.select();
        isFocused = true;
        searchPrimed = true;
        browse = true;
        return;
      }
      if (e.key === "/" && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const el = document.activeElement as HTMLElement | null;
        if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable)) return;
        if (underModal()) return;
        e.preventDefault();
        input?.focus();
        input?.select();
        isFocused = true;
        searchPrimed = true;
        browse = true;
      }
    };
    window.addEventListener("keydown", onKey, { capture: true });
    return () => window.removeEventListener("keydown", onKey, { capture: true });
  });

  const showDropdown = $derived(isFocused && (query.trim().length > 0 || browse));

  $effect(() => {
    const open = showDropdown;
    const notify = onDropdownChange;
    untrack(() => notify?.(open));
  });

  // Close dropdown and dismiss virtual keyboard on tap outside
  $effect(() => {
    if (!showDropdown) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (wrap && !wrap.contains(target) && dropdown && !dropdown.contains(target)) {
        isFocused = false;
        input?.blur();
      }
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => document.removeEventListener("pointerdown", onPointerDown, true);
  });

  // Pre-normalized stop and line indexes: lazy until search is first focused
  const stopIndex = $derived(searchPrimed ? stops.map((s) => ({ s, n: normalizeText(s.name) })) : []);
  const railStopIndex = $derived(searchPrimed ? railStops.map((s) => ({ s, n: normalizeText(s.name) })) : []);
  const lineIndex = $derived(searchPrimed ? lines.map((l) => ({ l, nl: normalizeText(l.name), nt: normalizeText(l.terminus) })) : []);
  const railLineIndex = $derived(searchPrimed ? railLines.map((l) => ({ l, nl: normalizeText(l.name), nt: normalizeText(l.terminus) })) : []);

  // Live vehicles count per line (only computed while dropdown is open)
  const liveByLine = $derived.by(() => {
    const m = new Map<string, number>();
    if (!showDropdown) return m;
    for (const v of vehicles) {
      const net = cityOfId(v.id);
      if (v.line && !isForeignAgency(net, v.agency)) m.set(`${net}|${v.line}`, (m.get(`${net}|${v.line}`) ?? 0) + 1);
    }
    return m;
  });

  // Fast lookup of currently running BB vehicles by side number
  const liveSideNumbers = $derived.by(() => {
    const s = new Set<string>();
    if (!showDropdown || allFleet.length === 0) return s;
    for (const v of vehicles) {
      if (v.side_number && cityOfId(v.id) === "bb") s.add(normalizeText(v.side_number));
    }
    return s;
  });

  // Available quick actions
  const actions = $derived.by<ActionDef[]>(() => {
    const list: ActionDef[] = [
      {
        id: "route",
        label: "Wyznacz trasę",
        keywords: "trasa polaczenie jak dojechac dojazd planuj wyszukaj polaczenia",
        icon: PathIcon,
        run: () => {
          onOpenConnections?.();
        },
      },
      {
        id: "locate",
        label: "Moja lokalizacja",
        keywords: "gdzie jestem gps znajdz mnie lokalizacja",
        icon: GpsFixIcon,
        run: onLocate,
      },
      {
        id: "nearby",
        label: "Odjazdy w pobliżu",
        keywords: "w poblizu najblizszy przystanek odjazdy obok blisko",
        icon: PersonSimpleWalkIcon,
        run: onOpenNearby,
      },
      {
        id: "stops-toggle",
        label: stopsVisible ? "Ukryj przystanki" : "Pokaż przystanki",
        keywords: "przystanki ukryj pokaz widocznosc mapa",
        icon: stopsVisible ? EyeSlashIcon : EyeIcon,
        run: onToggleStops,
      },
      {
        id: "map-style",
        label: baseLayer === "dark" ? "Jasna mapa" : "Ciemna mapa",
        keywords: "ciemna jasna mapa styl motyw dark light",
        icon: baseLayer === "dark" ? SunIcon : MoonIcon,
        run: () => onBaseLayer(baseLayer === "dark" ? "kb" : "dark"),
      },
      {
        id: "clear",
        label: "Wyczyść widok",
        keywords: "wyczysc zamknij widok reset",
        icon: XCircleIcon,
        run: onClearView,
      },
      ...(isFleetCity(city)
        ? [
            {
              id: "brigades",
              label: "Brygady i rozkłady taboru",
              keywords: "brygady brygada tabor woz wozy flota pojazdy kursy gdzie pojedzie historia",
              icon: BusIcon,
              run: () => {
                window.location.href = `/brygady${withCity("", city)}`;
              },
            },
          ]
        : []),
      {
        id: "report",
        label: "Zgłoś błąd lub pomysł",
        keywords: "zglos blad problem pomysl kontakt uwagi sugestia github",
        icon: BugIcon,
        run: () => {
          window.open("https://github.com/unisic/unimaps/issues/new", "_blank", "noopener");
        },
      },
      {
        id: "donate",
        label: "Wesprzyj nas",
        keywords: "wesprzyj wsparcie wspomoz dotacja darowizna donate kawa ko-fi kofi",
        icon: HeartIcon,
        run: () => {
          window.open("https://ko-fi.com/unisic", "_blank", "noopener,noreferrer");
        },
      },
    ];
    return list;
  });

  // Compute matched sections (skipped completely when dropdown is closed!)
  const sections = $derived.by<Section[]>(() => {
    if (!showDropdown) return [];
    const q = normalizeText(query.trim());
    const stopDist = (s: Stop) => (geoPos ? haversineMeters(geoPos.lat, geoPos.lon, s.lat, s.lon) : null);
    if (!q) {
      // favorites newest first, the nearest first once located; then the three things a rider starts from
      const favSet = favorites.favSet;
      const byDesignator = new Map<string, Stop>();
      for (const s of [...stops, ...railStops]) if (favSet.has(s.designator) && !byDesignator.has(s.designator)) byDesignator.set(s.designator, s);
      const favItems = [...favorites.favs].reverse().flatMap((d) => {
        const s = byDesignator.get(d);
        return s ? [{ kind: "stop" as const, s, fav: true, dist: stopDist(s) }] : [];
      });
      if (geoPos) favItems.sort((a, b) => (a.dist ?? Infinity) - (b.dist ?? Infinity));
      const start: Section[] = [{ title: "Na skróty", items: actions.filter((a) => START_ACTIONS.has(a.id)).map((a) => ({ kind: "action", a })), best: 0 }];
      // shortcuts first: the favorites below them can run under the phone keyboard
      if (favItems.length) start.push({ title: FAV_TITLE, items: favItems.slice(0, CAP.stops), best: 0 });
      return start;
    }
    const cleanQ = q.replace(/^#/, "").replace(/^nr\s*/, "").replace(/^tabor\s*/, "").trim();

    type Scored = { item: Item; rank: number; label: string; dist: number };

    // 1. Lines: the page's, then the rail overlay's
    const lineHitsOf = (list: readonly { l: LineInfo; nl: string; nt: string }[], net: City): Scored[] => {
      const hits: Scored[] = [];
      for (const { l, nl, nt } of list) {
        let rank = -1;
        if (nl === q) rank = 0;
        else if (nl.startsWith(q)) rank = 1;
        else if (nl.includes(q)) rank = 4;
        else if (nt && nt.includes(q)) rank = 4.2;
        if (rank < 0) continue;
        hits.push({
          item: { kind: "line", l, live: liveByLine.get(`${net}|${l.name}`) ?? 0, city: net },
          rank,
          label: l.name,
          dist: Infinity,
        });
      }
      return hits;
    };
    const lineHits = lineHitsOf(lineIndex, city);
    const railLineHits = lineHitsOf(railLineIndex, RAIL_NET);

    // 2. Vehicles
    const vehHits: Scored[] = [];
    const seenVehKeys = new Set<string>();
    for (const v of vehicles) {
      const nl = normalizeText(v.line || "");
      const nh = normalizeText(v.headsign || "");
      const ns = v.side_number ? normalizeText(v.side_number) : "";
      const nm = v.model ? normalizeText(v.model) : "";

      const isExactSide = Boolean(ns && (ns === cleanQ || ns === q));
      const isSidePrefix = Boolean(ns && cleanQ.length >= 2 && ns.startsWith(cleanQ));
      const isModelMatch = Boolean(nm && (nm.includes(q) || (cleanQ.length >= 2 && nm.includes(cleanQ))));
      const isFeatureMatch = matchesVehicleKeywords(cleanQ, v, nm) || matchesVehicleKeywords(q, v, nm);

      let rank = -1;
      if (isExactSide) rank = 0;
      else if (nl && nl === q) rank = 0.5;
      else if (isSidePrefix) rank = 1.1;
      else if (nl && nl.startsWith(q)) rank = 1.5;
      else if (isModelMatch) rank = 2.0;
      else if (isFeatureMatch) rank = 2.4;
      else if (nl && nl.includes(q)) rank = 4.5;
      else if (nh && nh.includes(q)) rank = 5;

      if (rank < 0) continue;

      /* one row per vehicle, namespaced by network so a bus and train with the same side number never collide */
      const net = cityOfId(v.id);
      const key = v.side_number ? `${net}|side-${v.side_number}` : `veh-${v.id}`;
      if (seenVehKeys.has(key)) continue;
      seenVehKeys.add(key);

      vehHits.push({
        item: { kind: "veh", v },
        rank,
        label: `${v.line} ${v.headsign} ${v.side_number ?? ""}`,
        dist: Infinity,
      });
    }

    // 3. Fleet vehicles (depot / offline)
    const fleetHits: Scored[] = [];
    for (const idx of allFleet) {
      const { f, ns } = idx;
      // Skip if currently live on road (it's already in vehHits)
      if (liveSideNumbers.has(ns)) continue;

      const isExactSide = ns === cleanQ || ns === q;
      const isSidePrefix = cleanQ.length >= 2 && ns.startsWith(cleanQ);
      const isModelOrFeature = matchesFleetKeywords(cleanQ, idx) || matchesFleetKeywords(q, idx);

      let rank = -1;
      if (isExactSide) rank = 0.1;
      else if (isSidePrefix) rank = 1.2;
      else if (isModelOrFeature) rank = 2.2;

      if (rank < 0) continue;

      fleetHits.push({
        item: { kind: "fleet", f },
        rank,
        label: `#${f.sideNumber} ${f.model}`,
        dist: Infinity,
      });
    }

    // 4. Actions
    const actionHits: Scored[] = [];
    for (const a of actions) {
      const nl = normalizeText(a.label);
      let rank = -1;
      if (nl.startsWith(q)) rank = 2.2;
      else if (nl.includes(q) || a.keywords.includes(q)) rank = 2.5;
      if (rank < 0) continue;
      actionHits.push({ item: { kind: "action", a }, rank, label: a.label, dist: Infinity });
    }

    // 5. Stops
    const favSet = favorites.favSet;
    const stopHitsOf = (index: readonly { s: Stop; n: string }[]): Scored[] => {
      const hits: Scored[] = [];
      for (const { s, n } of index) {
        let rank = -1;
        if (n.startsWith(q)) rank = 2;
        else if (n.includes(q)) rank = 3;
        if (rank < 0) continue;
        const fav = favSet.has(s.designator);
        if (fav) rank -= 0.5; // favorites float higher
        const d = stopDist(s);
        hits.push({
          item: { kind: "stop", s, fav, dist: d },
          rank,
          label: s.name,
          dist: d ?? Infinity,
        });
      }
      return hits;
    };
    const stopHits = stopHitsOf(stopIndex);
    const railStopHits = stopHitsOf(railStopIndex);

    // Photon's order is its relevance: listed after stops that contain the query
    const addrItems: Item[] = addrHits.slice(0, CAP.addr).map((g) => ({
      kind: "addr",
      g,
      dist: geoPos ? haversineMeters(geoPos.lat, geoPos.lon, g.lat, g.lon) : null,
    }));

    const finish = (hits: Scored[], cap: number, dedupeByName = false): { items: Item[]; best: number } => {
      hits.sort((a, b) => a.rank - b.rank || a.dist - b.dist || PL_COLLATOR.compare(a.label, b.label));
      if (!dedupeByName) {
        return { items: hits.slice(0, cap).map((h) => h.item), best: hits[0]?.rank ?? Infinity };
      }
      const seen = new Set<string>();
      const deduped: Item[] = [];
      for (const h of hits) {
        const key = normalizeText(h.label);
        if (seen.has(key)) continue;
        seen.add(key);
        deduped.push(h.item);
        if (deduped.length >= cap) break;
      }
      return { items: deduped, best: hits[0]?.rank ?? Infinity };
    };
    // the page's own hits first, then the rail overlay's, in one section
    const finishBoth = (own: Scored[], rail: Scored[], cap: number, dedupeByName = false): { items: Item[]; best: number } => {
      const a = finish(own, cap, dedupeByName);
      const b = finish(rail, cap, dedupeByName);
      return { items: ownFirst(a.items, b.items, cap), best: Math.min(a.best, b.best) };
    };

    const groups: Section[] = [
      { title: "Linie", ...finishBoth(lineHits, railLineHits, CAP.lines) },
      /* a line typed in full lists all of its courses (GZM's busiest ran 16 at once, measured) */
      { title: "Pojazdy na żywo", ...finish(vehHits, Math.max(CAP.vehs, vehHits.filter((h) => h.rank === 0.5).length)) },
      { title: "Tabor MZK", ...finish(fleetHits, CAP.fleet) },
      { title: "Przystanki", ...finishBoth(stopHits, railStopHits, CAP.stops, true) },
      { title: "Adresy i miejsca", items: addrItems, best: 3.5 },
      { title: "Akcje", ...finish(actionHits, CAP.actions) },
    ]
      .filter((g) => g.items.length > 0)
      .sort((a, b) => a.best - b.best);

    return groups;
  });

  // Flat array of items for keyboard navigation index
  const flatItems = $derived(sections.flatMap((s) => s.items));
  const flatLen = $derived(flatItems.length);
  const favHint = $derived(showDropdown && !query.trim() && !sections.some((s) => s.title === FAV_TITLE));
  /* each section's first index in flatItems: the option ids and the highlight count across sections */
  const offsets = $derived.by(() => {
    let n = 0;
    return sections.map((s) => {
      const at = n;
      n += s.items.length;
      return at;
    });
  });
  const hiIdx = $derived(highlightIndex(flatItems.map(itemKey), hiKey));

  // Scroll active item into view
  $effect(() => {
    if (!showDropdown || flatLen === 0) return;
    const activeEl = document.getElementById(optionId(hiIdx));
    activeEl?.scrollIntoView({ block: "nearest" });
  });

  function routeTo(it: Item): void {
    if (!onRouteTo || (it.kind !== "stop" && it.kind !== "addr")) return;
    onRouteTo(it.kind === "stop" ? it.s : it.g);
    isFocused = false;
    input?.blur();
  }

  // Pick / execute item
  function pick(it: Item): void {
    if (it.kind === "stop") {
      onPickStop(it.s);
      isFocused = false;
    } else if (it.kind === "veh") {
      onPickVehicle(it.v);
      isFocused = false;
    } else if (it.kind === "fleet") {
      window.location.href = `/brygady?tabor=${it.f.sideNumber}`;
      isFocused = false;
    } else if (it.kind === "line") {
      onOpenLine(it.l, it.city);
      isFocused = false;
    } else if (it.kind === "addr") {
      onPickPlace?.(it.g);
      isFocused = false;
    } else if (it.kind === "action") {
      it.a.run();
      isFocused = false;
    }
    input?.blur();
  }

  // Keyboard navigation on input
  function onKeyDown(e: KeyboardEvent): void {
    if (e.key === "Escape") {
      e.preventDefault();
      if (query) {
        query = "";
        hiKey = null;
      } else {
        isFocused = false;
        input?.blur();
      }
      return;
    }
    if (e.key === "ArrowDown" && !showDropdown) {
      e.preventDefault();
      browse = true;
      return;
    }

    if (!showDropdown || flatLen === 0) return;

    if (e.key === "ArrowDown") {
      e.preventDefault();
      hiKey = itemKey(flatItems[(hiIdx + 1) % flatLen]);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      hiKey = itemKey(flatItems[(hiIdx - 1 + flatLen) % flatLen]);
    } else if (e.key === "Enter") {
      e.preventDefault();
      const current = flatItems[hiIdx];
      if (current && e.shiftKey && onRouteTo && (current.kind === "stop" || current.kind === "addr")) routeTo(current);
      else if (current) pick(current);
    }
  }

  function optionId(index: number): string {
    return `${listId}-opt-${index}`;
  }
</script>

<!-- Leading tile, as wide as a LineBadge so every row's text starts on one column. -->
{#snippet glyph(icon: IconDef)}
  <span class="grid h-7 w-9 shrink-0 place-items-center rounded-lg bg-tint/6 text-[15px] text-text-mute" aria-hidden="true">
    <Icon {icon} />
  </span>
{/snippet}

<!-- The map's stop marker in miniature: disc for a stop, rounded square for a station, operator colour. -->
{#snippet stopGlyph(station: boolean, rail = false, tram = false)}
  <span class="grid h-7 w-9 shrink-0 place-items-center" aria-hidden="true">
    {#if rail}
      <img src="/rail-station.svg" alt="" class="h-[22px] w-[22px]" />
    {:else}
      <span
        style:background={tram ? TRAM_STOP_COLOR : STOP_COLOR}
        class="grid place-items-center text-white {station
          ? 'h-[22px] w-[22px] rounded-[7px]'
          : 'h-[20px] w-[20px] rounded-full'}"
      >
        <svg viewBox={STOP_GLYPH_VIEWBOX} fill="currentColor" class={station ? "size-[18px]" : "size-[16px]"}><path d={tram ? TRAM_GLYPH : BUS_GLYPH} /></svg>
      </span>
    {/if}
  </span>
{/snippet}

{#snippet tag(text: string, icon: IconDef | null)}
  <span
    class="inline-flex shrink-0 items-center gap-1 rounded-full bg-tint/6 px-1.5 py-px text-[10.5px] font-medium text-text-mute"
    >{#if icon}<Icon {icon} />{/if}{text}</span
  >
{/snippet}

{#snippet fuelTag(fuel: FleetVehicleSummary["fuelType"])}
  {#if fuel === "hydrogen"}
    {@render tag("Wodorowy", DropIcon)}
  {:else if fuel === "electric"}
    {@render tag("Elektryczny", LightningIcon)}
  {:else if fuel === "hybrid"}
    {@render tag("Hybrydowy", LeafIcon)}
  {:else}
    {@render tag("Diesel", null)}
  {/if}
{/snippet}

<!-- Search Input inline in TopBar pill -->
<div
  bind:this={wrap}
  onfocusout={(e) => {
    const next = e.relatedTarget as Node | null;
    // relatedTarget is null on mobile touch taps and virtual-keyboard dismiss; outside taps are handled by pointerdown
    if (next && !wrap?.contains(next) && !dropdown?.contains(next)) isFocused = false;
  }}
  class="flex h-full min-w-0 flex-1 items-center gap-2"
>
  <Icon icon={MagnifyingGlassIcon} class="ml-0.5 shrink-0 text-[17px] text-text-faint" />

  <input
    bind:this={input}
    type="text"
    role="combobox"
    aria-expanded={showDropdown}
    aria-controls={showDropdown && flatLen > 0 ? listId : undefined}
    aria-activedescendant={showDropdown && flatLen > 0 ? optionId(hiIdx) : undefined}
    aria-autocomplete="list"
    aria-label="Szukaj przystanku, linii lub taboru"
    placeholder="Przystanek, linia, pojazd…"
    autocomplete="off"
    spellcheck={false}
    value={query}
    oninput={(e) => {
      query = e.currentTarget.value;
      isFocused = true;
      searchPrimed = true;
      // pin the first hit now: the addresses arriving 350 ms later must not take the highlight from under Enter
      hiKey = flatItems[0] ? itemKey(flatItems[0]) : null;
    }}
    onfocus={() => {
      isFocused = true;
      searchPrimed = true;
    }}
    onkeydown={onKeyDown}
    onpointerdown={() => (browse = true)}
    onblur={() => (browse = false)}
    class="no-focus-ring h-full min-w-0 flex-1 bg-transparent text-base text-text placeholder:text-text-faint focus:outline-none md:text-[13.5px]"
  />

  {#if query}
    <button
      type="button"
      onclick={() => {
        query = "";
        hiKey = null;
        input?.focus();
        browse = true;
      }}
      aria-label="Wyczyść wyszukiwanie"
      class="tap -mr-1 grid h-10 w-10 shrink-0 place-items-center rounded-full text-[13px] text-text-mute hover:text-text"
    >
      <span class="grid h-6 w-6 place-items-center rounded-full bg-tint/8 hover:bg-tint/12">
        <Icon icon={XIcon} />
      </span>
    </button>
  {:else if !isFocused}
    <kbd
      aria-hidden="true"
      class="hidden shrink-0 rounded-md border border-hairline bg-tint/4 px-1.5 py-0.5 font-sans text-[11px] font-medium text-text-faint md:inline-block"
      >/</kbd
    >
  {/if}
</div>

<!-- outside the {#if}: a live region must exist before its text changes to be announced -->
<span class="sr-only" role="status">{showDropdown && query.trim() ? (flatLen ? `${flatLen} ${wynikPlural(flatLen)}` : "Brak wyników") : ""}</span>

<!-- Dropdown Results list -->
{#if showDropdown}
  <div
    bind:this={dropdown}
    class="surface kb-scroll absolute left-0 top-full z-[1003] mt-2 flex max-h-[min(65dvh,460px)] w-full flex-col overflow-y-auto overscroll-contain rounded-[20px] p-1.5"
  >
    {#if favHint}
      <p class="px-3 pb-1 pt-2.5 text-[12px] leading-snug text-text-faint">
        Ulubione przystanki z tego miasta pojawią się tutaj. Dodasz je gwiazdką w panelu przystanku.
      </p>
    {/if}
    {#if flatLen === 0}
      <div class="px-4 py-8 text-center text-[13px] text-text-faint">
        Brak wyników dla „<span class="font-medium text-text">{query}</span>”
      </div>
    {:else}
      <div id={listId} role="listbox" class="flex flex-col gap-0.5">
        {#each sections as section, si (section.title)}
          <div role="group" aria-labelledby="{listId}-sec-{si}" class="flex flex-col">
            <div id="{listId}-sec-{si}" class="px-3 pb-1 pt-2.5 text-[12px] font-medium text-text-faint">
              {section.title}
            </div>
            <div class="flex flex-col gap-0.5">
              {#each section.items as it, j (itemKey(it))}
                {@const itemIndex = offsets[si] + j}
                {@const isSelected = itemIndex === hiIdx}
                <!-- svelte-ignore a11y_click_events_have_key_events, a11y_interactive_supports_focus -->
                <!-- keys reach the options through the input's aria-activedescendant; mousedown keeps focus in the input without cancelling touch taps -->
                <div
                  id={optionId(itemIndex)}
                  role="option"
                  aria-selected={isSelected}
                  aria-keyshortcuts={onRouteTo && (it.kind === "stop" || it.kind === "addr") ? "Shift+Enter" : undefined}
                  onmouseenter={() => (hiKey = itemKey(it))}
                  onmousedown={(e) => {
                    e.preventDefault();
                  }}
                  onclick={() => pick(it)}
                  class="cursor-pointer"
                >
                  <span
                    class="flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left text-[13px] {isSelected
                      ? 'bg-tint/8 text-text'
                      : 'text-text-mute hover:bg-tint/6'}"
                  >
                    {#if it.kind === "stop"}
                      {@render stopGlyph(!!it.s.isStation || !!it.s.rail, it.s.rail, it.s.tram)}
                      <span class="flex min-w-0 flex-1 items-baseline gap-1.5">
                        <span class="sr-only">{`${opLabel(it.s.operator ?? "KB", it.s.agency, cityOfId(it.s.id))}: `}</span>
                        <span class="truncate font-medium text-text">{displayStopName(it.s.name)}</span>
                        {#if it.s.symbol}
                          <span class="shrink-0 text-[11.5px] tabular-nums text-text-faint">{it.s.symbol}</span>
                        {/if}
                      </span>
                      {#if it.fav}
                        <Icon icon={StarIcon} weight="fill" class="shrink-0 text-[13px] text-primary" />
                      {/if}
                      {#if it.dist != null}
                        <span class="shrink-0 text-[11.5px] tabular-nums text-text-faint">
                          {formatDistance(it.dist)}
                        </span>
                      {/if}
                    {:else if it.kind === "line"}
                      {@const train = it.city != null && CITY[it.city].rail === true}
                      <LineBadge line={it.l.name} operator={it.l.operator} city={it.city} agency={it.l.agency} />
                      <span class="min-w-0 flex-1">
                        <span class="flex items-center gap-1 font-medium text-text">
                          {#if it.l.terminus}<Icon icon={ArrowRightIcon} size="0.88em" class="shrink-0" /><span class="sr-only">kierunek</span>{/if}
                          <span class="truncate">{it.l.terminus ? displayStopName(it.l.terminus) : `Linia ${it.l.name}`}</span>
                        </span>
                        <span class="mt-0.5 block truncate text-[11.5px] tabular-nums text-text-faint">
                          {opLabel(it.l.operator || "KB", it.l.agency, it.city)} · {it.live > 0
                            ? `${it.live} ${(train ? pociagPlural : wozPlural)(it.live)} na trasie`
                            : `brak ${train ? "pociągów" : "wozów"} na trasie`}
                        </span>
                      </span>
                    {:else if it.kind === "veh"}
                      {@const net = cityOfId(it.v.id)}
                      <LineBadge line={it.v.line || "?"} operator={it.v.operator} city={net} agency={lineAgency(net, it.v.agency, it.v.line)} />
                      <span class="min-w-0 flex-1">
                        <span class="flex items-baseline gap-1.5">
                          <span class="truncate font-medium text-text">
                            <!-- inline, not a flex item: this line sits on its row's text baseline -->
                            {#if it.v.headsign}<Icon icon={ArrowRightIcon} size="0.88em" class="inline-block align-[-0.1em]" /><span class="sr-only">kierunek</span>{/if}
                            {it.v.headsign ? displayStopName(it.v.headsign) : `Linia ${it.v.line || "?"}`}
                          </span>
                          {#if it.v.side_number}
                            <span class="shrink-0 text-[11.5px] font-medium tabular-nums text-text-mute">
                              {CITY[cityOfId(it.v.id)].rail ? "" : "#"}{it.v.side_number}
                            </span>
                          {/if}
                        </span>
                        <span class="mt-0.5 flex min-w-0 items-center gap-1.5 text-[11.5px] tabular-nums text-text-faint">
                          <span
                            class="h-1.5 w-1.5 shrink-0 rounded-full {it.v.not_started
                              ? 'bg-text-faint'
                              : 'bg-good'}"
                            aria-hidden="true"
                          ></span>
                          <span class="truncate">
                            {opLabel(it.v.operator || "KB", lineAgency(net, it.v.agency, it.v.line), net)} · {it.v.not_started
                              ? "czeka na odjazd"
                              : `na żywo${it.v.delay != null ? ` · ${delayTxt(it.v.delay)}` : ""}`}{it.v.model
                              ? ` · ${it.v.model}`
                              : ""}
                          </span>
                          {#if it.v.features?.hydrogen}{@render tag("Wodorowy", DropIcon)}{/if}
                          {#if it.v.features?.electric}{@render tag("Elektryczny", LightningIcon)}{/if}
                        </span>
                      </span>
                    {:else if it.kind === "fleet"}
                      {@render glyph(BusIcon)}
                      <span class="min-w-0 flex-1">
                        <span class="flex items-baseline gap-1.5">
                          <span class="shrink-0 font-semibold tabular-nums text-text">#{it.f.sideNumber}</span>
                          <span class="truncate text-text-mute">{it.f.model}</span>
                        </span>
                        <span class="mt-0.5 flex min-w-0 items-center gap-1.5 text-[11.5px] tabular-nums text-text-faint">
                          <span class="truncate">
                            MZK{it.f.year ? ` · ${it.f.year}` : ""} · w zajezdni
                          </span>
                          {@render tag(it.f.lengthCategory, null)}
                          {@render fuelTag(it.f.fuelType)}
                        </span>
                      </span>
                    {:else if it.kind === "addr"}
                      {@render glyph(MapPinIcon)}
                      <span class="min-w-0 flex-1">
                        <span class="block truncate font-medium text-text">{it.g.name}</span>
                        {#if it.g.detail}
                          <span class="mt-0.5 block truncate text-[11.5px] text-text-faint">{it.g.detail}</span>
                        {/if}
                      </span>
                      {#if it.dist != null}
                        <span class="shrink-0 text-[11.5px] tabular-nums text-text-faint">
                          {formatDistance(it.dist)}
                        </span>
                      {/if}
                    {:else if it.kind === "action"}
                      {@render glyph(it.a.icon)}
                      <span class="min-w-0 flex-1 truncate font-medium text-text">{it.a.label}</span>
                    {/if}
                    {#if onRouteTo && (it.kind === "stop" || it.kind === "addr")}
                      <!-- a pointer shortcut only: an option holds no focusable control, keys reach it as Shift+Enter (aria-keyshortcuts) -->
                      <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
                      <span
                        aria-hidden="true"
                        title="Trasa tutaj"
                        onclick={(e) => {
                          e.stopPropagation();
                          routeTo(it);
                        }}
                        class="tap -my-1 -mr-1 flex h-8 shrink-0 items-center gap-1 rounded-full bg-tint/8 px-2.5 text-[12px] font-medium text-text hover:bg-tint/12"
                      >
                        <Icon icon={PathIcon} class="text-[14px]" />Trasa
                      </span>
                    {/if}
                  </span>
                </div>
              {/each}
            </div>
          </div>
        {/each}
      </div>
    {/if}
  </div>
{/if}
