import React, { useContext, useEffect, useRef, useState } from "react";
import ReactDOM from "react-dom";
import { BrowserRouter, MemoryRouter, Link, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { createTheme, ThemeProvider, Dialog } from "@mui/material";
import axios from "axios";
import RetainedSiteRoutes from "../src/components/RetainedSiteRoutes";
import ViewOverlayBoundary from "../src/components/ViewOverlayBoundary";
import { SheetProvider, useSheet } from "../src/components/Sheet";
import { ProfileSheetProvider, useProfileSheet } from "../src/components/ProfileSheet";
import { GameContext, UserContext, SiteInfoContext, UserProvider } from "../src/Contexts";
import { AppLocationContext, ViewActivityContext, ViewNavigate, useAppLocation, useViewActive, useViewNavigate } from "../src/hooks/useViewActivity";
import { useHostedGameSession } from "../src/hooks/useHostedGameSession";
import { useSiteTitleRestore } from "../src/hooks/useSiteTitleRestore";
import ChangeHead from "../src/components/gameComponents/ChangeHead";
import { StartSpectating, useSpectatorEntry } from "../src/hooks/useSpectatorEntry";
import { useDismissOnBack } from "../src/hooks/useDismissOnBack";
import { useGameMembership } from "../src/hooks/useGameMembership";
import { useGameSessionIdentity } from "../src/hooks/useGameSessionIdentity";
import { useNewMessageCount } from "../src/hooks/useNewMessageCount";
import { getSiteTheme } from "../src/constants/themes";
import { ClientSocket, parseMessage, stringifyMessage, subscribeSocketListeners } from "../src/Socket";
import { useAppViewport } from "../src/hooks/useAppViewport";
import LobbyBrowser from "../src/pages/Play/LobbyBrowser/LobbyBrowser";
import { GameRow } from "../src/pages/Play/LobbyBrowser/GameRow";
import Game, { GameTypeContext, MobileLayout, SettingsMenu, TextMeetingLayout, useSettingsReducer } from "../src/pages/Game/Game";
import RoleMarkerToggle from "../src/pages/Game/components/RoleMarkerToggle";
import { DEFAULT_MAPS } from "../src/shared/bounceMaps";
import Chat from "../src/pages/Chat/Chat";
import { MediaEmbed } from "../src/pages/User/UserWidgets";
import { InGameContext } from "../src/Contexts";
import { InGameWarning } from "../src/Main";
import DmButton from "../src/components/dms/DmButton";
import { DmWindowProvider } from "../src/components/dms/DmWindowContext";
import { MobileNav } from "../src/components/MobileNav";
import TutorialOverlay from "../src/components/TutorialOverlay";
import { canComposeForumReply } from "../src/pages/Community/Forums/forumReplyComposer.mjs";
import Board from "../src/pages/Community/Forums/Board";
import "../src/css/main.css";

const root = document.createElement("div");
document.body.append(root);
const results = document.createElement("pre");
document.body.append(results);
const failures = [];
const wait = (ms = 30) => new Promise(resolve => setTimeout(resolve, ms));
const assert = (condition, message) => { if (!condition) throw new Error(message); };
async function until(predicate, message, ms = 5000) {
  const end = performance.now() + ms;
  while (!predicate()) {
    if (performance.now() > end) throw new Error(message);
    await wait();
  }
}
const theme = createTheme({ palette: { mode: "dark" }, breakpoints: { values: { xs: 0, sm: 600, md: 2000, lg: 2200, xl: 2400 } } });
let api;
let restoreGameHistory = null;
function mount(node) {
  api = null;
  ReactDOM.render(<ThemeProvider theme={theme}>{node}</ThemeProvider>, root);
}
async function cleanup() {
  deferChatConnect = false;
  ReactDOM.unmountComponentAtNode(root);
  if (restoreGameHistory) {
    window.history.replaceState(restoreGameHistory.state, "", restoreGameHistory.url);
    restoreGameHistory = null;
  }
  await wait(100);
}
async function run(name, fn) {
  try { await fn(); results.textContent += `PASS ${name}\n`; }
  catch (error) { failures.push({ name, message: error.message }); results.textContent += `FAIL ${name}: ${error.message}\n`; }
  finally { await cleanup(); }
}

class FakeSocket {
  static all = [];
  constructor() { this.readyState = 0; this.events = new Map(); this.sent = []; FakeSocket.all.push(this); }
  addEventListener(name, callback) { if (!this.events.has(name)) this.events.set(name, new Set()); this.events.get(name).add(callback); }
  removeEventListener(name, callback) { this.events.get(name)?.delete(callback); }
  emit(name, data) { for (const callback of [...(this.events.get(name) || [])]) callback(data); }
  open() { this.readyState = 1; this.emit("open"); }
  send(data) { this.sent.push(data); }
  message(data) { this.emit("message", {data}); }
  close() { this.readyState = 3; this.emit("close"); }
}
const originalWebSocket = window.WebSocket;
window.WebSocket = FakeSocket;

let viewActions;
function SiteView() {
  const [value, setValue] = useState(0);
  const [redirect,setRedirect] = useState(false);
  const guardedNavigate = useViewNavigate();
  useEffect(()=> { viewActions = {setRedirect,navigate:guardedNavigate}; });
  const active = useViewActive();
  const route = useLocation();
  const actual = useAppLocation();
  if (redirect) return <ViewNavigate to="/other" />;
  return <div data-testid="site"><button id="site-increment" onClick={() => setValue(v => v + 1)}>increment</button>
    <span id="site-value">{value}</span><span id="view-route">{route.pathname}</span>
    <span id="actual-route">{actual.pathname}</span><span id="site-active">{String(active)}</span>
    <span id="view-query">{route.search}{route.hash}</span>
    <div id="site-scroll" style={{height:60,overflowY:'auto'}}><div style={{height:600}}>scroll state</div></div>
    <Link id="enter-game" to="/game/one">game</Link></div>;
}
function SessionView({ id }) {
  const [messages, setMessages] = useState(0);
  useEffect(() => {
    const socket = new ClientSocket(`ws://fixture/${id}`);
    const unsubscribe = subscribeSocketListeners(socket, scoped => { scoped.on("message", () => setMessages(n => n + 1)); });
    socket.socket.open();
    return () => { unsubscribe(); socket.clear(); };
  }, [id]);
  return <span id="session-value">{messages}</span>;
}
function ProfileMediaView() {
  // A local silent WAV exercises native playback without external media requests.
  const bytes = new Uint8Array(8044);
  const wav = new DataView(bytes.buffer);
  const text = (offset, value) => [...value].forEach((c, i) => wav.setUint8(offset + i, c.charCodeAt(0)));
  text(0, "RIFF"); wav.setUint32(4, 8036, true); text(8, "WAVEfmt ");
  wav.setUint32(16, 16, true); wav.setUint16(20, 1, true); wav.setUint16(22, 1, true);
  wav.setUint32(24, 8000, true); wav.setUint32(28, 8000, true);
  wav.setUint16(32, 1, true); wav.setUint16(34, 8, true); text(36, "data");
  wav.setUint32(40, 8000, true); bytes.fill(128, 44);
  const mediaUrl = "data:audio/wav;base64," + btoa(String.fromCharCode(...bytes));
  return <div id="profile-media"><SiteView />
    <MediaEmbed mediaUrl={mediaUrl} mediaType="audio" loop collapsible />
    <MediaEmbed mediaUrl={mediaUrl} mediaType="video" loop />
    <MediaEmbed mediaUrl="https://www.youtube.com/watch?v=lifecycle01" />
    <MediaEmbed mediaUrl="https://soundcloud.com/lifecycle-fixture/track" />
    <MediaEmbed mediaUrl="https://open.spotify.com/track/lifecyclefixture" />
    <MediaEmbed mediaUrl="https://vimeo.com/123456789" />
    <MediaEmbed mediaUrl="https://yewtu.be/watch?v=lifecycle02" />
  </div>;
}
function SessionApp() {
  const location = useLocation();
  const navigate = useNavigate();
  const session = useHostedGameSession();
  useEffect(() => { api = { ...session, navigate }; });
  return <AppLocationContext.Provider value={location}>
    <RetainedSiteRoutes active={!session.inGame}><Route path="play" element={<SiteView key="play" />} /><Route path="other" element={<SiteView key="other" />} /><Route path="user/profile" element={<ProfileMediaView />} /></RetainedSiteRoutes>
    {session.hostedGameId && <ViewActivityContext.Provider value={session.inGame}><SessionView key={session.hostedGameId} id={session.hostedGameId} /></ViewActivityContext.Provider>}
  </AppLocationContext.Provider>;
}
function Driver() {
  const sheet = useSheet();
  const navigate = useNavigate();
  const profile = useProfileSheet();
  useEffect(() => { api = { ...sheet, ...profile, navigate }; });
  return <div className="mobile-nav">navigation</div>;
}
function StatefulSheetContent({ label }) {
  const [count,setCount] = useState(0);
  return <button id="sheet-counter" onClick={()=>setCount(n=>n+1)}>{label}:{count}</button>;
}
const user = { loggedIn: false, loaded: true, settings: {}, perms: {}, groups: [], blockedUsers: [] };
const siteInfo = { showAlert() {}, hideAllAlerts() {}, rolesRaw: {Mafia:{Villager:{name:'Villager',alignment:'Village',description:[]}}}, modifiers: {Mafia:[]}, cacheVal: 1 };
function Sheets({ profiles = false }) {
  return <MemoryRouter initialEntries={["/play"]}><UserContext.Provider value={user}><SiteInfoContext.Provider value={siteInfo}>
    <SheetProvider>{profiles ? <ProfileSheetProvider><Driver /></ProfileSheetProvider> : <Driver />}</SheetProvider>
  </SiteInfoContext.Provider></UserContext.Provider></MemoryRouter>;
}
function BoundaryFixture() {
  const [active, setActive] = useState(true);
  useEffect(() => { api = { setActive }; });
  return <ViewOverlayBoundary active={active}><Dialog open><span id="owned-dialog">owned dialog</span></Dialog></ViewOverlayBoundary>;
}
function MembershipDriver() {
  const member = useContext(UserContext);
  const [socket, setSocket] = useState({});
  useGameMembership(socket, "one");
  useEffect(() => {
    const next = new ClientSocket("ws://fixture/membership");
    next.socket.open(); setSocket(next);
    return () => next.clear();
  }, []);
  useEffect(() => { api = { member, socket }; });
  return <span id="membership">{member.inGame || "none"}</span>;
}
let identityChanges = 0;
function IdentityView() {
  const valid = useGameSessionIdentity(()=>identityChanges++);
  return <span id="identity-content">{valid?'original session':'hidden'}</span>;
}
function IdentityFixture() {
  const [id,setId] = useState('original');
  const [revision,setRevision] = useState(0);
  useEffect(()=> { api = {setId,setRevision}; });
  return <UserContext.Provider value={{...user,id,revision}}><IdentityView /></UserContext.Provider>;
}
function ChatFixture() {
  const [loggedIn,setLoggedIn] = useState(false);
  useEffect(()=> { api = {setLoggedIn}; });
  return <UserContext.Provider value={{...user,loggedIn,id:loggedIn?'member':null}}>
    <SiteInfoContext.Provider value={siteInfo}><Chat /></SiteInfoContext.Provider>
  </UserContext.Provider>;
}
const predictions = [];
function PredictionDriver() {
  const [playerId, setPlayerId] = useState('first');
  useEffect(() => { api = {setPlayerId}; });
  return <RoleMarkerToggle playerId={playerId} setup={{id:'fixture'}}
    toggleRolePrediction={(id,role)=>predictions.push({id,role})} />;
}
function Predictions() {
  return <MemoryRouter><UserContext.Provider value={user}><SiteInfoContext.Provider value={siteInfo}>
    <SheetProvider><PredictionDriver /></SheetProvider>
  </SiteInfoContext.Provider></UserContext.Provider></MemoryRouter>;
}
const ignore = () => {};
const publicGame = {
  id: "fixture-game", status: "Open", players: 9, spectating: true,
  lobby: "Main", lobbyName: "Main", type: "Mafia",
  setup: { id: "fixture", name: "Fixture", gameType: "Mafia", roles: "[{}]", total: 10, closed: false },
};
function GameSessionFixture({ delayed = false, loggedIn = true, ranked = false, competitive = false, guest = false, guestGamesPlayed = 0 }) {
  const session = useHostedGameSession();
  const spectatorEntry = useSpectatorEntry(session.hostedGameId);
  const location = useLocation();
  const membership = location.state?.requestedMembership;
  const navigate = useNavigate();
  const [gameMounted, setGameMounted] = useState(!delayed);
  const [inGame, setInGame] = useState(null);
  const [identity, setIdentity] = useState({ loggedIn, id: loggedIn ? "fixture-member" : null, guest, guestGamesPlayed, guestLimit: 20 });
  async function refreshUser() {
    const { data } = await axios.get("/api/user/info");
    const next = { ...data, loggedIn: Boolean(data.id) };
    setIdentity(next);
    return next;
  }
  useEffect(() => { api = { ...session, navigate, setGameMounted, refreshUser }; });
  return <UserContext.Provider value={{ ...user, ...identity, refreshUser,
    settings: { hideRankedModal: true },
    autoContrastColor: (color) => color,
    refreshHearts: ignore, refreshGameMembership: () => setInGame("fixture-game"), inGame, setInGame }}><SiteInfoContext.Provider value={siteInfo}>
    <span id="fixture-membership">{inGame || "none"}</span>
    <Link id="fixture-profile" to="/user/fixture-player">Player profile</Link>
    {!session.inGame && <Link id="fixture-return" to="/game/fixture-game">Return</Link>}
    {!session.inGame && <StartSpectating.Provider value={spectatorEntry.start}>
      <GameRow small game={{ ...publicGame, ranked, competitive }} />
    </StartSpectating.Provider>}
    {session.hostedGameId && gameMounted && <ViewActivityContext.Provider value={session.inGame}>
      <Game key={session.hostedGameId} gameId={session.hostedGameId}
        takeSpectatorEntry={spectatorEntry.take}
        membershipRequest={membership ? { membership, key: location.key } : null}
        joinSearch={session.hostedGameSearch} active={session.inGame} onLeave={session.leaveGameSession} />
    </ViewActivityContext.Provider>}
  </SiteInfoContext.Provider></UserContext.Provider>;
}
function mountGameSession(url, options = {}) {
  restoreGameHistory = { state: window.history.state, url: window.location.href };
  window.history.replaceState({ idx: 0, key: "game-fixture", usr: null }, "", url);
  FakeSocket.all = [];
  pending.length = 0;
  mount(<BrowserRouter><GameSessionFixture {...options} /></BrowserRouter>);
}
async function nextGameRequest(spectating) {
  await until(() => pending.some(p => !p.handled), "game connection request");
  let request = pending.find(p => !p.handled);
  request.handled = true;
  if (!spectating) {
    assert(request.url === "/api/game/fixture-game/info", "unexpected game info URL: " + request.url);
    request.resolve({ status: "Open", settings: {} });
    await until(() => pending.some(p => !p.handled), "game connect after info");
    request = pending.find(p => !p.handled);
    request.handled = true;
  }
  assert(request.url === "/api/game/fixture-game/connect" && request.config.method === "post",
    "connection changed join intent: " + request.url);
  assert(Boolean(JSON.parse(request.config.data).spectate) === spectating,
    "connection changed spectator intent");
  return request;
}
async function authenticateGame(request, token = "fixture-token", beforeAuth = ignore, type = "Fixture") {
  const previousCount = FakeSocket.all.length;
  request.resolve({ type, port: 3010, token, hostId: "host" });
  await until(() => FakeSocket.all.length > previousCount, "game socket");
  const native = FakeSocket.all[FakeSocket.all.length - 1];
  native.open(); native.message("connected");
  if (token) {
    await until(() => native.sent.some(s => parseMessage(s)?.[0] === "auth"), "game auth");
    await beforeAuth();
    native.message("authSuccess");
  }
  await until(() => native.sent.some(s => parseMessage(s)?.[0] === "join"), "game join");
  return { native, join: native.sent.map(parseMessage).find(([event]) => event === "join")[1] };
}
const pageTitles = {
  "/play": "Play Mafia Online Free — UltiMafia",
  "/profile": "Profile | UltiMafia",
};
function PageTitleSite({ path, delay }) {
  useEffect(() => {
    const apply = () => { document.title = pageTitles[path]; };
    if (!delay) {
      apply();
      return;
    }
    const timeout = setTimeout(apply, delay);
    return () => clearTimeout(timeout);
  }, [path, delay]);
  return null;
}
function PageTitleFixture() {
  const [hosted, setHosted] = useState(false);
  const [page, setPage] = useState({ path: "/play", inGame: false, round: 0, delay: 0 });
  useSiteTitleRestore(page.inGame, {
    pathname: page.inGame ? "/game/fixture-game" : page.path,
    search: "",
  });
  useEffect(() => {
    api = { setHosted, setPage: patch => setPage(current => ({ ...current, ...patch })) };
  });
  return <>
    <PageTitleSite path={page.path} delay={page.delay} />
    <ViewActivityContext.Provider value={page.inGame}>
      {hosted && <ChangeHead title={`🔪 ${page.round} - Day`} />}
    </ViewActivityContext.Provider>
  </>;
}

function ReviewTitleFixture() {
  const [active, setActive] = useState(true);
  useEffect(() => { api = { setActive }; });
  const reviewUser = {
    ...user, loaded: true, loggedIn: true, id: "fixture-member",
    settings: { hideRankedModal: true, hideCompetitiveModal: true },
    refreshHearts: ignore, refreshGameMembership: ignore,
    setInGame: ignore, refreshUser: ignore,
    autoContrastColor: color => color,
  };
  return <UserContext.Provider value={reviewUser}>
    <SiteInfoContext.Provider value={siteInfo}>
      <Game gameId="fixture-game" active={active} joinSearch="" onLeave={ignore} />
    </SiteInfoContext.Provider>
  </UserContext.Provider>;
}

function MembershipFixture({ forum = false, chat = false }) {
  return <SiteInfoContext.Provider value={siteInfo}>
    <UserProvider setUserLoading={ignore} setSiteTheme={ignore}>
      <MemoryRouter initialEntries={["/forum/fixture"]}>
        <MembershipDriver /><InGameWarning />
        {forum && <Routes><Route path="/forum/:boardId" element={<Board updateForumNavInfo={ignore} />} /></Routes>}
        {chat && <Chat />}
      </MemoryRouter>
    </UserProvider>
  </SiteInfoContext.Provider>;
}
function OverGameWarningFixture() {
  const [settings, updateSettings] = useSettingsReducer();
  const game = {
    selectedPanel: "chat",
    setSelectedPanel: ignore,
    settings,
    updateSettings,
    overGameWarning: <InGameWarning inFlow />,
  };
  return <MemoryRouter initialEntries={["/game/review"]}>
    <UserContext.Provider value={{ ...user, loggedIn: true, id: "fixture-member", inGame: "live-game", refreshGameMembership: ignore }}>
      <SiteInfoContext.Provider value={siteInfo}>
        <GameContext.Provider value={game}>
          <div className="game" style={{ display: "flex", flexDirection: "column", height: "100vh" }}>
            <MobileLayout
              outerLeftContent={<span>players</span>}
              centerContent={<span>review</span>}
              innerRightContent={<span>actions</span>}
              additionalInfoContent={<span>info</span>}
            />
          </div>
        </GameContext.Provider>
      </SiteInfoContext.Provider>
    </UserContext.Provider>
  </MemoryRouter>;
}
function MobileNavHeightFixture() {
  return <MemoryRouter initialEntries={["/play"]}>
    <UserContext.Provider value={{ ...user, loggedIn: true }}>
      <MobileNav />
    </UserContext.Provider>
  </MemoryRouter>;
}
function TutorialOverlayFixture() {
  const [settings, updateSettings] = useSettingsReducer();
  const socketRef = useRef(null);
  if (!socketRef.current) {
    socketRef.current = {
      on(event, callback) {
        if (event === "tutorial") callback({ text: "Tutorial step", canContinue: false });
        return callback;
      },
      off() {},
      send() {},
    };
  }
  const game = {
    selectedPanel: "chat",
    setSelectedPanel: ignore,
    settings,
    updateSettings,
    overGameWarning: null,
  };
  return <MemoryRouter initialEntries={["/game/review"]}>
    <UserContext.Provider value={{ ...user, loggedIn: true, id: "fixture-member", inGame: "live-game", refreshGameMembership: ignore }}>
      <SiteInfoContext.Provider value={siteInfo}>
        <GameContext.Provider value={game}>
          <div className="game" style={{ display: "flex", flexDirection: "column", height: "100vh" }}>
            <MobileLayout
              outerLeftContent={<span>players</span>}
              centerContent={<span>review</span>}
              innerRightContent={<span>actions</span>}
              additionalInfoContent={<span>info</span>}
            />
            <TutorialOverlay socket={socketRef.current} />
          </div>
        </GameContext.Provider>
      </SiteInfoContext.Provider>
    </UserContext.Provider>
  </MemoryRouter>;
}
function LobbyFixture() {
  const [active, setActive] = useState(true);
  useEffect(() => { api = { setActive }; });
  return <MemoryRouter initialEntries={["/play?lobby=Main"]}>
    <UserContext.Provider value={user}><SiteInfoContext.Provider value={siteInfo}>
      <ViewActivityContext.Provider value={active}><InGameContext.Provider value={!active}>
        <LobbyBrowser />
      </InGameContext.Provider></ViewActivityContext.Provider>
    </SiteInfoContext.Provider></UserContext.Provider>
  </MemoryRouter>;
}
function BackFixture() {
  const [first, setFirst] = useState(false);
  const [second, setSecond] = useState(false);
  useDismissOnBack(first, () => setFirst(false));
  useDismissOnBack(second, () => setSecond(false));
  useEffect(() => { api = { setFirst, setSecond, first, second }; });
  return <span>{String(first)}:{String(second)}</span>;
}

const pending = [];
let deferChatConnect = false;
let reviewFixture = false;
const originalAdapter = axios.defaults.adapter;
axios.defaults.adapter = config => new Promise((resolve, reject) => {
  if (config.url === "/api/user/online") return resolve({data: {}, status: 200, headers: {}, config});
  if (reviewFixture && config.url === "/api/game/fixture-game/info") {
    return resolve({data: {endTime: 1, settings: {}}, status: 200, headers: {}, config});
  }
  if (config.url === "/api/forums/board/fixture") {
    return resolve({data: {id:"fixture", name:"Forum", threads:[], pinnedThreads:[]}, status:200, headers:{}, config});
  }
  // Joining now separately refreshes hearts. Do not count that balance-only
  // request as the membership response controlled by MembershipFixture.
  if (config.url === "/api/user/info" && config.cancelToken) {
    return resolve({ data: { id: "member", goldHearts: 4 }, status: 200, headers: {}, config });
  }
  if (config.url === '/api/chat/connect' && deferChatConnect) {
    pending.push({url:config.url,config,resolve:data=>resolve({data,status:200,headers:{},config})});
    return;
  }
  if (config.url === "/api/auth/guest" || /^\/api\/game\/fixture-game\/(info|connect)(\?|$)/.test(config.url)) {
    pending.push({ url: config.url, config, resolve: data => resolve({ data, status: 200, headers: {}, config }), reject });
    return;
  }
  if (config.url !== '/api/setup/fixture' && config.url !== '/api/user/info' && config.url !== '/api/chat/dmAccess' &&
      config.url !== '/api/game/membership' && !config.url.startsWith('/api/user/') &&
      !config.url.startsWith('/api/game/list?')) {
    const data = config.url.startsWith('/api/game/openCounts') ? {counts:{},hasOpen:false}
      : config.url.startsWith('/api/setup/featuredSetup') ? null
      : config.url.startsWith('/api/chat/connect') ? '' : [];
    return resolve({data, status:200, headers:{}, config});
  }
  pending.push({url: config.url, config, resolve: data => resolve({data, status: 200, headers: {}, config}), reject});
});
const fakeProfile = id => ({id, name: id, stats: {}, settings: {}, groups: [], achievements: [], gamesPlayed: 0});

function NewMessageFixture() {
  const [view, setView] = useState({
    messageCount: 10, transcriptKey: "day-1:public", enabled: true, autoScroll: false,
  });
  const count = useNewMessageCount(view);
  useEffect(() => { api = { update: patch => setView(current => ({ ...current, ...patch })) }; });
  return <span id="new-message-count">{count}</span>;
}

async function updateMessageView(patch, expected) {
  api.update(patch);
  await wait();
  assert(document.querySelector("#new-message-count").textContent === String(expected),
    `expected ${expected} new messages after ${JSON.stringify(patch)}`);
}

const obituaryHistory = {
  currentState: 2,
  states: { 1: {
    name: "Day 1", meetings: {}, alerts: [],
    obituaries: { Night: {
      id: "1:Night", source: "Night", time: 123456,
      obituaries: [{
        id: "alice", playerInfo: { name: "Alice" },
        snippets: {
          deathMessage: "Alice was killed.",
          revealMessage: "Alice's role is Villager.",
          lastWill: ":will: Alice did not leave a will.",
        },
      }, {
        id: "bob", playerInfo: { name: "Bob" },
        snippets: { deathMessage: ":bomb: Bob explodes into a thousand pieces." },
      }],
    } },
  } },
};
const obituaryTheme = getSiteTheme();

function ObituaryFixture({ review = false, singleState = false }) {
  const [settings, updateSettings] = useSettingsReducer();
  useEffect(() => { updateSettings({ type: "load" }); }, []);
  useEffect(() => { api = { settings, updateSettings }; });
  const game = {
    gameId: "obituary-fixture", gameType: "Mafia", review,
    history: { ...obituaryHistory, currentState: review ? 2 : 1 },
    stateViewing: 1, players: {}, spectators: {},
    settings, updateSettings, speechFilters: {}, options: {}, kudos: null,
    updateHistory: ignore, getSetupGameSetting: () => false,
    onMessageQuote: ignore, onPinMessage: ignore, isMessagePinned: () => false,
  };
  return <ThemeProvider theme={obituaryTheme}><UserContext.Provider value={{ ...user, autoContrastColor: color => color }}>
    <SiteInfoContext.Provider value={{ ...siteInfo, roles: { Mafia: [{ name: "Villager" }] } }}>
      <GameContext.Provider value={game}>
        <GameTypeContext.Provider value={{ singleState }}>
          <div className="game-session"><div className="game" style={{ maxWidth: 700 }}>
            <SettingsMenu /><TextMeetingLayout seatActions={false} />
          </div></div>
        </GameTypeContext.Provider>
      </GameContext.Provider>
    </SiteInfoContext.Provider>
  </UserContext.Provider></ThemeProvider>;
}

async function joinedEscapeGame(type = "Fixture") {
  mountGameSession("/play");
  await until(() => api, "initial Play route");
  api.navigate("/game/fixture-game");
  const { native } = await authenticateGame(await nextGameRequest(false), undefined, ignore, type);
  native.message('options:object:' + JSON.stringify({ ranked: false, competitive: false, gameTypeOptions: {} }));
  if (type === "Mafia" || type === "Bounce") {
    native.message("setup:object:" + JSON.stringify({ ...publicGame.setup, gameType: type, roles: [{}] }));
  }
  native.message('players:object:{}');
  native.message('spectators:object:{}');
  native.message('history:object:' + JSON.stringify({ '-1': { name: 'Pregame', meetings: {}, alerts: [], roles: {}, dead: {}, exorcised: {} } }));
  native.message('loaded');
  await until(() => document.querySelector('#fixture-membership').textContent === 'fixture-game'
    && root.querySelector('.game.no-highlight'), "loaded game membership");
  await wait();
  return native;
}
const escapeGame = () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
const leavePackets = native => native.sent.map(parseMessage).filter(([event]) => event === 'leave').length;
const leaveDialog = () => document.querySelector('[role="dialog"]');
async function expectLeaveConfirmation(native) {
  escapeGame();
  await until(() => leaveDialog() || !api.hostedGameId, "Escape response");
  assert(leaveDialog()?.textContent.includes('Are you sure you want to leave?'), "Escape bypassed confirmation");
  assert(leavePackets(native) === 0, "Escape sent leave before confirmation");
  assert(window.location.pathname === '/game/fixture-game', "Escape navigated away");
}
async function cancelEscapeLeave(native) {
  [...leaveDialog().querySelectorAll('button')].find(button => button.textContent === 'Stay').click();
  await until(() => !leaveDialog(), "Stay closes dialog");
  await wait(150); // let the dialog marker's actual browser Back land
  assert(leavePackets(native) === 0 && native.readyState === 1, "Stay left or disconnected game");
  assert(api.hostedGameId === 'fixture-game' && window.location.pathname === '/game/fixture-game', "Stay discarded session or route");
  assert(document.querySelector('#fixture-membership').textContent === 'fixture-game', "Stay cleared client membership");
}
async function escapeLeaveTests() {
  await run("Escape immediately after joining asks and Stay retains membership", async () => {
    const native = await joinedEscapeGame();
    await expectLeaveConfirmation(native);
    await cancelEscapeLeave(native);
  });
  await run("profile Return then Escape always asks, repeated Stay keeps the same session", async () => {
    const native = await joinedEscapeGame();
    for (let cycle = 0; cycle < 2; cycle++) {
      document.querySelector('#fixture-profile').click();
      await until(() => window.location.pathname === "/user/fixture-player", "open player profile");
      escapeGame(); await wait();
      assert(!leaveDialog() && leavePackets(native) === 0, "hidden game handled profile Escape");
      document.querySelector('#fixture-return').click();
      await until(() => window.location.pathname === "/game/fixture-game", "Return to game");
      await wait();
      await expectLeaveConfirmation(native);
      await cancelEscapeLeave(native);
      assert(FakeSocket.all.length === 1, "profile round trip reconnected game");
    }
  });
  await run("a game starting after Return cannot use a captured pregame leave shortcut", async () => {
    const native = await joinedEscapeGame();
    document.querySelector('#fixture-profile').click();
    await until(() => !api.inGame, "profile before start");
    document.querySelector('#fixture-return').click();
    await until(() => api.inGame, "Return before start"); await wait();
    native.message('state:object:' + JSON.stringify({ id: 0, name: 'Day 1' }));
    await wait();
    await expectLeaveConfirmation(native);
    // MUI owns Escape while its modal is open; dispatch at that modal rather
    // than directly at window, which would skip MUI's normal close handler.
    leaveDialog().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await until(() => !leaveDialog(), "dialog Escape cancels");
    await wait(150);
    assert(leavePackets(native) === 0 && native.readyState === 1, "dialog Escape left game");
    assert(api.inGame && api.hostedGameId === 'fixture-game', "dialog Escape discarded session");
    assert(document.querySelector('#fixture-membership').textContent === 'fixture-game', "dialog Escape cleared membership");
    await expectLeaveConfirmation(native);
    window.history.back();
    await until(() => !leaveDialog(), "browser Back cancels dialog");
    await wait(150);
    assert(leavePackets(native) === 0 && native.readyState === 1 && api.inGame,
      "dialog Back left or disconnected game");
  });
  await run("returned game confirmation intentionally leaves once and restores profile", async () => {
    const native = await joinedEscapeGame();
    document.querySelector('#fixture-profile').click();
    await until(() => !api.inGame, "profile");
    document.querySelector('#fixture-return').click();
    await until(() => api.inGame, "Return"); await wait();
    await expectLeaveConfirmation(native);
    [...leaveDialog().querySelectorAll('button')].find(button => button.textContent === 'Leave').click();
    await until(() => !api.hostedGameId, "confirmed leave teardown");
    await wait(150);
    assert(leavePackets(native) === 1, "confirmation must send exactly one leave");
    assert(native.readyState === 3, "confirmed leave did not close socket");
    assert(document.querySelector('#fixture-membership').textContent === 'none', "confirmed leave kept client membership");
    assert(window.location.pathname === '/user/fixture-player', "confirmed leave lost profile return destination");
  });
}

async function tests() {
  await run("Bounce sends only held buttons from the active Arena and releases on navigation", async () => {
    const native = await joinedEscapeGame("Bounce");
    native.message("self:string:one");
    native.message('players:object:{"one":{"id":"one","name":"Player","userId":"fixture-member"}}');
    native.message("bounceInit:object:" + JSON.stringify({ mode: "Arrows", map: DEFAULT_MAPS[0] }));
    native.message('state:object:{"id":0,"name":"Match","extraInfo":{"mode":"Arrows"}}');
    const arena = () => root.querySelector(".bounce-canvas");
    const controls = () => root.querySelector(".bounce-touch-special");
    await until(controls, "match opens the mobile Arena");
    const input = () => native.sent.map(parseMessage).filter(([event]) => event === "bounceInput")
      .map(([, data]) => Object.keys(data).filter(key => data[key]).sort().join(","));
    const key = (type, code) => window.dispatchEvent(
      new KeyboardEvent(type, { key: code.replace(/^Key/, ""), code, bubbles: true, cancelable: true })
    );
    // An inactive retained site dialog can still be in the document.
    const overlay = document.createElement("div");
    overlay.className = "MuiModal-root";
    overlay.hidden = true;
    document.body.append(overlay);
    try {
      key("keydown", "KeyW");
      assert(input().at(-1) === "up", "W did not control immediately without a canvas click");
      key("keyup", "KeyW");
      key("keydown", "KeyZ");
      key("keydown", "ArrowRight");
      for (const type of ["pointerdown", "pointermove", "pointerup"]) {
        arena().dispatchEvent(new PointerEvent(type, { bubbles: true, clientX: 20, clientY: 40 }));
      }
      key("keydown", "KeyD");
      key("keyup", "ArrowRight");
      assert(input().slice(-2).join("|") === "special|right,special", "pointer or alias changed the held shot");
      key("keyup", "KeyZ");
      assert(input().at(-1) === "right", "releasing Draw also released movement");
      root.querySelector('[data-tutorial="chat-tab"]').click();
      await until(() => !controls() && input().at(-1) === "", "Chat releases the Arena");
      key("keydown", "KeyX");
      key("keyup", "KeyD");
      assert(input().length === 6, "hidden panel processed input");
      root.querySelector('[data-tutorial="actions-tab"]').click();
      await until(controls, "back to Arena");
      overlay.hidden = false;
      key("keydown", "KeyZ");
      assert(input().length === 6, "visible dialog passed keys through to Arena");
      overlay.hidden = true;
      key("keydown", "KeyY");
      assert(input().at(-1) === "special", "alternate Draw binding missing");
      api.navigate("/user/fixture-player");
      await until(() => !api.inGame && input().at(-1) === "", "retained game did not release Draw");
      key("keydown", "ArrowUp");
      assert(input().length === 8, "inactive game received keys");
      api.navigate("/game/fixture-game");
      await until(controls, "return to same match");
      native.message("isSpectator:boolean:true");
      await until(() => !controls(), "spectators cannot control the Arena");
      key("keydown", "ArrowLeft");
      assert(input().length === 8, "spectator input reached the server");
      assert(FakeSocket.all.length === 1, "return replaced the game connection");
    } finally {
      overlay.remove();
    }
  });
  await run("replying to a visible earlier message returns to the current composer", async () => {
    const native = await joinedEscapeGame("Mafia");
    const self = { id: "reply-self", name: "ReplyUser" };
    const speaker = { id: "reply-speaker", name: "EarlierSpeaker" };
    const original = {
      id: "earlier-message", meetingId: "earlier-room", senderId: speaker.id,
      time: Date.now(), content: "Earlier visible chat", quotable: true,
    };
    const meeting = (id, name, messages) => ({
      id, name, messages, amMember: true, canTalk: true, speech: true,
      members: [{ id: self.id }, { id: speaker.id }], votes: {}, voteRecord: [],
    });
    const phase = (name, room) => ({
      name, meetings: { [room.id]: room }, selTab: room.id, roles: {},
      dead: {}, exorcised: {}, alerts: [], obituaries: {}, stateEvents: [],
    });
    native.message("self:string:" + self.id);
    native.message("players:object:" + JSON.stringify({ [self.id]: self, [speaker.id]: speaker }));
    native.message("history:object:" + JSON.stringify({
      [-1]: phase("Pregame", meeting("earlier-room", "Pregame", [original])),
      [-2]: phase("Postgame", meeting("current-room", "Postgame", [])),
    }));
    const previous = () => root.querySelector('button[aria-label="Previous phase"]:not(:disabled)');
    await until(previous, "postgame can navigate to the earlier phase");
    previous().click();
    const source = () => root.querySelector(`[data-message-id="${original.id}"] .content`);
    await until(source, "visible original in the earlier phase");
    assert(!root.querySelector("#speechInput"), "earlier phase unexpectedly has a composer");

    const gesture = (type, x) => {
      const target = source();
      const touch = new Touch({ identifier: 1, target, clientX: x, clientY: 60 });
      target.dispatchEvent(new TouchEvent(type, {
        bubbles: true, cancelable: true,
        touches: type === "touchend" ? [] : [touch], changedTouches: [touch],
      }));
    };
    gesture("touchstart", 200);
    gesture("touchmove", 100);
    gesture("touchend", 100);
    await until(() => root.querySelector(".reply-preview") && root.querySelector("#speechInput"),
      "postgame composer opens with the earlier reply target");
    const input = root.querySelector("#speechInput");
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value").set.call(input, "Reply from postgame");
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    const reply = () => native.sent.map(parseMessage).find(([event]) => event === "reply")?.[1];
    await until(reply, "historical reply is sent");
    assert(reply().quote.fromMeetingId === "earlier-room" && Number(reply().quote.fromState) === -1 &&
      reply().message.meetingId === "current-room", "reply changed its source or destination");
  });
  await run("exorcisms move the existing roster row without a refresh", async () => {
    const native = await joinedEscapeGame("Mafia");
    const player = { id: "roster-player", name: "RosterFixture", userId: "roster-user" };
    native.message("players:object:" + JSON.stringify({ [player.id]: player }));
    native.message("state:object:" + JSON.stringify({ id: 0, name: "Day 1" }));
    const rows = () => [...root.querySelectorAll('[data-player-name="RosterFixture"]')];
    const inUnderworld = () => rows().some((row) =>
      [...row.parentElement.children]
        .slice(0, [...row.parentElement.children].indexOf(row))
        .filter((element) => element.classList.contains("section-title"))
        .at(-1)?.textContent.trim() === "Underworld"
    );
    await until(() => rows().length > 0, "player in the roster");
    native.message("exorcised:object:" + JSON.stringify({ playerId: player.id, exorcised: true }));
    await until(inUnderworld, "player moves to Underworld");
    assert(rows().every((row) => row.classList.contains("dead")), "exorcised players also appeared in the living roster");
    native.message("exorcised:object:" + JSON.stringify({ playerId: player.id, exorcised: false }));
    await until(() => !inUnderworld() && rows().length > 0, "player returns to the roster");
  });
  await escapeLeaveTests();
  await run("compact obituaries use real chat rows and saved in-game settings", async () => {
    const saved = localStorage.getItem("gameSettings");
    localStorage.setItem("gameSettings", JSON.stringify({ timestamps: true }));
    try {
      mount(<MemoryRouter><ObituaryFixture /></MemoryRouter>);
      await until(() => api && root.querySelector(".newspaper"), "default newspaper");
      assert(api.settings.legacyObituaries === false, "existing settings must default to newspapers");
      const settingsButton = [...root.querySelectorAll("button")].find(button => button.textContent.includes("Settings"));
      settingsButton.click(); await wait();
      const label = [...root.querySelectorAll("label")].find(label => label.textContent.includes("Compact Obituaries"));
      assert(label, "in-game obituary option missing");
      label.click(); await wait();
      [...root.querySelectorAll("button")].find(button => button.textContent === "Save").click();
      await until(() => root.querySelectorAll(".content.server").length === 2, "one compact alert per death");
      assert(!root.querySelector(".newspaper"), "legacy mode still renders a newspaper");
      const lines = [...root.querySelectorAll(".content.server")];
      assert(lines[0].textContent.includes("Alice was killed."), "death text changed");
      assert(lines[0].textContent.includes("Alice's role is") && lines[0].querySelector(".role"), "reveal must stay in the same box with its inline role icon");
      assert(lines[0].textContent.includes("Alice did not leave a will.") && lines[0].querySelector(".emote"), "will and its icon must stay in the same box");
      assert(lines[0].querySelectorAll("br").length === 2, "death/reveal/will need separate lines");
      assert(lines[1].textContent.includes("Bob explodes") && !lines[0].textContent.includes("Bob"), "different deaths must not share a box");
      assert(root.querySelectorAll(".message .time").length === 2, "each death needs one timestamp");
      assert(JSON.parse(localStorage.getItem("gameSettings")).legacyObituaries, "preference was not saved");
      ReactDOM.unmountComponentAtNode(root);
      mount(<MemoryRouter><ObituaryFixture /></MemoryRouter>);
      await until(() => api?.settings.legacyObituaries && root.querySelectorAll(".content.server").length === 2, "saved preference reload");
      api.updateSettings({ type: "setProp", propName: "timestamps", propval: false });
      await until(() => !root.querySelector(".message .time"), "timestamp option");
      api.updateSettings({ type: "setProp", propName: "legacyObituaries", propval: false });
      await until(() => root.querySelector(".newspaper"), "switch back to newspapers");
    } finally {
      if (saved === null) localStorage.removeItem("gameSettings");
      else localStorage.setItem("gameSettings", saved);
    }
  });

  await run("legacy obituaries render historical and combined review transcripts", async () => {
    const saved = localStorage.getItem("gameSettings");
    localStorage.setItem("gameSettings", JSON.stringify({ legacyObituaries: true }));
    try {
      for (const singleState of [false, true]) {
        mount(<MemoryRouter><ObituaryFixture review singleState={singleState} /></MemoryRouter>);
        await until(() => root.querySelectorAll(".content.server").length === 2, "one compact review alert per death");
        assert(!root.querySelector(".newspaper"), "review ignored legacy setting");
        ReactDOM.unmountComponentAtNode(root);
      }
    } finally {
      if (saved === null) localStorage.removeItem("gameSettings");
      else localStorage.setItem("gameSettings", saved);
    }
  });

  await run("game entry query survives browsing before the lazy game mounts", async () => {
    mountGameSession("/game/fixture-game?spectate=true", { delayed: true });
    await until(() => api?.hostedGameId, "hosted game entry");
    api.navigate("/play"); await until(() => !api.inGame, "browse before game mount");
    api.setGameMounted(true);
    const request = await nextGameRequest(true);
    const { join } = await authenticateGame(request);
    assert(join.spectate === true, "lazy mount lost spectator intent");
  });

  await run("authenticated spectator joins and reconnects keep their intent while browsing", async () => {
    mountGameSession("/game/fixture-game?spectate=true");
    const request = await nextGameRequest(true);
    api.navigate("/play"); await until(() => !api.inGame, "browse during connect");
    const { native, join } = await authenticateGame(request);
    assert(join.spectate === true, "auth join took a player seat");
    api.navigate("/game/fixture-game"); await until(() => api.inGame, "return without a spectator query");
    assert(FakeSocket.all.length === 1 && api.hostedGameSearch === "?spectate=true",
      "ordinary return replaced the socket or changed join intent");
    api.navigate("/play?bot"); await until(() => !api.inGame, "browse again before reconnect");
    native.close();
    const reconnect = await nextGameRequest(true);
    const returned = await authenticateGame(reconnect, "reconnect-token");
    assert(returned.join.spectate === true, "reconnect lost spectator intent");
  });

  await run("navigation between socket authentication and join cannot change spectate intent", async () => {
    mountGameSession("/game/fixture-game?spectate=true");
    const request = await nextGameRequest(true);
    const { join } = await authenticateGame(request, "fixture-token", async () => {
      api.navigate("/play"); await until(() => !api.inGame, "browse while authentication is pending");
    });
    assert(join.spectate === true, "auth response used the new page's query");
  });

  await run("only a server-confirmed seat change replaces spectator reconnect intent", async () => {
    mountGameSession("/game/fixture-game?spectate=true");
    const first = await authenticateGame(await nextGameRequest(true));
    first.native.message("isSpectator:boolean:true");
    first.native.message("takeSeatFailed:string:No open seats.");
    first.native.close();
    const retry = await authenticateGame(await nextGameRequest(true), "retry-token");
    assert(retry.join.spectate === true, "failed seat request stopped spectating");
    // takeSeat sends this only after successfully creating the player.
    retry.native.message("isSpectator:boolean:false");
    api.navigate("/play"); await until(() => !api.inGame, "browse after taking a seat");
    retry.native.close();
    const seated = await authenticateGame(await nextGameRequest(false), "seated-token");
    assert(seated.join.spectate === false, "reconnect gave up the confirmed player seat");
  });

  await run("guest spectators keep their intent when the page changes before joining", async () => {
    mountGameSession("/game/fixture-game?spectate=true", { guest: true });
    const request = await nextGameRequest(true);
    api.navigate("/play"); await until(() => !api.inGame, "guest browses during connect");
    const { join } = await authenticateGame(request, "guest-token");
    assert(join.spectate === true, "guest join took a player seat");
  });

  await run("unrelated site queries cannot change a player or bot join", async () => {
    mountGameSession("/game/fixture-game?bot");
    const request = await nextGameRequest(false);
    api.navigate("/play?spectate=true"); await until(() => !api.inGame, "browse during player connect");
    const { join } = await authenticateGame(request);
    assert(join.spectate === false && join.isBot === true, "site query changed the session's join flags");
  });

  await run("explicit Spectate and Join request the role once over the retained socket", async () => {
    const native = await joinedEscapeGame("Bounce");
    const sent = () => native.sent.map(parseMessage).map(([event]) => event)
      .filter(event => event === "spectate" || event === "takeSeat");
    api.navigate("/play"); await until(() => !api.inGame, "browse from seated game");
    const link = [...root.querySelectorAll("a")].find(el => el.textContent === "Spectate");
    assert(link, "lobby spectator link missing");
    assert(link.getAttribute("href") === "/game/fixture-game?spectate=true", "wrong spectator destination");
    link.click();
    await until(() => api.inGame && sent().length === 1, "no spectate request");
    assert(sent()[0] === "spectate", "wrong spectator action");
    native.message("isSpectator:boolean:true");
    await until(() => window.location.search === "?spectate=true", "spectator URL not confirmed");
    api.navigate("/play"); await until(() => !api.inGame, "browse as spectator");
    [...root.querySelectorAll("a")].find(el => el.textContent === "Join").click();
    await until(() => api.inGame && sent().length === 2, "no seat request");
    native.message("isSpectator:boolean:false");
    await until(() => window.location.search === "", "seat URL not confirmed");
    await wait();
    assert(sent().join() === "spectate,takeSeat", "duplicated membership request");
    assert(FakeSocket.all.length === 1 && native.readyState === 1, "membership change replaced the socket");
    assert(pending.every(request => request.handled), "same-game click started another HTTP join");
  });

  await run("full public lobbies retain Spectate without exposing restricted games", async () => {
    const cases = [
      [{ players: 9 }, true, ["Join", "Spectate"]],
      [{ players: 10 }, true, ["Spectate"]],
      [{ status: "In Progress", players: 10 }, true, ["Spectate"]],
      [{ players: 10, spectating: false }, true, []],
      [{ players: 10, private: true }, true, []],
      [{ players: 10, broken: true }, true, []],
      [{ players: 10 }, false, ["Spectate"]],
      [{ players: 10, private: true }, false, []],
      [{ status: "Finished", players: 10 }, false, ["Review"]],
      [{ status: "Finished", players: 10, private: true, reviewable: true }, true, ["Review"]],
      [{ status: "Finished", players: 10, private: true, reviewable: false }, true, []],
      [{ status: "Finished", players: 10, private: true, reviewable: true }, false, []],
    ];
    for (const [patch, loggedIn, expected] of cases) {
      mount(<MemoryRouter><UserContext.Provider value={{ ...user, loggedIn }}><SiteInfoContext.Provider value={siteInfo}>
        <GameRow small game={{ ...publicGame, ...patch }} />
      </SiteInfoContext.Provider></UserContext.Provider></MemoryRouter>);
      await wait();
      const buttons = [...root.querySelectorAll("a")].filter(el => el.getAttribute("href")?.startsWith("/game/"));
      assert(JSON.stringify(buttons.map(el => el.textContent)) === JSON.stringify(expected),
        "wrong lobby controls: " + JSON.stringify({ patch, loggedIn, actual: buttons.map(el => el.textContent) }));
      const locks = root.querySelectorAll('i[title="Private"]');
      assert(locks.length === (patch.private ? 1 : 0),
        "wrong private lock indication: " + JSON.stringify({ patch, locks: locks.length }));
    }
  });

  await run("unread messages exclude initial history, accumulate live arrivals and clear at bottom", async () => {
    mount(<NewMessageFixture />);
    await until(() => api, "message fixture mount");
    assert(document.querySelector("#new-message-count").textContent === "0", "initial history counted");
    await updateMessageView({ messageCount: 12 }, 2);
    await updateMessageView({ messageCount: 15 }, 5);
    await updateMessageView({ autoScroll: true }, 0);
    await updateMessageView({ messageCount: 17 }, 0);
    await updateMessageView({ autoScroll: false }, 0);
    await updateMessageView({ messageCount: 18 }, 1);
  });

  await run("review and historical transcripts never accumulate unread messages", async () => {
    mount(<NewMessageFixture />);
    await until(() => api, "message fixture mount");
    await updateMessageView({ messageCount: 11 }, 1);
    await updateMessageView({ enabled: false, messageCount: 40 }, 0);
    await updateMessageView({ transcriptKey: "day-2:public", messageCount: 100 }, 0);
    await updateMessageView({ transcriptKey: "day-3:public", messageCount: 200 }, 0);
    await updateMessageView({ messageCount: 250 }, 0);
    await updateMessageView({ enabled: true, messageCount: 300 }, 0);
    await updateMessageView({ messageCount: 301 }, 1);
  });

  await run("day, meeting, filter and voting-log changes reset the unread baseline", async () => {
    mount(<NewMessageFixture />);
    await until(() => api, "message fixture mount");
    let messageCount = 10;
    for (const transcriptKey of ["day-2:public", "day-2:mafia", "filter-cleared", "voting-log-on", "other-game"]) {
      await updateMessageView({ messageCount: ++messageCount }, 1);
      messageCount += 50;
      await updateMessageView({ transcriptKey, messageCount }, 0);
    }
    await updateMessageView({ messageCount: ++messageCount }, 1);
  });

  await run("retained routes see their view URL; lifecycle sees actual navigation", async () => {
    FakeSocket.all = [];
    mount(<MemoryRouter initialEntries={["/play?lobby=Main#list"]}><Routes><Route path="/*" element={<SessionApp />} /></Routes></MemoryRouter>);
    await until(() => api, "session fixture mount");
    document.querySelector('#site-increment').click();
    document.querySelector('#enter-game').click();
    await until(() => api.inGame && document.querySelector('#session-value') && FakeSocket.all.length === 1, "game mount and socket effect");
    assert(document.querySelector('#site-value').textContent === '1', 'site state remounted');
    assert(document.querySelector('#view-route').textContent === '/play', 'saved matching changed');
    assert(document.querySelector('#actual-route').textContent === '/game/one', 'real navigation was hidden');
    assert(document.querySelector('#site-active').textContent === 'false', 'hidden view remains active');
    FakeSocket.all[0].message('message:string:one'); await wait();
    api.navigate('/other'); await wait();
    FakeSocket.all[0].message('message:string:two'); await wait();
    api.navigate('/game/one'); await wait();
    assert(FakeSocket.all.length === 1, 'navigation replaced the socket');
    assert(document.querySelector('#session-value').textContent === '2', 'hidden session lost updates');
    api.leaveGameSession(); await wait();
    assert(!document.querySelector('#session-value'), 'leave retained the session');
    assert(FakeSocket.all[0].readyState === 3, 'leave did not dispose socket');
    assert(document.querySelector('#view-route').textContent === '/other', 'leave lost previous page');
  });

  await run("returning from a profile to a retained game stops native media and removes provider players", async () => {
    const savedOptions = localStorage.getItem("mediaOptions");
    localStorage.setItem("mediaOptions", JSON.stringify({volume:0.25,muted:true}));
    try {
      mount(<MemoryRouter initialEntries={["/game/one"]}><SessionApp /></MemoryRouter>);
      await until(() => api?.hostedGameId === "one", "initial game");
      const socket = FakeSocket.all[FakeSocket.all.length - 1];
      api.navigate("/user/profile");
      await until(() => root.querySelectorAll("#profile-media iframe").length === 5, "profile players");
      document.getElementById("site-increment").click();
      document.querySelector('[aria-label="Collapse media player"]').click();
      const players = [...root.querySelectorAll("audio, video")];
      assert(players.length === 2, "native audio and video rendered");
      for (const player of players) {
        assert(player.volume === 0.25 && player.muted, "saved media options applied");
        await player.play();
        assert(!player.paused, "native media playing before navigation");
      }
      document.getElementById("enter-game").click();
      await until(() => api.inGame, "return to game");
      assert(!root.querySelector("#profile-media audio, #profile-media video, #profile-media iframe"), "inactive profile must not retain media players");
      await until(() => players.every(player => player.paused), "detached native media stopped");
      assert(socket.readyState === 1, "return preserves game socket");
      assert(document.getElementById("site-value").textContent === "1", "profile state retained");
      api.navigate("/user/profile");
      await until(() => root.querySelectorAll("#profile-media iframe").length === 5, "players recreated on profile return");
      assert(root.querySelector("audio") !== players[0], "return creates a fresh player");
      await until(() => root.querySelector("audio").volume === 0.25 && root.querySelector("audio").muted, "recreated player restores saved media options");
      assert(document.querySelector('[aria-label="Expand media player"]'), "collapsed preference retained");
    } finally {
      if (savedOptions === null) localStorage.removeItem("mediaOptions");
      else localStorage.setItem("mediaOptions", savedOptions);
    }
  });

  await run("inactive view redirects and old imperative callbacks cannot redirect a game", async () => {
    mount(<MemoryRouter initialEntries={["/play"]}><SessionApp /></MemoryRouter>);
    await until(()=>api && viewActions,'navigation guard fixture');
    const oldNavigate = viewActions.navigate;
    api.navigate('/game/one'); await until(()=>api.inGame && api.hostedGameId,'enter game');
    oldNavigate('/other'); await wait();
    assert(api.inGame,'inactive imperative callback redirected game');
    viewActions.setRedirect(true); await wait();
    assert(api.inGame,'inactive declarative redirect redirected game');
    api.navigate('/play'); await until(()=>!api.inGame && document.querySelector('#view-route')?.textContent==='/other','deferred redirect did not apply on return');
  });

  await run("explicit leave preserves the previous query/hash and the same scroll element", async () => {
    mount(<MemoryRouter initialEntries={["/play?lobby=Sandbox#list"]}><SessionApp /></MemoryRouter>);
    await until(() => api, 'return fixture');
    const scroller = document.querySelector('#site-scroll'); scroller.scrollTop = 42;
    document.querySelector('#enter-game').click();
    await until(() => api.inGame && api.hostedGameId, 'enter game');
    api.leaveGameSession(); await until(() => !api.inGame, 'leave game');
    assert(document.querySelector('#view-query').textContent === '?lobby=Sandbox#list','previous URL lost');
    assert(document.querySelector('#site-scroll') === scroller && scroller.scrollTop === 42,'scroll container remounted');
  });

  await run("Back to a game restores that entry's leave destination", async () => {
    mount(<MemoryRouter initialEntries={["/play?lobby=Main#list"]}><SessionApp /></MemoryRouter>);
    await until(() => api, 'history return fixture');
    api.navigate('/game/one'); await until(() => api.inGame && api.hostedGameId, 'enter game');
    api.navigate('/other'); await until(() => !api.inGame, 'browse profile');
    api.navigate(-1); await until(() => api.inGame, 'back to game');
    api.navigate(1); await until(() => !api.inGame, 'forward to profile');
    api.navigate(-1); await until(() => api.inGame, 'back to game again');
    api.leaveGameSession(); await until(() => !api.inGame, 'leave game');
    assert(document.querySelector('#view-route').textContent === '/play', 'leave returned to profile instead of original page');
    assert(document.querySelector('#view-query').textContent === '?lobby=Main#list', 'original query/hash lost');
    assert(!document.querySelector('#session-value'), 'leave retained session');
  });

  await run("server leave while browsing closes the session without redirecting", async () => {
    mount(<MemoryRouter initialEntries={["/play"]}><SessionApp /></MemoryRouter>);
    await until(() => api, 'background leave fixture');
    api.navigate('/game/one'); await until(() => api.hostedGameId, 'session');
    api.navigate('/other'); await until(() => !api.inGame,'browse away');
    api.leaveGameSession(); await wait();
    assert(document.querySelector('#view-route').textContent === '/other','background leave redirected');
    assert(!document.querySelector('#session-value'),'background leave kept session');
  });

  await run("direct game links leave to Play, with no unrelated browser Back", async () => {
    mount(<MemoryRouter initialEntries={["/game/direct"]}><SessionApp /></MemoryRouter>);
    await until(() => api?.hostedGameId, 'direct session mount');
    api.leaveGameSession(); await wait();
    assert(document.querySelector('#view-route').textContent === '/play', 'direct fallback');
  });

  await run("retained-view dialogs portal into their owner and hide with it", async () => {
    mount(<BoundaryFixture />); await until(() => api && document.querySelector('#owned-dialog'), 'dialog mount');
    const owner = root.querySelector('div');
    assert(owner.contains(document.querySelector('#owned-dialog')), 'dialog escaped owner boundary');
    api.setActive(false); await wait();
    assert(document.querySelector('#owned-dialog').getClientRects().length === 0, 'hidden view dialog is visible');
    api.setActive(true); await wait();
    assert(document.querySelector('#owned-dialog').getClientRects().length > 0, 'dialog lost state on return');
  });

  await run("sheet ownership, content updates and navigation cancellation", async () => {
    mount(<Sheets />); await until(() => api, 'sheet driver');
    const first = api.reserveSheet(); first.show(() => <span id="old-sheet">old</span>); await wait();
    const second = api.reserveSheet(); second.show(() => <span id="current-sheet">current</span>); await wait();
    first.close(); await wait();
    assert(!!document.querySelector('#current-sheet'), 'stale owner closed newer sheet');
    second.update(() => <span id="current-sheet">updated props</span>); await wait();
    assert(document.querySelector('#current-sheet').textContent === 'updated props', 'sheet snapshot stayed stale');
    const pendingRequest = api.reserveSheet(); api.navigate('/other'); await wait();
    assert(!pendingRequest.show(() => <span>late</span>), 'navigation resurrected a pending sheet');
    await wait(350);
    assert(!document.documentElement.hasAttribute('data-sheet'), 'nav flag stuck');
  });

  await run("sheet updates preserve own UI state, but replacement owners reset it", async () => {
    mount(<Sheets />); await until(()=>api,'sheet state fixture');
    const first = api.reserveSheet(); first.show(()=> <StatefulSheetContent label="first" />); await wait();
    document.querySelector('#sheet-counter').click(); await wait();
    first.update(()=> <StatefulSheetContent label="updated" />); await wait();
    assert(document.querySelector('#sheet-counter').textContent === 'updated:1','owner update remounted content');
    const second = api.reserveSheet(); second.show(()=> <StatefulSheetContent label="second" />); await wait();
    assert(document.querySelector('#sheet-counter').textContent === 'second:0','replacement inherited previous owner state');
  });

  await run("drag follows directly, retains release offset, and reveals navbar before exit", async () => {
    mount(<Sheets />); await until(() => api, 'sheet driver');
    let renders = 0;
    const sheetRequest = api.reserveSheet(); sheetRequest.show(() => { renders++; return <div>drag fixture</div>; });
    await wait(350);
    const handle = document.querySelector('button[aria-label="Close sheet"]');
    const paper = document.querySelector('.MuiDrawer-paper');
    // Synthetic pointers cannot acquire native capture; stub capture only. All
    // React handlers, Paper motion, CSS and MUI exit lifecycle are real.
    handle.setPointerCapture = () => {};
    const pointer = (type, y) => handle.dispatchEvent(new PointerEvent(type, {bubbles:true, pointerId:1, isPrimary:true, button:0, clientY:y}));
    const before = renders;
    pointer('pointerdown', 100);
    for (let y = 101; y <= 155; y++) pointer('pointermove', y);
    // Browsers normalize zero to either "0" or "0px" in CSS serialization.
    await until(() => Number.parseFloat(paper.style.translate.split(' ')[1]) === 55, 'drag offset');
    assert(renders === before, 'pointer motion rerendered sheet content');
    const releaseOffset = paper.style.translate;
    pointer('pointerup', 155);
    assert(paper.style.translate === releaseOffset, 'release jumped upward');
    assert(!document.documentElement.hasAttribute('data-sheet'), 'navbar waits for exit');
    await wait(400);
    assert(!document.querySelector('.MuiDrawer-paper'), 'sheet did not dismiss');
  });

  await run("profile response cannot replace a newer sheet or reopen after navigation", async () => {
    pending.length = 0; mount(<Sheets profiles />); await until(() => api, 'profile driver');
    const first = api.openProfile('old-profile', {});
    await until(() => pending.length === 1, 'profile fetch');
    const replacement = api.reserveSheet(); replacement.show(() => <span id="replacement">role chooser</span>);
    pending[0].resolve(fakeProfile('old-profile')); await first; await wait();
    assert(!!document.querySelector('#replacement'), 'old profile stole sheet');
    api.closeProfile(); await wait();
    assert(!!document.querySelector('#replacement'), 'old profile close stole sheet');
    const next = api.openProfile('next-profile', {});
    await until(() => pending.length === 2, 'second profile fetch');
    api.navigate('/other'); await wait(); pending[1].resolve(fakeProfile('next-profile')); await next;
    assert(!document.documentElement.hasAttribute('data-sheet'), 'late profile opened after navigation');
  });

  await run("role-marking sheet uses current callbacks and never opens a nested hover card", async () => {
    predictions.length = 0; pending.length = 0; mount(<Predictions />);
    await until(() => api, 'prediction driver');
    root.querySelector('.role-marker').click();
    await until(() => pending.length === 1, 'prediction fetch');
    pending[0].resolve({roles:'[{"Villager:":1}]',gameType:'Mafia'});
    await until(() => document.querySelector('.MuiDrawer-paper [aria-label="Mark role as Villager"]'), 'prediction content');
    api.setPlayerId('second'); await wait(100);
    const icon = document.querySelector('.MuiDrawer-paper [aria-label="Mark role as Villager"] .role');
    icon.dispatchEvent(new MouseEvent('mouseover',{bubbles:true}));
    assert(!document.querySelector('.MuiPopover-paper'),'prediction hover opened a card');
    icon.click(); await wait();
    assert(predictions.length === 1 && predictions[0].id === 'second' && predictions[0].role === 'Villager:', 'selection used stale callback: '+JSON.stringify(predictions));
    assert(!document.documentElement.hasAttribute('data-sheet'),'selection failed to dismiss sheet');
  });

  await run("hidden game title does not override the active site page title", async () => {
    const previousTitle = document.title;
    try {
      mount(<PageTitleFixture />);
      await until(() => document.title === "Play Mafia Online Free — UltiMafia", "site title");
      api.setHosted(true);
      api.setPage({ inGame: true });
      await until(() => document.title === "🔪 0 - Day", "game title");
      api.setPage({ round: 1 });
      await until(() => document.title === "🔪 1 - Day", "active title update");

      api.setPage({ path: "/profile", inGame: false });
      await until(() => document.title === "Profile | UltiMafia", "profile title");
      api.setPage({ round: 2 });
      await wait();
      assert(document.title === "Profile | UltiMafia", "hidden game title overwrote profile title");

      api.setPage({ inGame: true });
      await until(() => document.title === "🔪 2 - Day", "returned game title");
      api.setPage({ inGame: false });
      await until(() => document.title === "Profile | UltiMafia", "retained profile title did not return");
      api.setPage({ round: 3 });
      await wait();
      assert(document.title === "Profile | UltiMafia", "hidden game title overwrote restored profile title");

      api.setPage({ path: "/play" });
      await until(() => document.title === "Play Mafia Online Free — UltiMafia", "new site page title");
    } finally {
      document.title = previousTitle;
    }
  });

  await run("a retained review game restores its title and leaves the site title alone while hidden", async () => {
    const previousTitle = document.title;
    reviewFixture = true;
    try {
      restoreGameHistory = { state: window.history.state, url: window.location.href };
      window.history.replaceState({ idx: 0, key: "review-title", usr: null }, "", "/game/fixture-game");
      FakeSocket.all = [];
      pending.length = 0;
      mount(<BrowserRouter><ReviewTitleFixture /></BrowserRouter>);
      await until(() => api && document.title === "Review Game fixture-game | UltiMafia", "review title");
      api.setActive(false);
      document.title = "Profile | UltiMafia";
      await wait(80);
      assert(document.title === "Profile | UltiMafia", "hidden review game overwrote the site title: " + document.title);
      api.setActive(true);
      await until(() => document.title === "Review Game fixture-game | UltiMafia", "returned review title");
    } finally {
      reviewFixture = false;
      document.title = previousTitle;
    }
  });

  await run("a page title set while the game covers it is restored and does not replace the game title", async () => {
    const previousTitle = document.title;
    try {
      mount(<PageTitleFixture />);
      await until(() => document.title === "Play Mafia Online Free — UltiMafia", "site title");
      api.setHosted(true);
      api.setPage({ path: "/profile", inGame: false, delay: 80 });
      api.setPage({ inGame: true });
      await until(() => document.title === "🔪 0 - Day", "game title");
      await wait(140);
      assert(document.title === "🔪 0 - Day", "hidden profile title replaced the active game title: " + document.title);
      api.setPage({ inGame: false });
      await until(() => document.title === "Profile | UltiMafia", "profile title did not restore");
    } finally {
      document.title = previousTitle;
    }
  });

  await run("actual user provider + socket membership lifecycle rejects late join results", async () => {
    pending.length = 0; mount(<MembershipFixture />);
    await until(() => api?.socket?.socket && pending.length === 1, 'membership fixture');
    const session = {id:'member',name:'Member',settings:{},perms:{},rank:0,csrf:'fixture'};
    pending[0].resolve(session); await until(() => api.member.loaded, 'bootstrap');
    api.socket.socket.message('loaded'); await until(() => pending.length === 2, 'join refresh');
    pending[1].reject(new Error("temporary lookup failure"));
    api.socket.socket.message('start'); await until(() => pending.length === 3, 'start refresh');
    pending[2].resolve({userId:'member', gameId:'one'});
    await until(() => api.member.inGame === 'one', 'start did not restore membership');
    api.socket.socket.message('loaded'); await until(() => pending.length === 4, 'reconnect refresh');
    api.socket.socket.message('winners'); await wait();
    assert(api.member.inGame === 'one', 'postgame cleared membership');
    api.socket.socket.message('finished'); await wait();
    assert(api.member.inGame === null, 'finished did not clear membership');
    pending[3].resolve({userId:'member', gameId:'one'}); await wait();
    assert(api.member.inGame === null,'late response resurrected warning');
    api.member.setInGame('other'); await wait(); api.socket.socket.message('left'); await wait();
    assert(api.member.inGame === 'other','old session cleared another game');
    api.member.refreshUser(); await until(() => pending.length === 5,'full refresh');
    pending[4].resolve(session); await until(() => api.member.inGame === null,'absent membership not cleared');
    api.member.setInGame('one'); await wait(); api.member.clear(); await wait();
    assert(api.member.inGame === null,'logout warning remains');
  });

  await run("phone review warning sits above the game tab bar", async () => {
    mount(<OverGameWarningFixture />);
    await until(() => root.querySelector('[role="alert"]'), "warning rendered");
    const warning = root.querySelector('[role="alert"]').getBoundingClientRect();
    const bar = root.querySelector('.MuiBottomNavigation-root').getBoundingClientRect();
    assert(warning.bottom <= bar.top, `warning overlaps the game tabs: ${warning.bottom} > ${bar.top}`);
    assert(warning.bottom > bar.top - 40, `warning is not near the tab bar: ${warning.bottom}`);
    const returnButton = root.querySelector('[role="alert"] a[href="/game/live-game"]');
    const leaveButton = [...root.querySelectorAll('[role="alert"] button')].find(button => button.textContent === "Leave");
    assert(
      getComputedStyle(returnButton).color === getComputedStyle(leaveButton).color,
      `Return link color ${getComputedStyle(returnButton).color} differs from Leave ${getComputedStyle(leaveButton).color}`
    );
  });

  await run("phone mobile nav publishes its measured height for floating windows", async () => {
    mount(<MobileNavHeightFixture />);
    await until(() => root.querySelector(".mobile-nav"), "mobile nav rendered");
    const nav = root.querySelector(".mobile-nav").getBoundingClientRect();
    const published = parseFloat(
      getComputedStyle(document.documentElement).getPropertyValue("--mobile-nav-height")
    );
    assert(Number.isFinite(published), "mobile nav height was not published");
    assert(Math.abs(published - nav.height) < 0.5, `published ${published} differs from ${nav.height}`);
  });

  await run("phone tutorial overlay clears the measured game tab bar", async () => {
    localStorage.removeItem("tutorialBoxPos");
    mount(<TutorialOverlayFixture />);
    await until(() => root.querySelector('[data-testid="tutorial-overlay"]'), "tutorial overlay rendered");
    const overlay = root.querySelector('[data-testid="tutorial-overlay"]').getBoundingClientRect();
    const game = root.querySelector(".game");
    const paper = root.querySelector(".MuiBottomNavigation-root").parentElement.getBoundingClientRect();
    const published = parseFloat(getComputedStyle(game).getPropertyValue("--game-tab-bar-height"));
    assert(Math.abs(published - paper.height) < 0.5, `published ${published} differs from ${paper.height}`);
    const expectedBottom = window.innerHeight - paper.height - 16;
    assert(
      Math.abs(overlay.bottom - expectedBottom) < 1,
      `tutorial overlay bottom ${overlay.bottom} is not ${expectedBottom} (above the tab bar)`
    );
  });

  await run("account membership reconciles another device's join, switch and finish", async () => {
    pending.length = 0;
    mount(<MembershipFixture forum />);
    await until(() => pending.length === 1, "account bootstrap");
    const forumPerms = {createThread:true, postReply:true, editPost:true};
    const session = {id:"member", name:"Member", settings:{}, perms:forumPerms, rank:0, csrf:"fixture"};
    pending[0].resolve(session);
    await until(() => api.member.loaded, "signed in");
    const create = () => root.querySelector('button.create-thread');
    await until(() => create() && !create().disabled, "posting is initially allowed");
    create().click();
    const submit = () => document.querySelector('[role="dialog"] button.post');
    await until(() => submit() && !submit().disabled, "create thread dialog opened");
    const title = document.querySelector('#create-thread-title-fixture');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(title, "Unsent draft");
    title.dispatchEvent(new Event("input", { bubbles:true }));
    const refreshOnFocus = async (index) => {
      window.dispatchEvent(new Event("focus"));
      await until(() => pending.length === index + 1, "focused membership refresh");
      assert(pending[index].url === "/api/game/membership", "membership refresh loaded the full account");
      return pending[index];
    };
    const join = await refreshOnFocus(1);
    join.resolve({userId:"member", gameId:"one", perms:{}});
    await until(() => root.querySelector('a[href="/game/one"]'), "Return points to the other device's game");
    await until(() => !canComposeForumReply({}, api.member), "forum composer locks after remote join");
    assert(!api.member.perms.createThread && !api.member.perms.editPost, "thread creation and editing lock too");
    assert(create().disabled && submit().disabled, "an already-open create dialog blocks submit too");
    api.member.set({...api.member.state, perms:forumPerms, settings:{fontSize:"system"}});
    await wait();
    assert(submit().disabled && !canComposeForumReply({}, api.member), "a settings update restored stale forum permissions");

    await until(() => pending.length === 3, "periodic membership refresh", 12000);
    pending[2].resolve({userId:"member", gameId:"different-game", perms:{}});
    await until(() => root.querySelector('a[href="/game/different-game"]'), "Return retargets after another device switches games");

    const finish = await refreshOnFocus(3);
    finish.resolve({userId:"member", gameId:null, perms:forumPerms});
    await until(() => !root.querySelector('a[href^="/game/"]'), "warning clears after the other device leaves its game");
    await until(() => canComposeForumReply({}, api.member), "forum composer unlocks after the game restriction ends");
    assert(api.member.perms.createThread && api.member.perms.editPost, "creation and editing unlock too");
    assert(!submit().disabled && title.value === "Unsent draft", "unlock restores submit and preserves the draft");
    const late = await refreshOnFocus(4);
    api.member.clear();
    late.resolve({userId:"member", gameId:"one"});
    await wait();
    assert(api.member.inGame === null, "logged-out membership was restored");
  });

  await run("DM access follows the server in place and ignores superseded lock snapshots", async () => {
    pending.length = 0;
    mount(<UserContext.Provider value={{...user, id:"member", loggedIn:true, inGame:"one"}}>
      <MemoryRouter><DmWindowProvider><DmButton /></DmWindowProvider></MemoryRouter>
    </UserContext.Provider>);
    const button = () => root.querySelector('[data-testid="dm-button"]');
    await until(() => pending.length === 1, "initial DM access");
    pending[0].resolve({locked:false});
    const refreshOnFocus = async (count) => {
      window.dispatchEvent(new Event("focus"));
      await until(() => pending.length === count, "DM access on focus");
    };
    await refreshOnFocus(2);
    await refreshOnFocus(3);
    pending[2].resolve({locked:true, gameId:"one", message:"Game in progress"});
    await until(() => button()?.disabled, "button locks when play starts with the same game ID");
    pending[1].resolve({locked:false});
    await wait();
    assert(button().disabled, "an older response unlocked DMs");
    await until(() => pending.length === 4, "periodic DM access without navigation or focus", 17000);
    pending[3].resolve({locked:false});
    await until(() => !button()?.disabled, "DM button unlocks without a route or game ID change");
  });

  await run("front-page chat keeps the transcript and draft when sending is restricted", async () => {
    pending.length = 0;
    FakeSocket.all = [];
    deferChatConnect = true;
    mount(<MembershipFixture chat />);
    await until(() => pending.length === 1, "account bootstrap for public chat");
    const perms = {publicChat:true};
    pending[0].resolve({id:"member", name:"Member", settings:{}, perms, rank:0, csrf:"fixture"});
    await until(() => pending[1]?.url === "/api/chat/connect", "public chat token");
    pending[1].resolve("chat-token");
    await until(() => FakeSocket.all.length === 2, "public chat socket");
    const native = FakeSocket.all[1];
    native.open();
    native.message("connected");
    await until(() => native.sent.includes("auth:string:chat-token"), "public chat socket authenticated");
    const room = {id:"lobby", name:"Lobby", public:true};
    native.message(stringifyMessage("chatInfo", {rooms:[room], directs:[], users:[], notifs:[]}));
    await until(() => native.sent.includes("getChannel:string:lobby"), "public room selected");
    native.message(stringifyMessage("channel", {...room, messages:[{
      id:"existing", content:"An existing public message", date:Date.now(),
      sender:{id:"member", name:"Member"},
    }]}));
    const send = () => root.querySelector('[data-testid="dm-send"]');
    await until(() => root.textContent.includes("An existing public message"), "public transcript loaded");
    const draft = root.querySelector('[data-testid="dm-input"]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(draft, "Draft for the lobby");
    draft.dispatchEvent(new Event("input", { bubbles:true }));
    await until(() => !send()?.disabled, "composer can send before restriction");
    window.dispatchEvent(new Event("focus"));
    await until(() => pending.length === 3, "account status after remote join");
    pending[2].resolve({userId:"member", gameId:"one", perms:{}});
    await until(() => send()?.disabled, "public chat send disabled after remote join");
    draft.dispatchEvent(new KeyboardEvent("keydown", {key:"Enter", bubbles:true}));
    assert(!native.sent.some(packet => packet.startsWith("sendMessage:")), "Enter sent despite public chat restriction");
    assert(root.textContent.includes("An existing public message") && draft.value === "Draft for the lobby",
      "restriction discarded chat or the draft");
    window.dispatchEvent(new Event("focus"));
    await until(() => pending.length === 4, "account status after remote leave");
    pending[3].resolve({userId:"member", gameId:null, perms});
    await until(() => !send()?.disabled, "public chat send re-enabled after remote leave");
    send().click();
    assert(native.sent.includes("sendMessage:string:Draft for the lobby"), "retained draft could not be sent after unlock");
  });

  await run("retained game identity survives refresh but not an account switch", async () => {
    identityChanges=0; mount(<IdentityFixture />); await until(()=>api,'identity fixture');
    api.setRevision(1); await wait();
    assert(document.querySelector('#identity-content').textContent==='original session' && identityChanges===0,'same account refresh discarded game');
    api.setId('another-account'); await wait();
    assert(document.querySelector('#identity-content').textContent==='hidden' && identityChanges===1,'account switch retained old private session');
  });

  await run("real chat cancels logout races and cleans replaced subscriptions", async () => {
    pending.length=0; FakeSocket.all=[]; deferChatConnect=true;
    mount(<MemoryRouter><ChatFixture /></MemoryRouter>); await until(()=>api,'chat fixture');
    api.setLoggedIn(true); await until(()=>pending.length===1,'login token');
    api.setLoggedIn(false); await wait(); pending[0].resolve('stale-token'); await wait();
    assert(FakeSocket.all.length===0,'late token opened a socket after logout');
    api.setLoggedIn(true); await until(()=>pending.length===2,'second login token');
    pending[1].resolve('current-token'); await until(()=>FakeSocket.all.length===1,'chat socket');
    const native=FakeSocket.all[0]; native.open(); native.message('connected'); await wait();
    native.message('connected'); await wait();
    native.message('openDM:string:dm'); await wait();
    assert(native.sent.filter(s=>s==='getChannel:string:dm').length===1,'repeated registration retained old handlers');
    api.setLoggedIn(false); await until(()=>native.readyState===3,'logout did not dispose socket');
    const sent=native.sent.length; native.message('openDM:string:late'); await wait();
    assert(native.sent.length===sent,'disposed chat still handled events');
  });

  await run("real lobby rejects reversed responses and invalidates requests while inactive", async () => {
    window.gtag = () => {}; pending.length = 0; mount(<LobbyFixture />);
    await until(() => pending.some(p=>p.url.includes('lobby=Main')), 'initial lobby request');
    const main = pending.find(p=>p.url.includes('lobby=Main'));
    const sandbox = [...document.querySelectorAll('[role=tab]')].find(el => el.textContent.includes('Sandbox'));
    sandbox.click();
    await until(() => pending.some(p=>p.url.includes('lobby=Sandbox')), 'new lobby request');
    const next = pending.find(p=>p.url.includes('lobby=Sandbox'));
    const game = (id, lobby) => ({id,status:'Finished',lobby,lobbyName:id,endTime:Date.now(),type:'Mafia',broken:true,setup:{id:'fixture',name:id,gameType:'Mafia',roles:'[{}]',total:1,closed:false}});
    next.resolve([game('accepted-new-lobby','Sandbox')]);
    await until(() => root.textContent.includes('accepted-new-lobby'), 'new lobby missing');
    main.resolve([game('obsolete-old-lobby','Main')]); await wait(100);
    assert(!root.textContent.includes('obsolete-old-lobby'),'old lobby overwrote new');
    const button = root.querySelector('.fa-sync-alt'); button.parentElement.click();
    await until(() => pending.length === 3,'manual refresh');
    assert(pending[2].url.includes('last=Infinity&page=1'),'reload lost accepted cursor');
    api.setActive(false); await wait(); pending[2].resolve([game('late-inactive','Sandbox')]); await wait(100);
    assert(!root.textContent.includes('late-inactive'),'inactive response accepted');
    api.setActive(true); await until(() => pending.length === 4,'return failed to refresh');
    pending[3].resolve([game('returned-current','Sandbox')]); await wait(100);
    assert(root.textContent.includes('returned-current'),'return stuck loading');
  });

  await run("only accepted page/lobby cursors are used by refresh", async () => {
    window.gtag = () => {}; pending.length = 0; mount(<LobbyFixture />);
    const game = (id,endTime) => ({id,status:'Finished',lobby:'Main',lobbyName:id,endTime,type:'Mafia',broken:true,setup:{id:'fixture',name:id,gameType:'Mafia',roles:'[{}]',total:1,closed:false}});
    await until(() => pending.length === 1,'initial page');
    pending[0].resolve([game('page-one',102)]); await wait(80);
    root.querySelector('.page-nav .fa-angle-right').parentElement.click();
    await until(() => pending.length === 2,'page two');
    assert(pending[1].url.includes('last=102&page=2'),'page two cursor');
    pending[1].resolve([game('page-two',51)]); await wait(80);
    root.querySelector('.page-nav .fa-angle-right').parentElement.click();
    await until(() => pending.length === 3,'page three');
    pending[2].resolve([]); await wait(80);
    root.querySelector('.fa-sync-alt').parentElement.click();
    await until(() => pending.length === 4,'refresh accepted page');
    assert(pending[3].url === pending[1].url,'empty page advanced the reload cursor');
    pending[3].resolve([game('page-two',51)]); await wait(80);
    [...root.querySelectorAll('[role=tab]')].find(el=>el.textContent.includes('Sandbox')).click();
    await until(() => pending.length === 5,'lobby switch');
    assert(pending[4].url.includes('lobby=Sandbox&last=Infinity&page=1'),'switch inherited old cursor');
    pending[4].reject(new Error('simulated failed lobby fetch'));
    const selected = () => root.querySelector('[role=tab][aria-selected=true]')?.textContent;
    await until(() => selected()?.includes('Main'), 'failure did not restore the displayed lobby');
    root.querySelector('.fa-sync-alt').parentElement.click();
    await until(() => pending.length === 6,'refresh after failed switch');
    assert(pending[5].url === pending[1].url,'failure replaced the accepted page cursor');
    pending[5].resolve([game('page-two',51)]); await wait(80);
    [...root.querySelectorAll('[role=tab]')].find(el=>el.textContent.includes('Sandbox')).click();
    await until(() => pending.length === 7,'retry new lobby');
    assert(pending[6].url.includes('lobby=Sandbox&last=Infinity&page=1'),'new lobby inherited old cursor after failure');
    pending[6].resolve([]); await until(() => !root.textContent.includes('page-two'), 'failed to switch on retry');
  });

  await run("Back markers preserve router state and dismiss only the top overlay", async () => {
    const original = {state:window.history.state, url:window.location.href};
    window.history.replaceState({idx:0,key:'before',usr:{value:7}}, '', '/test-before');
    window.history.pushState({idx:1,key:'route',usr:{value:9}}, '', '/test-page');
    mount(<BrowserRouter><BackFixture /></BrowserRouter>); await until(() => api, 'Back fixture');
    api.setFirst(true); await wait();
    assert(window.history.state.key === 'route' && window.history.state.usr.value === 9, 'router state destroyed');
    api.setSecond(true); await wait(); window.history.back();
    await until(() => !api.second, 'top overlay Back');
    assert(api.first, 'Back closed both overlays');
    api.setFirst(false); await wait(120); window.history.back();
    await until(() => window.location.pathname === '/test-before', 'dead marker requires extra Back');
    window.history.replaceState(original.state, '', original.url);
  });

  await run("keyboard flag recovers without blur in both resize modes", async () => {
    function ViewportFixture() { useAppViewport(); return <input id="focused-field" />; }
    const descriptors = {};
    const replace = (object, key, value) => {
      descriptors[key] = {object, descriptor:Object.getOwnPropertyDescriptor(object,key)};
      Object.defineProperty(object,key,{configurable:true,value,writable:true});
    };
    const viewport = new EventTarget(); viewport.height = 600; viewport.offsetTop = 0;
    replace(window,'innerHeight',600); replace(window,'visualViewport',viewport);
    replace(document.documentElement,'clientHeight',600);
    try {
      mount(<ViewportFixture />); await wait(); document.querySelector('#focused-field').focus();
      viewport.height = 300; viewport.dispatchEvent(new Event('resize'));
      assert(document.documentElement.dataset.keyboard === 'open','visual-only keyboard');
      viewport.height = 600; viewport.dispatchEvent(new Event('resize'));
      assert(!document.documentElement.dataset.keyboard,'keyboard closed but focus retained');
      window.innerHeight = 300; document.documentElement.clientHeight = 300; viewport.height = 300;
      window.dispatchEvent(new Event('resize'));
      assert(document.documentElement.dataset.keyboard === 'open','layout-resizing keyboard');
      assert(document.documentElement.style.getPropertyValue('--app-bottom') === '0px','double keyboard inset');
      window.innerHeight = 600; document.documentElement.clientHeight = 600; viewport.height = 600;
      window.dispatchEvent(new Event('resize'));
      assert(!document.documentElement.dataset.keyboard,'layout keyboard recovery');
      await cleanup();
    } finally {
      for (const [key,{object,descriptor}] of Object.entries(descriptors)) {
        if (descriptor) Object.defineProperty(object,key,descriptor); else delete object[key];
      }
    }
  });
}

async function guestEntryTests() {
  const click = (selector, text) => {
    const element = [...document.querySelectorAll(selector)].find(el => el.textContent.trim() === text);
    assert(element, `missing action: ${text}`);
    element.click();
  };
  async function pendingRequest(url) {
    await until(() => pending.some(p => p.url === url && !p.handled && !p.config.signal?.aborted), url);
    const request = pending.find(p => p.url === url && !p.handled && !p.config.signal?.aborted);
    request.handled = true;
    return request;
  }
  const infoUrl = "/api/game/fixture-game/info";
  const connectUrl = "/api/game/fixture-game/connect";
  for (const skipAlreadyStored of [false, true]) {
    await run(`first ranked guest entry ${skipAlreadyStored ? "honors stored Skip" : "offers the tutorial after choosing a name"}`, async () => {
      if (skipAlreadyStored) sessionStorage.setItem("tutorialRankedSkipped", "1");
      else sessionStorage.removeItem("tutorialRankedSkipped");
      mountGameSession("/play", { loggedIn: false, ranked: true });
      click("a", "Join");
      const info = { status: "Open", settings: { ranked: true } };
      (await pendingRequest(infoUrl)).resolve(info);
      await until(() => root.textContent.includes("Choose your username"), "choose guest name");
      const input = root.querySelector('input:not([type="file"])');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, "FreshGuest");
      input.dispatchEvent(new Event("input", { bubbles: true }));
      click("button", "Join the game");
      const guestRequest = await pendingRequest("/api/auth/guest");
      assert(JSON.parse(guestRequest.config.data).name === "FreshGuest", "picked guest name was lost");
      guestRequest.resolve({ id: "fixture-member" });
      (await pendingRequest("/api/user/info")).resolve({ id: "fixture-member", guest: true, tutorialPrompt: true });
      (await pendingRequest(infoUrl)).resolve(info);
      if (!skipAlreadyStored) {
        await until(() => document.querySelector('[data-testid="tutorial-ranked-dialog"]'), "show tutorial after guest creation");
        assert(!pending.some(p => p.url === connectUrl), "connected before user skipped tutorial");
        click("button", "Skip, join ranked");
      }
      const request = await pendingRequest(connectUrl);
      assert(!JSON.parse(request.config.data).spectate, "ranked Skip must return to the player path");
      await until(() => !document.querySelector('[data-testid="tutorial-ranked-dialog"]'), "tutorial dialog closed");
      assert(window.location.pathname === "/game/fixture-game", "ranked Skip changed the clicked game");
      assert(sessionStorage.getItem("tutorialRankedSkipped") === "1", "Skip marker missing");
    });
  }

  async function loadGuestSpectator(request, competitive) {
    const { native } = await authenticateGame(request, "fixture-token", ignore, "Bounce");
    native.message('options:object:' + JSON.stringify({ spectating: true, competitive, gameTypeOptions: {} }));
    native.message("setup:object:" + JSON.stringify({ ...publicGame.setup, gameType: "Bounce", roles: [{}] }));
    native.message("isSpectator:boolean:true");
    native.message('players:object:{}');
    native.message('spectators:object:{}');
    native.message('history:object:' + JSON.stringify({ '-1': { name: 'Pregame', meetings: {}, alerts: [], roles: {}, dead: {}, exorcised: {} } }));
    native.message('loaded');
    await until(() => root.textContent.includes("Join open seat"), "render actual game seat button");
    return native;
  }

  for (const [competitive, count, refusal, action] of [
    [true, 0, "Competitive games require an account. Sign in to play.", "Sign in"],
    [false, 20, "You have played 20 games as a guest. Create an account to keep playing.", "Create account"],
  ]) {
    await run(`guest spectator can dismiss or act on ${action} without losing the clicked lobby`, async () => {
      mountGameSession("/play", { guest: true, competitive, guestGamesPlayed: count });
      const lobbyAction = [...root.querySelectorAll("a")].find(el => el.textContent.trim() === (competitive ? "Sign in" : "Join"));
      const lobbyTarget = new URL(lobbyAction.href);
      const tab = competitive ? "login" : "signup";
      assert(lobbyTarget.pathname === "/welcome" && lobbyTarget.searchParams.get("redirect") === "/game/fixture-game" && lobbyTarget.searchParams.has(tab), "lobby conversion lost the player destination or auth action");
      click("a", "Spectate");
      const request = await pendingRequest(connectUrl);
      assert(JSON.parse(request.config.data).spectate === true, "did not connect as spectator");
      const native = await loadGuestSpectator(request, competitive);
      for (let attempt = 1; attempt <= 2; attempt++) {
        click("button", "Join open seat");
        assert(native.sent.map(parseMessage).filter(([event]) => event === "takeSeat").length === attempt, "seat button did not request a takeover");
        native.message("takeSeatFailed:string:" + refusal);
        await until(() => document.querySelector('[role="dialog"]'), "show in-game conversion action");
        if (attempt === 1) {
          click('[role="dialog"] button', "Not now");
          await until(() => !document.querySelector('[role="dialog"]'), "dismiss conversion");
          assert(native.readyState === 1 && FakeSocket.all.length === 1 && leavePackets(native) === 0, "dismissing conversion disconnected spectator");
          assert(window.location.search === "?spectate=true", "dismissing conversion changed spectator intent");
        } else {
          click('[role="dialog"] a', action);
          const target = new URL(window.location.href);
          assert(target.pathname === "/welcome" && target.searchParams.get("redirect") === "/game/fixture-game" && target.searchParams.has(tab), "in-game conversion did not request a player seat on return");
          await until(() => !api.hostedGameId, "retire the pre-auth spectator session");
          assert(leavePackets(native) === 1, "conversion did not clear the server's spectator intent");
          const refreshing = api.refreshUser();
          (await pendingRequest("/api/user/info")).resolve({ id: "fixture-member", guest: false });
          await refreshing;
          api.navigate(target.searchParams.get("redirect"));
          (await pendingRequest(infoUrl)).resolve({ status: "Open", settings: {} });
          const { join } = await authenticateGame(await pendingRequest(connectUrl));
          assert(join.spectate === false, "authenticated return did not join as a player");
        }
      }
    });
  }

  await run("lobby conversion clears the old retained spectator session before an in-place upgrade", async () => {
    mountGameSession("/play", { guest: true, guestGamesPlayed: 20 });
    click("a", "Spectate");
    const native = await loadGuestSpectator(await pendingRequest(connectUrl), false);
    api.navigate("/play");
    await until(() => !api.inGame && api.hostedGameId, "browse while spectating");
    click("a", "Join");
    await until(() => !api.hostedGameId, "lobby conversion released retained watcher");
    assert(window.location.pathname === "/welcome", "lobby conversion did not open auth");
    assert(leavePackets(native) === 1, "lobby conversion left the old watcher in the worker");
    assert(new URLSearchParams(window.location.search).get("redirect") === "/game/fixture-game", "lobby conversion did not preserve player path");
  });
}

// Manual visual check of the same real chat/settings fixture used above.
if (new URLSearchParams(window.location.search).has("obituaries")) {
  mount(<MemoryRouter><ObituaryFixture /></MemoryRouter>);
} else if (new URLSearchParams(window.location.search).has("nativeEscape")) {
  // Browser input is driven by run-browser.cjs; HTTP, sockets, membership
  // and profile/Return links remain controlled fixtures, not a full app.
  joinedEscapeGame().then(native => {
    window.__escapeFixture = {
      snapshot: () => ({ leavePackets: leavePackets(native), socketState: native.readyState,
        hostedGameId: api.hostedGameId, inGame: api.inGame, socketCount: FakeSocket.all.length,
        membership: document.querySelector('#fixture-membership').textContent }),
      start: () => native.message('state:object:' + JSON.stringify({ id: 0, name: 'Day 1' })),
    };
  }).catch(error => { window.__escapeFixtureError = error.message; });
} else (new URLSearchParams(window.location.search).has("guestEntry") ? guestEntryTests() : new URLSearchParams(window.location.search).has("escapeLeave") ? escapeLeaveTests() : tests()).catch(error => { failures.push({name:'runner',message:error.message}); }).finally(() => {
  window.WebSocket = originalWebSocket;
  axios.defaults.adapter = originalAdapter;
  window.__lifecycleResults = { failures, passed: results.textContent.split('\n').filter(s => s.startsWith('PASS')).length };
  results.textContent += failures.length ? '\nFAILED\n' : '\nALL PASS\n';
});
