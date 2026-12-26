// Layout for the body of the mobile game Info tab.
//
// The tab is one scrolling page. The setup details (TopBar's mobile layout)
// and the game's additional info (the guide list) are siblings in normal
// flow, so they scroll together and nothing inside gets a scroll area of its
// own. The box itself fills the space above the bottom navigation and is the
// only scroller.
export function mobileInfoTabSx(selectedPanel) {
  return {
    display: selectedPanel === "info" ? "block" : "none",
    flex: "1",
    minHeight: 0,
    overflowY: "auto",
    overflowX: "hidden",
  };
}
