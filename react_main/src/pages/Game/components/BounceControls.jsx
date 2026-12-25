import React, { useLayoutEffect, useRef } from "react";
import { Button, Typography } from "@mui/material";
import { BOUNCE_MODE_INFO } from "shared/bounceMaps";

const bindings = {
  ArrowUp: "up", KeyW: "up",
  ArrowDown: "down", KeyS: "down",
  ArrowLeft: "left", KeyA: "left",
  ArrowRight: "right", KeyD: "right",
  KeyX: "heavy", Space: "heavy", ShiftLeft: "heavy", ShiftRight: "heavy",
  KeyZ: "special", KeyY: "special",
};
const actions = ["up", "down", "left", "right", "heavy", "special"];

function keyCode(event) {
  if (event.code && event.code !== "Unidentified") return event.code;
  if (event.key === " ") return "Space";
  if (event.key === "Shift") return "ShiftLeft";
  return event.key?.length === 1 ? `Key${event.key.toUpperCase()}` : event.key;
}

function ownsInput(target) {
  return target?.isContentEditable ||
    target?.closest?.("input, textarea, select, [role=combobox], [role=slider], [role=menu], [role=listbox], [role=dialog]");
}

// Retained site views can keep a dialog portal mounted under a hidden parent.
// Only an overlay with an actual box on this screen should block game keys.
function visibleModal() {
  return Array.from(document.querySelectorAll(".MuiModal-root")).some(
    (element) => element.getClientRects().length && getComputedStyle(element).visibility !== "hidden"
  );
}

function HoldButton({ action, children, change }) {
  const release = (event) => change.current?.(event.pointerId, null);
  return (
    <Button
      className={`bounce-touch-btn bounce-touch-${action}`}
      aria-label={action === "special" ? children : action}
      variant="outlined"
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        change.current?.(event.pointerId, action);
      }}
      onPointerUp={release}
      onPointerCancel={release}
      onLostPointerCapture={release}
      onContextMenu={(event) => event.preventDefault()}
    >
      {children}
    </Button>
  );
}

// Keyboard and touch both send the same six buttons. A release belongs to
// one physical key or finger, including when two keys map to the same action.
export default function BounceControls({ active, mode, touch, onInput }) {
  const change = useRef(null);
  // Bind and release in the same commit that makes the Arena interactive.
  // A key pressed just after switching panels must belong to the new view.
  useLayoutEffect(() => {
    if (!active) return;
    const held = new Map();
    let last = new Set();
    function publish() {
      const pressed = new Set(held.values());
      if (actions.every((action) => pressed.has(action) === last.has(action))) return;
      last = pressed;
      onInput(Object.fromEntries(actions.map((action) => [action, pressed.has(action)])));
    }
    function releaseAll() {
      held.clear();
      publish();
    }
    function update(source, action) {
      if (action) held.set(source, action);
      else held.delete(source);
      publish();
    }
    change.current = update;

    function keyDown(event) {
      if (event.ctrlKey || event.altKey || event.metaKey || event.isComposing ||
          document.hidden || ownsInput(event.target)) return;
      const code = keyCode(event);
      if (code === "Space" && event.target?.closest?.("button, a")) return;
      const action = bindings[code];
      if (!action || (action === "special" && mode === "Classic") || visibleModal()) return;
      event.preventDefault();
      event.stopPropagation();
      // Repeats are idempotent; this also restores a key held across a
      // re-render/blur instead of dropping movement until the next press.
      update(code, action);
    }
    function keyUp(event) {
      const code = keyCode(event);
      if (held.has(code)) update(code, null);
    }
    function focus(event) {
      if (ownsInput(event.target) || event.target?.closest?.(".MuiModal-root")) releaseAll();
    }
    window.addEventListener("keydown", keyDown, true);
    window.addEventListener("keyup", keyUp, true);
    window.addEventListener("blur", releaseAll);
    window.addEventListener("pagehide", releaseAll);
    document.addEventListener("visibilitychange", releaseAll);
    document.addEventListener("focusin", focus);
    return () => {
      window.removeEventListener("keydown", keyDown, true);
      window.removeEventListener("keyup", keyUp, true);
      window.removeEventListener("blur", releaseAll);
      window.removeEventListener("pagehide", releaseAll);
      document.removeEventListener("visibilitychange", releaseAll);
      document.removeEventListener("focusin", focus);
      change.current = null;
      releaseAll();
    };
  }, [active, mode, onInput]);

  if (!active || !touch) return null;
  return (
    <div className="bounce-touch-controls">
      <div className="bounce-touch-dpad">
        <HoldButton change={change} action="up">▲</HoldButton>
        <HoldButton change={change} action="left">◀</HoldButton>
        <HoldButton change={change} action="down">▼</HoldButton>
        <HoldButton change={change} action="right">▶</HoldButton>
      </div>
      <div className="bounce-touch-actions">
        <HoldButton change={change} action="heavy">Heavy</HoldButton>
        {mode !== "Classic" && (
          <HoldButton change={change} action="special">
            {mode === "Grapple" ? "Grapple" : "Draw"}
          </HoldButton>
        )}
      </div>
    </div>
  );
}

export function BounceInstructions({ mode, touch, chat }) {
  return (
    <Typography variant="caption" className="bounce-controls-hint">
      {touch ? (
        mode === "Classic" ? "Arrows move. Hold Heavy to gain mass." :
        mode === "Grapple" ? "Hold Grapple by a surface to swing. Release to drop." :
        "Hold Draw, rotate with ◀ or ▶, then release to fire."
      ) : (
        <>
          Arrows or WASD: move. X, Shift or Space: heavy.{chat && " Enter: chat. Esc: exit."}
          {mode !== "Classic" && <><br />{BOUNCE_MODE_INFO[mode]?.description}</>}
        </>
      )}
    </Typography>
  );
}
