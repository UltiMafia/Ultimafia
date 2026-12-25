import React from "react";
import { Tooltip } from "@mui/material";
import {
  KUDOS_ICON,
  KARMA_ICON,
  POINTS_ICON,
  POINTS_NEGATIVE_ICON,
  PRESTIGE_ICON,
} from "./profileIcons";

export default function ProfileTrophies({
  kudos,
  karmaInfo,
  points,
  pointsNegative,
  championshipPoints,
}) {
  return (
    <div className="trophies-grid">
      <Tooltip
        title="Earned from outstanding performance in ranked and competitive games."
        arrow
      >
        <div className="trophy-tile">
          <img src={KUDOS_ICON} alt="Kudos" className="trophy-icon pixel-art" />
          <div className="trophy-meta">
            <div className="trophy-value">{kudos}</div>
            <div className="trophy-label">Kudos</div>
          </div>
        </div>
      </Tooltip>
      {karmaInfo && (
        <Tooltip title="Upvotes from other players on your profile." arrow>
          <div className="trophy-tile">
            <img src={KARMA_ICON} alt="Karma" className="trophy-icon pixel-art" />
            <div className="trophy-meta">
              <div className="trophy-value">{karmaInfo.voteCount}</div>
              <div className="trophy-label">Karma</div>
            </div>
          </div>
        </Tooltip>
      )}
      <Tooltip
        title="Earned by winning ranked and competitive games. Accumulates toward prestige at the end of a competitive round."
        arrow
      >
        <div className="trophy-tile">
          <img src={POINTS_ICON} alt="Fortune" className="trophy-icon pixel-art" />
          <div className="trophy-meta">
            <div className="trophy-value">{points}</div>
            <div className="trophy-label">Fortune</div>
          </div>
        </div>
      </Tooltip>
      {pointsNegative !== undefined && (
        <Tooltip
          title="Accumulated from losing ranked and competitive games."
          arrow
        >
          <div className="trophy-tile">
            <img
              src={POINTS_NEGATIVE_ICON}
              alt="Misfortune"
              className="trophy-icon pixel-art"
            />
            <div className="trophy-meta">
              <div className="trophy-value">{pointsNegative}</div>
              <div className="trophy-label">Misfortune</div>
            </div>
          </div>
        </Tooltip>
      )}
      <Tooltip
        title="Awarded to the top 10 fortune earners at the end of each competitive round."
        arrow
      >
        <div className="trophy-tile trophy-tile-prestige">
          <img src={PRESTIGE_ICON} alt="Prestige" className="trophy-icon pixel-art" />
          <div className="trophy-meta">
            <div className="trophy-value">{championshipPoints || 0}</div>
            <div className="trophy-label">Prestige</div>
          </div>
        </div>
      </Tooltip>
    </div>
  );
}
