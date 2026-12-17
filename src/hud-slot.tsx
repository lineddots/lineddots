// A movable HUD slot: wraps one HUD piece and applies its saved layout
// (offset, scale, visibility) from settings.hudLayout. The wrapper fills the
// HUD root so the piece inside keeps its own absolute corner anchor, and the
// offset shifts that anchor by a percent of the screen.
import type { PointerEvent as ReactPointerEvent, ReactNode } from 'react';
import { DEFAULT_HUD_LAYOUT, HUD_ELEMENTS, type HudElementId, type HudLayout } from './hud-config';

export function HudSlot({
  id,
  layout,
  children,
  editing = false,
  selected = false,
  onPointerDown,
}: {
  id: HudElementId;
  layout: HudLayout;
  children: ReactNode;
  editing?: boolean; // HUD editor preview: enables the drag/select affordance
  selected?: boolean;
  onPointerDown?: (e: ReactPointerEvent<HTMLDivElement>) => void;
}) {
  const meta = HUD_ELEMENTS.find((e) => e.id === id)!;
  const el = layout[id] ?? DEFAULT_HUD_LAYOUT[id];
  if (el.hidden) return null;
  return (
    <div
      className={`hud-slot${editing ? ' is-editing' : ''}${selected ? ' is-sel' : ''}`}
      data-hud-slot={id}
      style={{
        position: 'absolute',
        left: `${el.x}%`,
        top: `${el.y}%`,
        width: '100%',
        height: '100%',
        transform: el.scale !== 1 ? `scale(${el.scale})` : undefined,
        transformOrigin: meta.origin,
      }}
      onPointerDown={onPointerDown}
    >
      {children}
    </div>
  );
}
