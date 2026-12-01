import { useId } from "react";
// design-owner: client:Firebreak because fictional prototype product identity; rules in docs/DESIGN.md.
type LatLng = [number, number];
interface Bbox {
  minLat: number;
  maxLat: number;
  minLng: number;
  maxLng: number;
}

export interface MapUnit {
  id: string;
  name: string;
  status: string;
  stale: boolean;
  latest: { lat: number; lng: number; recorded_at: string; source: string } | null;
  trail: Array<{ lat: number; lng: number; recorded_at: string }>;
}

export interface MapFeature {
  id: string;
  kind: string;
  label: string;
  lat: number;
  lng: number;
}

const SITE_BBOX: Bbox = { minLat: 40.0101, maxLat: 40.0144, minLng: -75.0204, maxLng: -75.0122 };

function projector(b: Bbox, width: number) {
  const k = Math.cos((((b.minLat + b.maxLat) / 2) * Math.PI) / 180);
  const height = Math.round((width * (b.maxLat - b.minLat)) / ((b.maxLng - b.minLng) * k));
  const p = (lat: number, lng: number): [number, number] => [((lng - b.minLng) / (b.maxLng - b.minLng)) * width, ((b.maxLat - lat) / (b.maxLat - b.minLat)) * height];
  return { p, height };
}

const unitColor = (u: MapUnit, focus?: string | null) => (u.stale ? "#62666c" : u.id === focus || ["assigned", "en_route", "on_scene"].includes(u.status) ? "#c2410c" : u.status === "busy" ? "#b42318" : "#17191e");

export function SiteMap({
  geo,
  units = [],
  features = [],
  selected,
  onSelect,
  highlightFeature,
  mode = "fleet",
  label,
}: {
  geo: { bbox: Bbox; stations: Record<string, { name: string; lat: number; lng: number }>; harbor: { name: string; lat: number; lng: number }; roads: LatLng[][]; river: LatLng[] };
  units?: MapUnit[];
  features?: MapFeature[];
  selected?: string | null;
  onSelect?: (id: string) => void;
  highlightFeature?: string | null;
  mode?: "fleet" | "site";
  label?: string;
}) {
  const hatchId = useId();
  const W = 1000;
  const bbox = mode === "site" ? SITE_BBOX : geo.bbox;
  const { p, height: H } = projector(bbox, W);
  const scale = mode === "site" ? 3.2 : 1;
  const line = (pts: LatLng[]) => pts.map(([a, b]) => p(a, b).map((n) => n.toFixed(1)).join(",")).join(" ");
  const buildings = features.filter((f) => f.kind === "building");
  const access = features.filter((f) => f.kind === "access");
  const siteCenter = features.length ? { lat: features.reduce((s, f) => s + f.lat, 0) / features.length, lng: features.reduce((s, f) => s + f.lng, 0) / features.length } : null;
  const fence = siteCenter
    ? [
        [siteCenter.lat + 0.0019, siteCenter.lng - 0.0034],
        [siteCenter.lat + 0.0019, siteCenter.lng + 0.0019],
        [siteCenter.lat - 0.0021, siteCenter.lng + 0.0019],
        [siteCenter.lat - 0.0021, siteCenter.lng - 0.0034],
      ]
    : null;
  const r = (n: number) => n;

  return (
    <div className={`map-wrap map-${mode}`}>
      <svg viewBox={`0 0 ${W} ${H}`} role={onSelect ? "group" : "img"} aria-label={label ?? (mode === "site" ? "Fictional site plan" : "Simulated fleet map")}>
        <defs>
          <pattern id={hatchId} width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <line x1="0" y1="0" x2="0" y2="8" stroke="#d9d4c8" strokeWidth="3" />
          </pattern>
        </defs>
        <rect width={W} height={H} fill="#ebe8e0" />
        <polyline points={line(geo.river)} fill="none" stroke="#c9d6df" strokeWidth={28 * scale} strokeLinecap="round" strokeLinejoin="round" />
        {geo.roads.map((rd, i) => (
          <g key={i}>
            <polyline points={line(rd)} fill="none" stroke="#d4cfc3" strokeWidth={13 * scale} strokeLinecap="round" strokeLinejoin="round" />
            <polyline points={line(rd)} fill="none" stroke="#fbfaf7" strokeWidth={9 * scale} strokeLinecap="round" strokeLinejoin="round" />
          </g>
        ))}
        {fence && <polygon points={line(fence as LatLng[])} fill={`url(#${hatchId})`} stroke="#9a9488" strokeDasharray="6 4" strokeWidth={1.5} opacity={0.9} />}
        {buildings.map((b) => {
          const [x, y] = p(b.lat, b.lng);
          const w = r(mode === "site" ? 170 : 30);
          const h = r(mode === "site" ? 100 : 20);
          const hl = b.id === highlightFeature;
          const left = x - w / 2;
          const right = x + w / 2;
          const top = y - h / 2;
          const bottom = y + h / 2;
          return (
            <g key={b.id} data-feature={b.id}>
              {mode === "site" && (
                <g aria-hidden="true" strokeLinejoin="round">
                  <path d={`M ${left} ${bottom} H ${right} L ${right + 12} ${bottom + 11} H ${left + 12} Z`} fill={hl ? "#e1b39c" : "#bfb9ac"} />
                  <path d={`M ${right} ${top} l 12 11 V ${bottom + 11} L ${right} ${bottom} Z`} fill={hl ? "#bd7959" : "#a5a094"} />
                </g>
              )}
              <rect x={x - w / 2} y={y - h / 2} width={w} height={h} rx={3} fill={hl ? "#fdeee6" : "#f7f5f0"} stroke={hl ? "#c2410c" : "#5d626b"} strokeWidth={hl ? 3 : 1.5} />
              <text className="map-building-text" x={x} y={y + (mode === "site" ? 6 : 4)} textAnchor="middle" fontSize={mode === "site" ? 22 : 11} fontWeight={650} fill={hl ? "#9a3412" : "#17191e"}>
                {mode === "site" ? b.label : b.label.replace("Building ", "B")}
              </text>
              {hl && mode === "site" && (
                <text className="map-reported-text" x={x} y={y + h / 2 + 34} textAnchor="middle" fontSize={17} fontWeight={700} fill="#9a3412">
                  ● reported location
                </text>
              )}
            </g>
          );
        })}
        {access.map((a) => {
          const [x, y] = p(a.lat, a.lng);
          const s = mode === "site" ? 16 : 7;
          return (
            <g key={a.id} data-feature={a.id}>
              <polygon points={`${x},${y - s} ${x + s},${y} ${x},${y + s} ${x - s},${y}`} fill={a.id === highlightFeature ? "#c2410c" : "#1d4e89"} />
              <text className="map-access-text" x={x + s + 6} y={y + 5} fontSize={mode === "site" ? 18 : 11} fontWeight={650} fill="#1d4e89">
                {a.label} · access
              </text>
            </g>
          );
        })}
        {mode === "fleet" &&
          Object.values(geo.stations).map((s) => {
            const [x, y] = p(s.lat, s.lng);
            return (
              <g key={s.name}>
                <rect x={x - 6} y={y - 6} width={12} height={12} fill="#fff" stroke="#17191e" strokeWidth={1.5} />
                <text x={x + 10} y={y - 8} fontSize={10.5} fill="#5d626b">
                  {s.name}
                </text>
              </g>
            );
          })}
        {mode === "fleet" && (
          <text x={p(geo.harbor.lat, geo.harbor.lng)[0] + 10} y={p(geo.harbor.lat, geo.harbor.lng)[1] + 22} fontSize={10.5} fill="#5d626b">
            {geo.harbor.name}
          </text>
        )}
        {units.map((u) => {
          if (!u.latest) return null;
          const color = unitColor(u, selected);
          const trail = u.trail.length > 1 && (u.id === selected || ["assigned", "en_route", "on_scene"].includes(u.status));
          return (
            <g key={u.id}>
              {trail && <polyline points={u.trail.map((t) => p(t.lat, t.lng).map((n) => n.toFixed(1)).join(",")).join(" ")} fill="none" stroke={color} strokeWidth={3} strokeDasharray="2 5" strokeLinecap="round" opacity={0.75} />}
              {trail &&
                u.trail.slice(0, -1).map((t, i) => {
                  const [x, y] = p(t.lat, t.lng);
                  return <circle key={i} cx={x} cy={y} r={2.5} fill={color} opacity={0.5} />;
                })}
            </g>
          );
        })}
        {units.map((u) => {
          if (!u.latest) return null;
          const [x, y] = p(u.latest.lat, u.latest.lng);
          const color = unitColor(u, selected);
          const isSel = u.id === selected;
          const short = u.name.replace("Engine ", "E").replace("Watch ", "W");
          return (
            <g
              key={u.id}
              className={onSelect ? "unit-marker selectable" : "unit-marker"}
              data-unit={u.id}
              transform={`translate(${x.toFixed(1)},${y.toFixed(1)})`}
              onClick={() => onSelect?.(u.id)}
              role={onSelect ? "button" : undefined}
              tabIndex={onSelect ? 0 : undefined}
              aria-label={`${u.name}${u.stale ? " (stale telemetry)" : ""}`}
              aria-pressed={onSelect ? isSel : undefined}
              onKeyDown={(e) => {
                if (onSelect && (e.key === "Enter" || e.key === " ")) {
                  e.preventDefault();
                  onSelect(u.id);
                }
              }}
            >
              {isSel && <circle r={21} fill="none" stroke={color} strokeWidth={2} opacity={0.5} />}
              <circle r={14} fill={u.stale ? "#fff" : color} stroke={color} strokeWidth={2} strokeDasharray={u.stale ? "3 3" : undefined} />
              <text y={4} textAnchor="middle" fontSize={11} fontWeight={750} fill={u.stale ? color : "#fff"}>
                {short}
              </text>
              <text y={-20} textAnchor="middle" fontSize={11} fontWeight={650} fill={color === "#c2410c" ? "#9a3412" : color}>
                {u.stale ? `${u.name} · stale` : u.name}
              </text>
            </g>
          );
        })}
      </svg>
      {mode === "site" ? (
        <div className="map-legend">
          <span className="sim">SIM</span>
          <span className="muted">Fictional site plan</span>
        </div>
      ) : (
      <div className="map-legend">
        <span className="sim">SIM</span>
        <span>
          <i style={{ background: "#c2410c" }} />
          Assigned
        </span>
        <span>
          <i style={{ background: "#17191e" }} />
          Available
        </span>
        <span>
          <i style={{ background: "#fff", border: "1.5px dashed #62666c" }} />
          Stale fix
        </span>
        <span className="muted">Fictional coordinates</span>
      </div>
      )}
    </div>
  );
}
