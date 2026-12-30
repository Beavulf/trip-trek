import { VectorTile } from "@mapbox/vector-tile";
import { PbfReader } from "pbf";
import { type MapLocation, validLocation } from "./map-location";
import type { WalkingRoute } from "./walking-route";

// Одна схема по явной команде. Номера тайлов не содержат GPS-трека или адресов.
// Только OpenFreeMap, без скачивания тайлов стандартной подложки Leaflet.
const PLANET = "https://tiles.openfreemap.org/planet";
const MAX_BYTES = 1_500_000;
const W = 1200, H = 1460;
const project = ({lat, lng}: MapLocation) => ({
  x: (lng + 180) / 360,
  y: (1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2,
});
type XY = { x: number; y: number };

export function streetFrame(points: MapLocation[]) {
  if (!points.length || points.some(p => !validLocation(p) || Math.abs(p.lat) > 85)) return null;
  let west = 1, east = 0, north = 1, south = 0;
  for (const point of points) {
    const {x,y} = project(point);
    west = Math.min(west,x); east = Math.max(east,x);
    north = Math.min(north,y); south = Math.max(south,y);
  }
  if (east - west > 0.02 || south - north > 0.02) return null;
  const scale = Math.min((W-180)/(east-west), (H-180)/(south-north), 2 ** 26);
  const x = (east+west)/2 - W/2/scale, y = (south+north)/2 - H/2/scale;
  if (x < 0 || y < 0 || x + W/scale >= 1 || y + H/scale >= 1) return null;
  for (let z=14; z>=7; z--) {
    const n = 2 ** z;
    const x0 = Math.floor(x*n), x1 = Math.floor((x+W/scale)*n);
    const y0 = Math.floor(y*n), y1 = Math.floor((y+H/scale)*n);
    if ((x1-x0+1)*(y1-y0+1) > 6) continue;
    const tiles: XY[] = [];
    for (let i=x0;i<=x1;i++) for (let j=y0;j<=y1;j++) tiles.push({x:i, y:j});
    return { z, tiles, unit: scale/n, xy: (p: XY) => ({x: (p.x-x)*scale, y: (p.y-y)*scale}) };
  }
  return null;
}

type Frame = NonNullable<ReturnType<typeof streetFrame>>;
type Context = CanvasRenderingContext2D;
async function read(url: string, signal: AbortSignal, cap: number) {
  const res = await fetch(url, { signal, redirect:"error", credentials:"omit", cache:"no-store", referrerPolicy:"origin" });
  if (!res.ok || !res.body || Number(res.headers.get("content-length")) > cap) throw Error("Нет тайла");
  const reader = res.body.getReader();
  const bytes = new Uint8Array(cap);
  let length = 0;
  for (;;) {
    const chunk = await reader.read();
    if (chunk.done) return bytes.subarray(0,length);
    if (length + chunk.value.length > cap) {
      await reader.cancel();
      throw Error("Слишком большой тайл");
    }
    bytes.set(chunk.value,length);
    length += chunk.value.length;
  }
}

function polyline(ctx: Context, xy: XY[]) {
  ctx.beginPath();
  xy.forEach(({x,y},i) => i ? ctx.lineTo(x,y) : ctx.moveTo(x,y));
}

function paintTile(ctx: Context, grid: Frame, tile: XY, vector: VectorTile, labels: Map<string,XY>) {
  const base = grid.xy({x: tile.x / 2 ** grid.z, y: tile.y / 2 ** grid.z});
  const size = grid.unit;
  ctx.save();
  ctx.beginPath();
  ctx.rect(Math.floor(base.x), Math.floor(base.y), Math.ceil(size)+1, Math.ceil(size)+1);
  ctx.clip();
  let roads = 0;
  for (const key of ["park","water","waterway","transportation","transportation_name"]) {
    const layer = vector.layers[key];
    if (!layer) continue;
    for (let i=0; i<Math.min(layer.length, 10000); i++) {
      const feature = layer.feature(i);
      if (feature.type === 1) continue;
      const name = String(feature.properties.name || "").trim();
      const names = key === "transportation_name";
      if (names && (!name || name.length>26 || labels.has(name) || labels.size>800)) continue;
      const factor = size / feature.extent;
      const kind = feature.properties.class;
      for (const segment of feature.loadGeometry()) {
        if (!segment.length) continue;
        const xy = segment.map(p => ({x:base.x+p.x*factor, y:base.y+p.y*factor}));
        if (names) { labels.set(name, xy[Math.floor(xy.length/2)]); break; }
        polyline(ctx,xy);
        if (key === "water" || key === "park") {
          ctx.fillStyle = key === "water" ? "#a5d6ef" : "#cbe3bd";
          ctx.fill();
        } else {
          const water = key === "waterway";
          if (!water) roads++;
          ctx.lineWidth = water ? 4 : kind === "path" ? 2 : kind === "primary" || kind === "trunk" ? 12 : 6;
          ctx.strokeStyle = water ? "#a5d6ef" : kind === "rail" ? "#b9b8b2" : kind === "path" ? "#c0b9a9" : "#ffffff";
          ctx.stroke();
        }
      }
    }
  }
  ctx.restore();
  return roads;
}

function overlay(ctx: Context, frame: Frame, route: WalkingRoute, points: MapLocation[], labels: Map<string, XY>) {
  const pixel = (p: MapLocation) => frame.xy(project(p));
  const path = route.path.map(pixel);
  const stops = points.map(pixel);
  ctx.textAlign = "center"; ctx.textBaseline = "middle";
  ctx.font = "500 22px system-ui, sans-serif";
  const used = stops.map(p => ({...p,w:70}));
  for (const [name,p] of labels) {
    const w = ctx.measureText(name).width + 20;
    if (p.x < w/2 || p.x > W-w/2 || p.y<35 || p.y>H-42) continue;
    if (used.some(t=> Math.abs(t.x-p.x)<(t.w+w)/2 && Math.abs(t.y-p.y)<75)) continue;
    ctx.lineWidth = 5; ctx.strokeStyle = "#f8f6ef"; ctx.strokeText(name,p.x,p.y);
    ctx.fillStyle = "#57564f"; ctx.fillText(name,p.x,p.y);
    used.push({...p,w});
  }
  polyline(ctx,path);
  ctx.strokeStyle = "#ffffff"; ctx.lineWidth = 16; ctx.stroke();
  ctx.strokeStyle = "#0369a1"; ctx.lineWidth = 9; ctx.stroke();
  ctx.font = "bold 28px system-ui, sans-serif";
  const placed: XY[] = [];
  stops.forEach((p,i) => {
    let spot = p;
    for (let n=0;n<36 && placed.some(v=>Math.hypot(v.x-spot.x,v.y-spot.y)<59);n++) {
      const r=(1+Math.floor(n/10))*62;
      const x=p.x+Math.cos(n*0.63)*r, y=p.y+Math.sin(n*0.63)*r;
      if (x>=34 && x<=W-34 && y>=34 && y<=H-34) spot={x,y};
    }
    placed.push(spot);
    if (spot !== p) {
      polyline(ctx,[p,spot]); ctx.strokeStyle="#224a50"; ctx.lineWidth=3; ctx.stroke();
    }
    ctx.beginPath(); ctx.arc(spot.x,spot.y,26,0,Math.PI*2);
    ctx.fillStyle=i===0?"#ae4319":"#0e5960"; ctx.fill();
    ctx.strokeStyle="#ffffff"; ctx.lineWidth=4; ctx.stroke();
    ctx.fillStyle="#ffffff"; ctx.fillText(String(i+1),spot.x,spot.y);
  });
}

export async function renderOfflineStreets(route: WalkingRoute, points: MapLocation[], signal: AbortSignal): Promise<string | null> {
  const frame = streetFrame([...route.path,...points]);
  if (!frame || signal.aborted) return null;
  const abort = new AbortController();
  const timer = setTimeout(()=>abort.abort(), 9000);
  const stop = () => abort.abort();
  signal.addEventListener("abort",stop,{once:true});
  try {
    const meta = JSON.parse(new TextDecoder().decode(await read(PLANET,abort.signal,128000)));
    const pattern = meta?.tiles?.[0];
    if (typeof pattern !== "string" || !/^https:\/\/tiles\.openfreemap\.org\/planet\/[\w-]+\/\{z\}\/\{x\}\/\{y\}\.pbf$/.test(pattern)) return null;
    const canvas = document.createElement("canvas");
    canvas.width=W; canvas.height=H;
    const ctx = canvas.getContext("2d", {alpha:false});
    if (!ctx) return null;
    ctx.fillStyle = "#eeeae0"; ctx.fillRect(0,0,W,H);
    ctx.lineCap="round"; ctx.lineJoin="round";
    const labels = new Map<string, XY>();
    let roads = 0;
    for (let i=0;i<frame.tiles.length;i+=3) {
      const tiles = frame.tiles.slice(i,i+3);
      const data = await Promise.all(tiles.map(tile=>read(pattern.replace("{z}",String(frame.z)).replace("{x}",String(tile.x)).replace("{y}",String(tile.y)),abort.signal,MAX_BYTES)));
      for (let j=0;j<tiles.length;j++) {
        if (abort.signal.aborted) return null;
        roads += paintTile(ctx,frame,tiles[j],new VectorTile(new PbfReader(data[j])),labels);
        await new Promise(resolve=>setTimeout(resolve,0));
      }
    }
    if (!roads || abort.signal.aborted) return null;
    overlay(ctx,frame,route,points,labels);
    for (const q of [0.87,0.64,0.46]) {
      const data = canvas.toDataURL("image/webp", q);
      if (data.length < 235000 && data.startsWith("data:image/")) return data;
    }
  } catch { /* Схема пройденных улиц останется доступна по геометрии Valhalla. */ }
  finally {
    clearTimeout(timer);
    signal.removeEventListener("abort",stop);
    abort.abort();
  }
  return null;
}
