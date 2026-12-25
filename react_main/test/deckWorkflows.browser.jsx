import React from "react";
import ReactDOM from "react-dom";
import axios from "axios";
import { BrowserRouter, Route, Routes } from "react-router-dom";
import { CssBaseline, ThemeProvider } from "@mui/material";
import { getSiteTheme } from "../src/constants/themes";
import { SiteInfoContext, UserContext } from "../src/Contexts";
import DeckSelector from "../src/pages/Play/Decks/DeckSelector";
import WordDeckSelector from "../src/pages/Play/WordDecks/WordDeckSelector";
import CreateDeck from "../src/pages/Play/Decks/CreateDeck";
import CreateWordDeck from "../src/pages/Play/WordDecks/CreateWordDeck";
import FamilyDiscovery from "../src/pages/Community/FamilyDiscovery";
import LearnGlossary from "../src/pages/Learn/LearnGlossary";
import Settings from "../src/pages/User/Settings";
import { ModActions } from "../src/pages/Policy/Moderation/ModActions";
import { SheetProvider } from "../src/components/Sheet";
import "../src/css/main.css";
import "../src/css/user.css";

const palette = new URLSearchParams(location.search).get("palette") === "light" ? "light" : "dark";
document.documentElement.classList.add(`${palette}-mode`);
const profiles = Array.from({ length: 5 }, (_, i) => ({
  id: `profile${i}`, name: `Profile ${i + 1}`, color: "#ffffff", avatar: "",
}));
const character = { id: "character1", name: "Characters", profiles, profilePreviews: profiles, profileCount: 5, vote: 0, voteCount: 0 };
const word = { id: "word1", name: "Words", description: "A word deck", coverPhoto: "/wordDecks/cover-default-items.webp", wordCount: 20, vote: 0, voteCount: 0, wordPreview: ["apple", "banana", "cherry", "dragon", "eagle"], words: Array.from({length: 20}, (_, i) => `word${String.fromCharCode(97 + i)}`) };
window.__deckFixture = { posts: [], alerts: [], gets: [] };
const params = new URLSearchParams(location.search);
if (params.has("filterTest")) {
  word.description = "Example: shit";
  word.wordPreview[0] = "shit";
  word.words[0] = "shit";
}
axios.get = async (url, config = {}) => {
  window.__deckFixture.gets.push(url);
  if (url.endsWith("/api/deck/character1")) return { data: character };
  if (url.endsWith("/api/wordDeck/word1")) return { data: word };
  if (url === "/api/user/settings/data" || url === "/api/user/accounts") return { data: {} };
  if (url === "/api/family/user/family") return { data: { family: { id: "family1", name: "A populated family", isLeader: false, avatar: false } } };
  if (url.startsWith("/api/mod/actions")) return { data: [{ id: "action1", name: "Create Group", args: ["longmoderationentry".repeat(12)], date: Date.now() }] };
  if (url === "/api/family/discover") return { data: { total: 1, families: [{
    id: "family1", name: "A populated family", memberCount: 5, memberLimit: 20,
    applicationsOpen: true, bioPreview: "A family description", treasury: 123,
    trophyCount: 2, perkCount: 1,
  }] } };
  if (url.endsWith("/slots/info")) return { data: { owned: 1, purchased: 5 } };
  if (url === "/api/wordDeck/yours" && params.has("delayVote")) {
    return { data: { decks: [{ ...word, id: "mine", name: "My deck" }], pages: 1 } };
  }
  if (url === "/api/deck/character1") return { data: character };
  if (url === "/api/wordDeck/word1") return { data: word };
  if (url.startsWith("/api/deck/")) return { data: { decks: [character], pages: 1 } };
  if (url.startsWith("/api/wordDeck/")) return { data: { decks: [word], pages: 1 } };
  throw new Error(`Unexpected GET ${url}`);
};
axios.post = async (url, body) => {
  window.__deckFixture.posts.push({ url, body });
  if (url === "/api/votes" && params.has("delayVote")) {
    await new Promise((resolve) => { window.__deckFixture.finishVote = resolve; });
  }
  if (url === "/api/votes") return { data: String(body.direction) };
  if (url === "/api/deck/create") return { data: { id: "character1" } };
  if (url === "/api/deck/profiles/create") return { data: true };
  if (url === "/api/wordDeck/create") return { data: { id: "word1" } };
  throw new Error(`Unexpected POST ${url}`);
};
const user = { id: "me", name: "Tester", loaded: true, loggedIn: true, settings: {}, perms: { vote: true, viewVotes: false }, itemsOwned: { createFamily: 0 }, autoContrastColor: (color) => color };
if (params.has("uncensored")) user.settings.disablePg13Censor = true;
const site = { emotes: {}, emojis: {}, roles: {}, cacheVal: 1, clearCache() {}, showAlert: (message) => window.__deckFixture.alerts.push(message) };
ReactDOM.render(
  <ThemeProvider theme={getSiteTheme(null, palette)} defaultMode={palette}>
    <CssBaseline />
    <SiteInfoContext.Provider value={site}><UserContext.Provider value={user}>
      <BrowserRouter><SheetProvider><div className="inner-content play"><Routes>
        <Route path="/play/decks" element={<DeckSelector />} />
        <Route path="/play/wordDecks" element={<WordDeckSelector />} />
        <Route path="/play/createDeck" element={<CreateDeck />} />
        <Route path="/play/createWordDeck" element={<CreateWordDeck />} />
        <Route path="/community/families" element={<FamilyDiscovery />} />
        <Route path="/learn/glossary" element={<LearnGlossary />} />
        <Route path="/user/settings/*" element={<Settings />} />
        <Route path="/policy/moderation" element={<ModActions setResults={() => {}} />} />
      </Routes></div></SheetProvider></BrowserRouter>
    </UserContext.Provider></SiteInfoContext.Provider>
  </ThemeProvider>, document.getElementById("root")
);
