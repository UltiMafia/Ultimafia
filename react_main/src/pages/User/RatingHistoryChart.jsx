import React, { useEffect, useMemo, useRef, useState } from "react";
import * as d3 from "d3";
import { Box, Paper, Typography } from "@mui/material";
import { useTheme } from "@mui/material/styles";
import { useIsPhoneDevice } from "hooks/useIsPhoneDevice";
import { DEFAULT_MU, RANK_SIGMA_MULTIPLIER } from "utils/skillRating";

const DAY_MS = 24 * 60 * 60 * 1000;

function sanitizePoint(point) {
  if (!point || typeof point !== "object") return null;
  const t = Number(point.t);
  const mu = Number(point.mu);
  const sigma = Number(point.sigma);
  if (!Number.isFinite(t) || !Number.isFinite(mu) || !Number.isFinite(sigma)) {
    return null;
  }
  const rRaw = Number(point.r);
  const r = Number.isFinite(rRaw) ? rRaw : mu - RANK_SIGMA_MULTIPLIER * sigma;
  const dRaw = Number(point.d);
  const d = Number.isFinite(dRaw) ? dRaw : 0;
  return { t, mu, sigma, r, d };
}

function sanitizeCurrent(current) {
  if (!current || typeof current !== "object") return null;
  const mu = Number(current.mu);
  const sigma = Number(current.sigma);
  if (!Number.isFinite(mu) || !Number.isFinite(sigma)) return null;
  const tRaw = Number(current.t);
  const t = Number.isFinite(tRaw) ? tRaw : Date.now();
  const rRaw = Number(current.r);
  const r = Number.isFinite(rRaw) ? rRaw : mu - RANK_SIGMA_MULTIPLIER * sigma;
  return { t, mu, sigma, r, d: 0 };
}

function findNearestPoint(points, targetMs) {
  if (points.length === 1) return points[0];
  let lo = 0;
  let hi = points.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (points[mid].t < targetMs) lo = mid + 1;
    else hi = mid;
  }
  if (lo === 0) return points[0];
  const prev = points[lo - 1];
  const curr = points[lo];
  return Math.abs(targetMs - prev.t) <= Math.abs(curr.t - targetMs)
    ? prev
    : curr;
}

function formatTooltipDate(ts) {
  return new Date(ts).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export function RatingHistoryChart({ points, current }) {
  const theme = useTheme();
  const isPhoneDevice = useIsPhoneDevice();
  const containerRef = useRef(null);
  const svgRef = useRef(null);
  const [width, setWidth] = useState(0);
  const [tooltip, setTooltip] = useState(null);

  const validPoints = useMemo(() => {
    if (!Array.isArray(points)) return [];
    const cleaned = points.map(sanitizePoint).filter(Boolean);
    cleaned.sort((a, b) => a.t - b.t);
    return cleaned;
  }, [points]);

  const currentPoint = useMemo(() => sanitizeCurrent(current), [current]);

  const hasDecayedCurrent = useMemo(() => {
    if (!currentPoint || validPoints.length === 0) return false;
    const last = validPoints[validPoints.length - 1];
    if (currentPoint.t <= last.t) return false;
    return (
      Math.abs(currentPoint.mu - last.mu) >= 0.01 ||
      Math.abs(currentPoint.sigma - last.sigma) >= 0.01
    );
  }, [currentPoint, validPoints]);

  const hasPoints = validPoints.length > 0;
  const height = isPhoneDevice || (width > 0 && width < 420) ? 190 : 220;

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const measure = () => {
      const nextWidth = Math.floor(el.clientWidth);
      if (nextWidth > 0) setWidth(nextWidth);
    };

    measure();
    if (typeof ResizeObserver !== "undefined") {
      const observer = new ResizeObserver(measure);
      observer.observe(el);
      return () => observer.disconnect();
    }

    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [hasPoints]);

  useEffect(() => {
    setTooltip(null);
  }, [validPoints, currentPoint]);

  const ariaLabel = useMemo(() => {
    if (!hasPoints) return "Skill rating history chart";
    const last = validPoints[validPoints.length - 1];
    const effectiveMu = hasDecayedCurrent ? currentPoint.mu : last.mu;
    return `Skill rating history across ${validPoints.length} rated ${
      validPoints.length === 1 ? "game" : "games"
    }, current rating ${effectiveMu.toFixed(1)}`;
  }, [hasPoints, validPoints, hasDecayedCurrent, currentPoint]);

  useEffect(() => {
    const svgEl = svgRef.current;
    if (!svgEl) return;

    const svgRoot = d3.select(svgEl);
    svgRoot.selectAll("*").remove();

    if (!hasPoints || width <= 0) {
      return;
    }

    const isDark = theme.palette.mode === "dark";
    const lineColor = theme.palette.primary.main || (isDark ? "#EFBF04" : "#D50032");
    const mutedColor = theme.palette.text.secondary || (isDark ? "#b0b0b0" : "#555555");
    const dividerColor = theme.palette.divider || (isDark ? "rgba(255,255,255,0.12)" : "rgba(0,0,0,0.12)");
    const bgPaper = theme.palette.background.paper || (isDark ? "#1e1e1e" : "#ffffff");

    const margin = { top: 12, right: 14, bottom: 26, left: 38 };
    const innerWidth = Math.max(width - margin.left - margin.right, 40);
    const innerHeight = Math.max(height - margin.top - margin.bottom, 40);

    svgRoot
      .attr("width", width)
      .attr("height", height)
      .attr("viewBox", `0 0 ${width} ${height}`);

    svgRoot.append("title").text(ariaLabel);

    const g = svgRoot
      .append("g")
      .attr("transform", `translate(${margin.left}, ${margin.top})`);

    const allPoints = hasDecayedCurrent
      ? [...validPoints, currentPoint]
      : validPoints;

    let tMin = d3.min(allPoints, (d) => d.t);
    let tMax = d3.max(allPoints, (d) => d.t);
    if (tMin === tMax) {
      tMin -= 12 * 60 * 60 * 1000;
      tMax += 12 * 60 * 60 * 1000;
    }

    const xScale = d3
      .scaleTime()
      .domain([new Date(tMin), new Date(tMax)])
      .range([0, innerWidth]);

    const bandMin = d3.min(allPoints, (d) => d.mu - d.sigma);
    const bandMax = d3.max(allPoints, (d) => d.mu + d.sigma);
    let yMin = Math.min(bandMin, DEFAULT_MU);
    let yMax = Math.max(bandMax, DEFAULT_MU);
    if (yMax - yMin < 2) {
      yMin -= 1;
      yMax += 1;
    }
    const yPad = Math.max((yMax - yMin) * 0.08, 0.8);

    const yScale = d3
      .scaleLinear()
      .domain([yMin - yPad, yMax + yPad])
      .nice()
      .range([innerHeight, 0]);

    const yTickCount = Math.max(3, Math.min(5, Math.floor(innerHeight / 38)));
    const yTicks = yScale.ticks(yTickCount);

    g.append("g")
      .selectAll("line.grid-y")
      .data(yTicks)
      .join("line")
      .attr("class", "grid-y")
      .attr("x1", 0)
      .attr("x2", innerWidth)
      .attr("y1", (d) => yScale(d))
      .attr("y2", (d) => yScale(d))
      .attr("stroke", dividerColor)
      .attr("stroke-opacity", 0.55);

    const baseLineY = yScale(DEFAULT_MU);
    if (baseLineY >= 0 && baseLineY <= innerHeight) {
      g.append("line")
        .attr("x1", 0)
        .attr("x2", innerWidth)
        .attr("y1", baseLineY)
        .attr("y2", baseLineY)
        .attr("stroke", mutedColor)
        .attr("stroke-opacity", 0.55)
        .attr("stroke-width", 1)
        .attr("stroke-dasharray", "4 4");

      g.append("text")
        .attr("x", innerWidth - 2)
        .attr("y", Math.max(10, baseLineY - 3))
        .attr("text-anchor", "end")
        .attr("fill", mutedColor)
        .attr("fill-opacity", 0.75)
        .style("font-size", "9px")
        .text("25");
    }

    const spanMs = tMax - tMin;
    const xFormat =
      spanMs < 2 * DAY_MS
        ? d3.timeFormat("%b %d %H:%M")
        : spanMs <= 120 * DAY_MS
          ? d3.timeFormat("%b %d")
          : d3.timeFormat("%b '%y");
    const xTickCount = Math.max(2, Math.min(5, Math.floor(innerWidth / 76)));

    const xAxisGroup = g
      .append("g")
      .attr("transform", `translate(0, ${innerHeight})`)
      .call(
        d3
          .axisBottom(xScale)
          .ticks(xTickCount)
          .tickFormat(xFormat)
          .tickSizeOuter(0)
      );
    xAxisGroup.selectAll("path, line").attr("stroke", dividerColor);
    xAxisGroup
      .selectAll("text")
      .attr("fill", mutedColor)
      .style("font-size", "10px");

    const yAxisGroup = g
      .append("g")
      .call(d3.axisLeft(yScale).ticks(yTickCount).tickSizeOuter(0));
    yAxisGroup.selectAll("path, line").attr("stroke", dividerColor);
    yAxisGroup
      .selectAll("text")
      .attr("fill", mutedColor)
      .style("font-size", "10px");

    if (validPoints.length >= 2) {
      const areaGen = d3
        .area()
        .x((d) => xScale(d.t))
        .y0((d) => yScale(d.mu - d.sigma))
        .y1((d) => yScale(d.mu + d.sigma))
        .curve(d3.curveMonotoneX);

      g.append("path")
        .datum(validPoints)
        .attr("fill", lineColor)
        .attr("fill-opacity", isDark ? 0.16 : 0.13)
        .attr("stroke", "none")
        .attr("d", areaGen);

      const lineGen = d3
        .line()
        .x((d) => xScale(d.t))
        .y((d) => yScale(d.mu))
        .curve(d3.curveMonotoneX);

      g.append("path")
        .datum(validPoints)
        .attr("fill", "none")
        .attr("stroke", lineColor)
        .attr("stroke-width", 2)
        .attr("stroke-linecap", "round")
        .attr("stroke-linejoin", "round")
        .attr("d", lineGen);
    } else {
      const only = validPoints[0];
      const cx = xScale(only.t);
      g.append("line")
        .attr("x1", cx)
        .attr("x2", cx)
        .attr("y1", yScale(only.mu + only.sigma))
        .attr("y2", yScale(only.mu - only.sigma))
        .attr("stroke", lineColor)
        .attr("stroke-opacity", 0.35)
        .attr("stroke-width", 6)
        .attr("stroke-linecap", "round");

      g.append("circle")
        .attr("cx", cx)
        .attr("cy", yScale(only.mu))
        .attr("r", 4)
        .attr("fill", lineColor);
    }

    if (hasDecayedCurrent) {
      const lastPt = validPoints[validPoints.length - 1];
      g.append("line")
        .attr("x1", xScale(lastPt.t))
        .attr("y1", yScale(lastPt.mu))
        .attr("x2", xScale(currentPoint.t))
        .attr("y2", yScale(currentPoint.mu))
        .attr("stroke", lineColor)
        .attr("stroke-width", 1.75)
        .attr("stroke-dasharray", "3 3")
        .attr("stroke-opacity", 0.85);

      g.append("circle")
        .attr("cx", xScale(currentPoint.t))
        .attr("cy", yScale(currentPoint.mu))
        .attr("r", 4)
        .attr("fill", bgPaper)
        .attr("stroke", lineColor)
        .attr("stroke-width", 2);
    }

    const guideLine = g
      .append("line")
      .attr("y1", 0)
      .attr("y2", innerHeight)
      .attr("stroke", mutedColor)
      .attr("stroke-width", 1)
      .attr("stroke-dasharray", "2 2")
      .style("opacity", 0)
      .style("pointer-events", "none");

    const focusDot = g
      .append("circle")
      .attr("r", 4.5)
      .attr("stroke-width", 2)
      .style("opacity", 0)
      .style("pointer-events", "none");

    const interactivePoints = hasDecayedCurrent
      ? [...validPoints, { ...currentPoint, isCurrent: true }]
      : validPoints;

    const handlePointer = (event) => {
      const source =
        event.touches && event.touches.length > 0
          ? event.touches[0]
          : event.changedTouches && event.changedTouches.length > 0
            ? event.changedTouches[0]
            : event;
      const [mx] = d3.pointer(source, event.currentTarget);
      if (!Number.isFinite(mx)) return;
      const clampedX = Math.max(0, Math.min(innerWidth, mx));
      const hoverMs = xScale.invert(clampedX).getTime();
      const nearest = findNearestPoint(interactivePoints, hoverMs);
      const cx = xScale(nearest.t);
      const cy = yScale(nearest.mu);

      guideLine.attr("x1", cx).attr("x2", cx).style("opacity", 0.8);
      focusDot
        .attr("cx", cx)
        .attr("cy", cy)
        .attr("fill", nearest.isCurrent ? bgPaper : lineColor)
        .attr("stroke", nearest.isCurrent ? lineColor : bgPaper)
        .style("opacity", 1);

      setTooltip({
        point: nearest,
        x: margin.left + cx,
        y: margin.top + cy,
      });
    };

    const clearHover = () => {
      guideLine.style("opacity", 0);
      focusDot.style("opacity", 0);
      setTooltip(null);
    };

    g.append("rect")
      .attr("width", innerWidth)
      .attr("height", innerHeight)
      .attr("fill", "transparent")
      .style("cursor", "crosshair")
      .style("touch-action", "pan-y")
      .on("mousemove", handlePointer)
      .on("touchstart", handlePointer, { passive: true })
      .on("touchmove", handlePointer, { passive: true })
      .on("mouseleave", clearHover);
  }, [
    hasPoints,
    validPoints,
    currentPoint,
    hasDecayedCurrent,
    width,
    height,
    ariaLabel,
    theme.palette.mode,
    theme.palette.primary.main,
    theme.palette.text.secondary,
    theme.palette.divider,
    theme.palette.background.paper,
  ]);

  if (!hasPoints) {
    return null;
  }

  const alignRight = tooltip && width > 0 && tooltip.x > width * 0.58;
  const showDelta =
    tooltip &&
    !tooltip.point.isCurrent &&
    Number.isFinite(tooltip.point.d) &&
    tooltip.point.d !== 0;

  return (
    <Box
      ref={containerRef}
      sx={{
        position: "relative",
        width: "100%",
        minWidth: 0,
        userSelect: "none",
      }}
    >
      <svg
        ref={svgRef}
        role="img"
        aria-label={ariaLabel}
        style={{ display: "block", width: "100%", height }}
      />
      {tooltip && (
        <Paper
          elevation={4}
          sx={{
            position: "absolute",
            top: Math.max(4, Math.min(height - 96, tooltip.y - 12)),
            ...(alignRight
              ? { right: Math.max(4, width - tooltip.x + 10) }
              : { left: Math.max(4, tooltip.x + 10) }),
            px: 1,
            py: 0.75,
            pointerEvents: "none",
            zIndex: 2,
            minWidth: 148,
            maxWidth: 210,
            border: "1px solid",
            borderColor: "divider",
          }}
        >
          <Typography
            variant="caption"
            color="text.secondary"
            sx={{ display: "block", lineHeight: 1.25, mb: 0.25 }}
          >
            {tooltip.point.isCurrent
              ? `Now (${formatTooltipDate(tooltip.point.t)})`
              : formatTooltipDate(tooltip.point.t)}
          </Typography>
          <Typography
            variant="caption"
            sx={{ display: "block", fontWeight: 700, lineHeight: 1.3 }}
          >
            Rating (μ): {tooltip.point.mu.toFixed(2)}
            {showDelta && (
              <Box
                component="span"
                sx={{
                  ml: 0.5,
                  color:
                    tooltip.point.d > 0 ? "success.main" : "error.main",
                }}
              >
                ({tooltip.point.d > 0 ? "+" : ""}
                {tooltip.point.d.toFixed(2)})
              </Box>
            )}
          </Typography>
          <Typography
            variant="caption"
            color="text.secondary"
            sx={{ display: "block", lineHeight: 1.3 }}
          >
            Uncertainty: ±{tooltip.point.sigma.toFixed(2)}
          </Typography>
          <Typography
            variant="caption"
            color="text.secondary"
            sx={{ display: "block", lineHeight: 1.3 }}
          >
            Ranking Score: {tooltip.point.r.toFixed(2)}
          </Typography>
        </Paper>
      )}
    </Box>
  );
}

export default RatingHistoryChart;
