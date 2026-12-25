// Local-only fixture for long forum threads. No backend requests are made.
import React from "react";
import ReactDOM from "react-dom";
import axios from "axios";
import { BrowserRouter, Route, Routes } from "react-router-dom";
import { CssBaseline, ThemeProvider } from "@mui/material";
import { UserContext, SiteInfoContext } from "../src/Contexts";
import Thread from "../src/pages/Community/Forums/Thread";
import { getSiteTheme } from "constants/themes";
import "react-mde/lib/styles/css/react-mde-all.css";
import "../src/css/forums.css";
import "../src/css/user.css";

document.documentElement.classList.add("dark-mode");

const roleNames = [...new Set([
  "Villager", "Doctor", "Detective", "Cop", "Tracker", "Watcher", "Janitor",
  "Bomb", "Disguiser", "Godfather", "Ninja", "Lawyer", "Framer", "Escort",
  "Consort", "Bodyguard", "Mayor", "Governor", "Vigilante", "Gunsmith",
  "Blacksmith", "Baker", "Butcher", "Survivor", "Amnesiac", "Cultist",
  "Cult Leader", "Werewolf", "Alpha Wolf", "Serial Killer", "Arsonist",
  "Bomber", "Jester", "Executioner", "Lover", "Twin", "Mason", "Priest",
  "Oracle", "Medium", "Seer", "Witch", "Hunter", "Marksman", "Sniper",
  "Guerrilla", "Spy", "Double Agent", "Informant", "Journalist", "Reporter",
  "Loudmouth", "Silencer", "Blackmailer", "Kidnapper", "Puppet", "Puppeteer",
  "Brainwasher", "Mindbender", "Hypnotist", "Mesmerizer", "Poisoner",
  "Chemist", "Pharmacist", "Surgeon", "Nurse", "Paramedic", "Coroner",
  "Gravedigger", "Mortician", "Undertaker", "Necromancer", "Spiritualist",
  "Exorcist", "Ghost", "Phantom", "Specter", "Wraith", "Banshee", "Revenant",
  "Zombie", "Vampire", "Ghoul", "Gorgon", "Basilisk", "Phoenix", "Dragon",
  "Centaur", "Satyr", "Changeling", "Doppelganger", "Clone", "Android",
  "Cyborg", "Robot", "Alien", "Cosmic Entity", "Time Traveler", "Prophet",
  "Dreamer", "Revenant Hunter", "Town Investigative", "Town Protective",
  "Town Killing", "Mafia Support", "Mafia Deception", "Neutral Benign",
  "Neutral Evil", "Neutral Killing", "Neutral Chaos", "Wacky Words",
  "Secret Dictator", "Texas Hold Em", "Speed Up", "Condemner", "Host",
  "Spectator", "Archivist", "Cartographer", "Gatekeeper", "Pathfinder",
  "Ranger", "Scout", "Sentry", "Shaman", "Warlock", "Druid", "Monk",
])];

const author = { id: "other", name: "OtherPlayer", groups: [], avatar: false, vanityUrl: "OtherPlayer" };
const authors = [
  author,
  { id: "player2", name: "SecondPlayer", groups: [], avatar: false },
  { id: "player3", name: "ThirdPlayer", groups: [], avatar: false },
];

function paragraph(i, part) {
  const a = roleNames[(i * 7 + part * 13) % roleNames.length];
  const b = roleNames[(i * 11 + part * 17 + 5) % roleNames.length];
  const c = roleNames[(i * 5 + part * 19 + 9) % roleNames.length];
  return `This paragraph ${part} in post ${i} mentions **${a}**, *${b}*, and ${c} while discussing how the Town Investigative, Doctor, Janitor, Bomb, Disguiser, Godfather and Serial Killer interact at night. The thread continues with detailed setup reasoning, vote counts, phase timing, and claims about who visited whom, repeated across enough sentences to match a long forum discussion with many paragraphs of markdown.`;
}

function markdownFor(i, title = false) {
  const p1 = paragraph(i, 1);
  const p2 = paragraph(i, 2);
  const p3 = paragraph(i, 3);
  const p4 = paragraph(i, 4);
  return [
    `${p1} ${p4}`,
    `> **${authors[i % authors.length].name}** wrote: ${p2.slice(0, 220)}`,
    `${p3} {color:#ff6600}Highlighted claim ${i}{/color} and ||a spoiler about ${roleNames[i % roleNames.length]}|| plus @:SecondPlayer a direct mention.`,
    `- ${roleNames[(i + 21) % roleNames.length]} should claim first\n- ${roleNames[(i + 42) % roleNames.length]} should wait for the late phase\n\n${p4}`,
    `${p2} @!Doctor role ping and {size:18}a larger emphasis line for post ${i}{/size}.`,
    ...(title ? [`**Thread title post ${i}**: ${p1}`] : []),
  ].join("\n\n");
}

const replies = Array.from({ length: 19 }, (_, index) => {
  const i = index + 1;
  return {
    id: `reply-${i}`,
    content: markdownFor(i),
    author: authors[index % authors.length],
    postDate: Date.now() - i * 60_000,
    voteCount: i % 5,
    vote: 0,
    deleted: false,
    replyNotify: false,
    subscriberUsers: [],
  };
});

function threadData() {
  return {
    id: "threadA",
    title: "Long forum thread fixture with many posts",
    content: markdownFor(0, true),
    author,
    board: { id: "board1", name: "Fixture board", rank: 0 },
    postDate: Date.now() - 600_000,
    page: 1,
    pageCount: 1,
    replyCount: replies.length,
    voteCount: 0,
    vote: 0,
    viewCount: 1,
    locked: false,
    restricted: false,
    isMuted: false,
    isAllowedPoster: false,
    deleted: false,
    rosterUsers: [],
    tagPresets: [],
    mutedTags: [],
    subscribers: [],
    subscriberUsers: [],
    replies,
  };
}

function profileFor(id) {
  const match = [author, ...authors].find((a) => a.id === id) || { id, name: id };
  return {
    id: match.id,
    name: match.name,
    pronouns: "",
    props: {},
    settings: {},
    stats: {},
    trophies: [],
    achievements: [],
    kudos: 0,
    karma: 0,
  };
}

axios.get = async (url) => {
  if (url.startsWith("/api/forums/thread/")) return { data: threadData() };
  const profile = url.match(/^\/api\/user\/([^/]+)\/profile$/);
  if (profile) return { data: profileFor(decodeURIComponent(profile[1])) };
  return { data: [] };
};
axios.post = async () => ({ data: "1" });

const siteInfo = {
  roles: { Mafia: roleNames.map((name) => ({ name })) },
  emojis: {},
  emotes: {},
  stickers: {},
  achievementsRaw: { Mafia: Array(40).fill(true) },
  showAlert() {},
};

const user = {
  loggedIn: true,
  id: "fixture",
  name: "Fixture",
  rank: 0,
  settings: {},
  blockedUsers: [],
  perms: { postReply: true, vote: true, viewDeleted: true },
  autoContrastColor: (color) => color,
};

function Fixture() {
  return (
    <BrowserRouter>
      <ThemeProvider theme={getSiteTheme(undefined, "dark")} defaultMode="dark">
        <CssBaseline />
        <SiteInfoContext.Provider value={siteInfo}>
          <UserContext.Provider value={user}>
            <div className="forums" style={{ padding: 20 }}>
              <a id="top-focus-probe" href="#top-probe">Top focus probe</a>
              <Routes>
                <Route
                  path="/community/forums/thread/:threadId"
                  element={<Thread updateForumNavInfo={() => {}} />}
                />
              </Routes>
            </div>
          </UserContext.Provider>
        </SiteInfoContext.Provider>
      </ThemeProvider>
    </BrowserRouter>
  );
}

if (!location.pathname.startsWith("/community/forums/thread/")) {
  history.replaceState({}, "", "/community/forums/thread/threadA");
}
ReactDOM.render(<Fixture />, document.getElementById("root"), () => {
  window.__forumThreadReady = true;
});
