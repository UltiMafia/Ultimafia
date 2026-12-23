// Single source of truth for the site's navigation destinations. The desktop
// sidebar, phone header menu and phone bottom bar all read labels, paths,
// icons and access rules from here so breakpoints cannot drift apart.

export const SITE_NAVIGATION = [
  {
    heading: "Main",
    links: [
      { id: "games", label: "Games", path: "/play", icon: "shapes" },
      { id: "forums", label: "Forums", path: "/community/forums", icon: "comments" },
      { id: "users", label: "Users", path: "/community/users", icon: "users" },
      { id: "learn", label: "Learn", path: "/learn/games", icon: "book" },
      { id: "tutorial", label: "Tutorial", path: "/play/tutorial", icon: "graduation-cap" },
      { id: "hall-of-fame", label: "Hall of Fame", path: "/fame/hall-of-fame", icon: "crown" },
    ],
  },
  {
    heading: "Play",
    links: [
      { id: "host", label: "Host a Game", shortLabel: "Host", path: "/play/host", icon: "plus" },
      { id: "create-setup", label: "Create Setup", path: "/play/create", icon: "pencil", access: "member" },
      { id: "competitive", label: "Competitive", path: "/fame/competitive", icon: "trophy" },
      { id: "stock-market", label: "Stock Market", path: "/fame/stocks", icon: "chart-line" },
      { id: "character-decks", label: "Character Decks", path: "/play/decks", icon: "briefcase", access: "member" },
      { id: "word-decks", label: "Word Decks", path: "/play/wordDecks", icon: "notebook", access: "member" },
      { id: "bounce-maps", label: "Bounce Maps", path: "/play/bounceMaps", icon: "location-pin", access: "member" },
    ],
  },
  {
    heading: "Community",
    links: [
      { id: "families", label: "Families", path: "/community/families", icon: "users-crown" },
      { id: "metrics", label: "Metrics", path: "/activity/metrics", icon: "analytics", access: "member" },
      { id: "feedback", label: "Feedback", path: "/community/feedback", icon: "lightbulb" },
      { id: "contributors", label: "Contributors", path: "/fame/contributors", icon: "code" },
      { id: "donors", label: "Donors", path: "/fame/donors", icon: "box-heart" },
    ],
  },
  {
    heading: "Help",
    links: [
      { id: "glossary", label: "Glossary", path: "/learn/glossary", icon: "search" },
      { id: "rules", label: "Rules", path: "/policy/rules", icon: "flag" },
      { id: "moderation", label: "Moderation", path: "/policy/moderation", icon: "badge-check" },
      { id: "invoices", label: "Invoices", path: "/policy/invoices", icon: "receipt", access: "owner" },
    ],
  },
];

const LINKS_BY_ID = new Map(
  SITE_NAVIGATION.flatMap((section) =>
    section.links.map((link) => [link.id, link])
  )
);

export function siteLink(id) {
  const link = LINKS_BY_ID.get(id);
  if (!link) throw new Error(`Unknown site navigation link: ${id}`);
  return link;
}

export function canSeeSiteLink(link, user) {
  if (link.access === "member" && !user?.loggedIn) return false;
  if (link.id === "create-setup" && user?.guest) return false;
  if (link.access === "owner") {
    const isOwner = Boolean(
      user?.groups?.some((group) => group && group.name === "Owner")
    );
    if (!isOwner) return false;
  }
  return true;
}

export function visibleSiteLinks(links, user) {
  return links.filter((link) => canSeeSiteLink(link, user));
}

export function visibleSiteNavigation(user) {
  return SITE_NAVIGATION.map((section) => ({
    heading: section.heading,
    links: visibleSiteLinks(section.links, user),
  })).filter((section) => section.links.length > 0);
}
