export function moderationSections(perms, banAppealsAccess) {
  const base = "/policy/moderation";
  return [
    { to: base, label: "Moderation Log", value: "log" },
    { to: `${base}/handbook`, label: "Staff Handbook", value: "handbook" },
    { to: `${base}/volunteer`, label: "Volunteer", value: "volunteer" },
    perms?.viewModActions && {
      to: `${base}/reports`, label: "Reports", value: "reports",
    },
    perms?.manageCompetitive && {
      to: `${base}/competitive`, label: "Competitive Management", value: "competitive",
    },
    perms?.whitelist && {
      to: `${base}/flagged-intake`, label: "Flagged Intake", value: "flagged-intake",
    },
    perms?.approveGithubLinks && {
      to: `${base}/github-links`, label: "GitHub Links", value: "github-links",
    },
    perms?.manageGuestSignups && {
      to: `${base}/guest-play`, label: "Guest Play", value: "guest-play",
    },
    banAppealsAccess && {
      to: `${base}/ban-appeals`, label: "Ban Appeals", value: "ban-appeals",
    },
  ].filter(Boolean);
}
