import { useMemo, useState } from "react";
import type { ModelShape } from "../lib/types";
import { Badge, Button } from "./ui";
import { Icon } from "./Icon";

const NODE_COLORS = ["#5948df", "#1769b5", "#087e72", "#9b5b0a", "#7c3aed", "#0e7490"];

type Position = { x: number; y: number };

function layout(model: ModelShape, width: number, height: number): Map<string, Position> {
  const positions = new Map<string, Position>();
  const screens = model.screens;
  const cx = width / 2;
  const cy = height / 2 + 14;
  if (screens.length === 1) {
    const only = screens[0];
    if (only !== undefined) positions.set(only.id, { x: cx, y: cy });
    return positions;
  }
  if (screens.length === 2) {
    const first = screens[0];
    const second = screens[1];
    if (first !== undefined) positions.set(first.id, { x: cx - 190, y: cy });
    if (second !== undefined) positions.set(second.id, { x: cx + 190, y: cy });
    return positions;
  }
  const radiusX = Math.max(190, Math.min(300, 110 + screens.length * 26));
  const radiusY = Math.min(150, 96 + screens.length * 8);
  screens.forEach((screen, index) => {
    const angle = (2 * Math.PI * index) / Math.max(1, screens.length) - Math.PI / 2;
    positions.set(screen.id, { x: cx + radiusX * Math.cos(angle), y: cy + radiusY * Math.sin(angle) });
  });
  return positions;
}

export function GraphView({ model, selected, onSelect }: { model: ModelShape; selected: string | null; onSelect: (id: string | null) => void }) {
  const [zoom, setZoom] = useState(1);
  const width = 840;
  const height = 420;
  const positions = useMemo(() => layout(model, width, height), [model]);
  const colorOf = useMemo(() => {
    const map = new Map<string, string>();
    model.screens.forEach((screen, index) => map.set(screen.id, NODE_COLORS[index % NODE_COLORS.length] ?? NODE_COLORS[0] ?? "#5948df"));
    return map;
  }, [model]);
  const edges = useMemo(() => {
    const groups = new Map<string, { from: string; to: string; count: number; transitions: ModelShape["transitions"] }>();
    for (const transition of model.transitions) {
      const key = `${transition.from}->${transition.to}`;
      const existing = groups.get(key);
      if (existing === undefined) {
        groups.set(key, { from: transition.from, to: transition.to, count: 1, transitions: [transition] });
      } else {
        existing.count += 1;
        existing.transitions.push(transition);
      }
    }
    return Array.from(groups.values());
  }, [model]);

  const selectedScreen = model.screens.find((screen) => screen.id === selected) ?? null;
  const transitionsForSelected = selectedScreen === null
    ? []
    : model.transitions.filter((transition) => transition.from === selectedScreen.id || transition.to === selectedScreen.id);

  return (
    <div className="graph-shell">
      <div className="graph-toolbar">
        <div className="legend">
          <Badge tone="accent" icon="graph">
            {model.screens.length} screen{model.screens.length === 1 ? "" : "s"}
          </Badge>
          <Badge tone="info" icon="swap">
            {model.transitions.length} transition{model.transitions.length === 1 ? "" : "s"}
          </Badge>
          <span className="note">Click a node to focus its transitions.</span>
        </div>
        <div className="graph-zoom" role="group" aria-label="Graph zoom controls">
          <Button variant="ghost" aria-label="Zoom out" title="Zoom out" onClick={() => setZoom((value) => Math.max(0.8, Number((value - 0.15).toFixed(2))))} disabled={zoom <= 0.8}>
            <Icon name="minus" size={16} />
          </Button>
          <span className="zoom-value">{Math.round(zoom * 100)}%</span>
          <Button variant="ghost" aria-label="Zoom in" title="Zoom in" onClick={() => setZoom((value) => Math.min(1.6, Number((value + 0.15).toFixed(2))))} disabled={zoom >= 1.6}>
            <Icon name="plus" size={16} />
          </Button>
          <Button variant="ghost" aria-label="Reset zoom" title="Reset zoom" onClick={() => setZoom(1)}>
            <Icon name="reset" size={16} />
          </Button>
        </div>
      </div>
      <div className="graph-wrap">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          role="img"
          aria-label={`Interactive state-transition graph: ${model.screens.length} screens and ${model.transitions.length} transitions`}
          className="graph"
        >
          <defs>
            <pattern id="graph-dots" width="22" height="22" patternUnits="userSpaceOnUse">
              <circle cx="1.5" cy="1.5" r="1.1" fill="#dfe3f3" />
            </pattern>
          </defs>
          <rect x="0" y="0" width={width} height={height} fill="url(#graph-dots)" />
          <g transform={`translate(${width / 2} ${height / 2}) scale(${zoom}) translate(${-width / 2} ${-height / 2})`}>
            {edges.map((edge) => {
              const from = positions.get(edge.from);
              const to = positions.get(edge.to);
              if (from === undefined || to === undefined) return null;
              const active = selected === null || selected === edge.from || selected === edge.to;
              const color = colorOf.get(edge.from) ?? "#5948df";
              const markerId = `edge-arrow-${color.replace("#", "")}`;
              return (
                <g key={`${edge.from}->${edge.to}`} className={active ? "edge active" : "edge"}>
                  <defs>
                    <marker id={markerId} viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                      <path d="M 0 0 L 10 5 L 0 10 z" fill={color} />
                    </marker>
                  </defs>
                  {edge.from === edge.to ? (
                    <>
                      <path
                        d={`M ${from.x - 14} ${from.y - 32} C ${from.x - 70} ${from.y - 108}, ${from.x + 70} ${from.y - 108}, ${from.x + 14} ${from.y - 32}`}
                        fill="none"
                        stroke={color}
                        strokeOpacity={active ? 0.95 : 0.22}
                        strokeWidth={active ? 2.2 : 1.2}
                        strokeDasharray={active ? "7 5" : undefined}
                        markerEnd={`url(#${markerId})`}
                        onClick={() => onSelect(edge.from)}
                      />
                      <text x={from.x} y={from.y - 92} textAnchor="middle" className="edge-label" opacity={active ? 1 : 0.35}>
                        {edge.count} transition{edge.count === 1 ? "" : "s"}
                      </text>
                    </>
                  ) : (
                    <>
                      {(() => {
                        const dx = to.x - from.x;
                        const dy = to.y - from.y;
                        const length = Math.max(1, Math.hypot(dx, dy));
                        const curve = 30;
                        const nx = -dy * (curve / length);
                        const ny = dx * (curve / length);
                        const midX = (from.x + to.x) / 2;
                        const midY = (from.y + to.y) / 2;
                        const startX = from.x + (dx / length) * 74;
                        const startY = from.y + (dy / length) * 30;
                        const endX = to.x - (dx / length) * 78;
                        const endY = to.y - (dy / length) * 32;
                        const path = `M ${startX} ${startY} Q ${midX + nx} ${midY + ny} ${endX} ${endY}`;
                        return (
                          <>
                            <path
                              d={path}
                              fill="none"
                              stroke={color}
                              strokeOpacity={active ? 0.9 : 0.2}
                              strokeWidth={active ? 2.2 : 1.2}
                              strokeDasharray={active ? "7 5" : undefined}
                              markerEnd={`url(#${markerId})`}
                              onClick={() => onSelect(edge.from)}
                            />
                            <text x={midX + nx * 1.5} y={midY + ny * 1.5} textAnchor="middle" className="edge-label" opacity={active ? 1 : 0.3}>
                              {edge.count}
                            </text>
                          </>
                        );
                      })()}
                    </>
                  )}
                </g>
              );
            })}
            {model.screens.map((screen) => {
              const position = positions.get(screen.id);
              if (position === undefined) return null;
              const isSelected = selected === screen.id;
              const color = colorOf.get(screen.id) ?? "#5948df";
              const isInitial = screen.id === model.initialScreen;
              return (
                <g
                  key={screen.id}
                  transform={`translate(${position.x}, ${position.y})`}
                  className={isSelected ? "node selected" : "node"}
                  onClick={() => onSelect(isSelected ? null : screen.id)}
                  role="button"
                  tabIndex={0}
                  aria-label={`Screen ${screen.title}, kind ${screen.kind}${isInitial ? ", initial screen" : ""}`}
                  aria-pressed={isSelected}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      onSelect(isSelected ? null : screen.id);
                    }
                  }}
                >
                  {isSelected && <rect x={-88} y={-38} width={176} height={76} rx={20} fill={color} opacity={0.16} className="node-halo" />}
                  <rect
                    x={-78}
                    y={-28}
                    width={156}
                    height={56}
                    rx={16}
                    fill={isSelected ? color : "#ffffff"}
                    stroke={color}
                    strokeOpacity={isSelected ? 1 : 0.55}
                    strokeWidth={1.6}
                  />
                  <text textAnchor="middle" y={-2} className="node-title" fill={isSelected ? "#ffffff" : "#19233e"}>
                    {screen.title.length > 20 ? `${screen.title.slice(0, 19)}…` : screen.title}
                  </text>
                  <text textAnchor="middle" y={14} className="node-kind" fill={isSelected ? "#ede9fe" : "#59647a"}>
                    {screen.kind}
                    {isInitial ? " · initial" : ""}
                  </text>
                </g>
              );
            })}
          </g>
        </svg>
      </div>
      {selectedScreen !== null ? (
        <div className="graph-detail" aria-live="polite">
          <div className="graph-detail-head">
            <div>
              <strong>{selectedScreen.title}</strong>
              <span className="note">
                {" "}
                · kind {selectedScreen.kind} · id <code>{selectedScreen.id}</code> · elements {selectedScreen.elements.length}
              </span>
            </div>
            <Button variant="secondary" onClick={() => onSelect(null)}>
              Clear focus
            </Button>
          </div>
          {transitionsForSelected.length === 0 ? (
            <p className="note">No recorded transitions touch this screen.</p>
          ) : (
            <ul className="graph-transition-list">
              {transitionsForSelected.map((transition) => (
                <li key={transition.id}>
                  <Badge tone={transition.from === selectedScreen.id ? "accent" : "info"}>
                    {transition.from === selectedScreen.id ? "out" : "in"}
                  </Badge>
                  <span>
                    <code>{transition.id}</code> · {model.actions.find((action) => action.id === transition.actionId)?.label ?? transition.actionId}
                  </span>
                  <span className="note">
                    {model.screens.find((screen) => screen.id === transition.from)?.title ?? transition.from} →{" "}
                    {model.screens.find((screen) => screen.id === transition.to)?.title ?? transition.to}
                    {transition.guards.length > 0 && ` · guard ${transition.guards.join(" & ")}`}
                    {transition.message !== null && ` · “${transition.message.text}”`}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : (
        <p className="note graph-hint">
          Click a screen node to highlight its incoming and outgoing transitions; edge labels count transitions between two
          screens.
        </p>
      )}
    </div>
  );
}
