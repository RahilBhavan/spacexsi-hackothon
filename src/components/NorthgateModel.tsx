import { useState, type CSSProperties } from "react";
import { Sim } from "./ui";

function em(value: number) {
  return `${value}em`;
}

type Material = "concrete" | "steel" | "dark" | "glass" | "paint" | "trim" | "light";
type Part = { x: number; y: number; w: number; d: number; h: number; z?: number; material: Material };
type SolidStyle = CSSProperties & { "--width": string; "--depth": string; "--height": string };

function Solid({ x, y, w, d, h, z = 0, material }: Part) {
  const style: SolidStyle = {
    left: em(x), top: em(y), width: em(w), height: em(d),
    transform: `translateZ(${em(z)})`,
    "--width": em(w), "--depth": em(d), "--height": em(h),
  };
  return (
    <div className={`model-solid model-${material}`} style={style}>
      <i className="solid-roof" />
      <i className="solid-front" />
      <i className="solid-side" />
    </div>
  );
}

const BUILDINGS: Part[] = [
  { x: 28, y: 27, w: 202, d: 99, h: 58, material: "concrete" },
  { x: 25, y: 24, w: 208, d: 105, h: 6, z: 58, material: "steel" },
  { x: 248, y: 183, w: 149, d: 81, h: 34, material: "concrete" },
  { x: 246, y: 180, w: 153, d: 86, h: 5, z: 34, material: "steel" },
];

const ENGINE: Part[] = [
  { x: 0, y: 0, w: 103, d: 31, h: 8, z: 8, material: "dark" },
  { x: 0, y: 0, w: 67, d: 31, h: 27, z: 16, material: "paint" },
  { x: 68, y: 0, w: 34, d: 31, h: 32, z: 16, material: "paint" },
  { x: 73, y: 1, w: 30, d: 29, h: 12, z: 32, material: "glass" },
  { x: 67, y: -1, w: 37, d: 33, h: 4, z: 47, material: "trim" },
  { x: 101, y: -2, w: 5, d: 35, h: 5, z: 9, material: "trim" },
  { x: 68, y: 30, w: 32, d: 2, h: 3, z: 23, material: "trim" },
  { x: 1, y: 30, w: 65, d: 2, h: 3, z: 16, material: "trim" },
  { x: 102, y: 3, w: 2, d: 7, h: 5, z: 20, material: "light" },
  { x: 102, y: 22, w: 2, d: 7, h: 5, z: 20, material: "light" },
  { x: 80, y: 3, w: 7, d: 25, h: 4, z: 51, material: "light" },
  { x: 6, y: 3, w: 54, d: 12, h: 4, z: 43, material: "dark" },
  ...[17, 27].map((y): Part => ({ x: 4, y, w: 59, d: 2, h: 2, z: 44, material: "trim" })),
  ...[7, 16, 25, 34, 43, 52, 61].map((x): Part => ({ x, y: 17, w: 2, d: 11, h: 2, z: 44, material: "trim" })),
];

export function NorthgateModel() {
  const [turned, setTurned] = useState(false);
  return (
    <figure className="model-stage">
      <div className={`model-view${turned ? " model-turned" : ""}`} aria-hidden="true">
        <div className="model-world">
          <div className="model-shadow" />
          <Solid x={0} y={0} w={432} d={290} h={18} z={-18} material="dark" />
          <div className="model-ground">
            <div className="model-perimeter" />
            <div className="model-lane" />
            <div className="model-entry" />
            <div className="model-parking" />
            <span className="model-label label-northgate">NORTHGATE</span>
            <span className="model-label label-gate">GATE A</span>
          </div>

          {BUILDINGS.map((part) => <Solid key={`${part.x}:${part.z ?? 0}`} {...part} />)}
          {[46, 76, 106, 136, 166, 196].map((x) => (
            <Solid key={x} x={x} y={125} w={18} d={3} h={18} material="dark" />
          ))}
          {[265, 297, 329, 361].map((x) => (
            <Solid key={x} x={x} y={263} w={18} d={3} h={14} material="dark" />
          ))}
          {[56, 113, 170].map((x) => (
            <Solid key={x} x={x} y={49} w={24} d={16} h={8} z={64} material="trim" />
          ))}
          {[281, 337].map((x) => (
            <Solid key={x} x={x} y={205} w={25} d={14} h={6} z={39} material="trim" />
          ))}
          {[64, 112].map((y) => <Solid key={y} x={372} y={y} w={5} d={5} h={21} material="trim" />)}
          <span className="model-label label-b2">02</span>
          <span className="model-label label-b3">03</span>

          <div className="model-engine">
            {ENGINE.map((part) => <Solid key={`${part.x}:${part.y}:${part.z}`} {...part} />)}
            {[12, 78].map((x) => <i key={x} className="engine-wheel" style={{ left: em(x) }} />)}
            {[8, 29, 50].map((x) => <i key={x} className="engine-door" style={{ left: em(x) }} />)}
            <i className="engine-number">2</i>
          </div>
        </div>
      </div>
      <figcaption className="model-caption">
        <span><b>Northgate site model</b><span className="model-legend">Illustrative · Buildings 2 and 3, Gate A, Engine 2</span></span>
        <span className="row">
          <Sim />
          <button type="button" className="model-turn" aria-pressed={turned} onClick={() => setTurned(!turned)}>
            <span aria-hidden="true">↻</span> Rotate view
          </button>
        </span>
      </figcaption>
    </figure>
  );
}
