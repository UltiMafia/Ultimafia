import React, {
  useState,
  useEffect,
  useLayoutEffect,
  useReducer,
  useContext,
  useRef,
  useMemo,
  useCallback,
  createContext,
} from "react";
import { useParams, Navigate, Link, useLocation, useNavigate } from "react-router-dom";
import update from "immutability-helper";
import { unstable_batchedUpdates } from "react-dom";
import axios from "axios";
import { RosterRow, RosterTypingProvider } from "./RosterTyping";

import { UserText } from "../../components/Basic";
import {
  TextEffect,
  isPerLetterEffect,
  useTextEffect,
} from "../../components/TextEffects";
import { parseTextEffect } from "shared/textEffects";
import {
  isSpectatorChatMeeting,
  findSpectatorChatMeeting,
  mergeSpectatorChat,
  pickSpeechTarget,
  visibleSpectatorList,
} from "shared/spectatorChat";
import { cyclePlayerName, tabCompleteNames } from "shared/tabComplete";
import { isSpectatorPing } from "shared/spectatorPing";
import Newspaper, {
  ObituariesMessage,
} from "../../components/gameComponents/Newspaper";
import { newspaperPlayer } from "../../utils/newspaperPlayers";
import { legacyObituaryMessages } from "../../utils/legacyObituaries";
import { gameUrlTarget } from "../../utils/gameUrlSync";
import { pathSocketProtocol } from "../../utils/socketProtocol";
import { classifyGameConnectError, isCompetitiveAccountRequired } from "../../utils/gameConnectError";
import { gameIdAt } from "../../hooks/useHostedGameSession";
import { pingSenderName } from "../../utils/pingSender";
import MafiaGame from "./MafiaGame";
import JottoGame from "./JottoGame";
import AcrotopiaGame from "./AcrotopiaGame";
import SecretDictatorGame from "./SecretDictatorGame";
import WackyWordsGame from "./WackyWordsGame";
import DrawItGame from "./DrawItGame";
import LiarsDiceGame from "./LiarsDiceGame";
import TexasHoldEmGame from "./TexasHoldEmGame";
import CheatGame from "./CheatGame";
import RatscrewGame from "./RatscrewGame";
import BattlesnakesGame from "./BattlesnakesGame";
import DiceWarsGame from "./DiceWarsGame";
import ConnectFourGame from "./ConnectFourGame";
import BattleshipGame from "./BattleshipGame";
import SpotItGame from "./SpotItGame";
import ChessGame from "./ChessGame";
import BounceGame from "./BounceGame";
import { GameContext, SiteInfoContext, UserContext } from "Contexts";
import { mobileInfoTabSx } from "./mobileInfoTab";
import Dropdown from "../../components/Dropdown";
import Setup from "../../components/Setup";
import { NameWithAvatar } from "../User/UserWidgets";
import { ClientSocket as Socket, subscribeSocketListeners } from "../../Socket";
import { LatestRequest } from "../../lib/latestRequest.js";
import { useViewActive, ViewNavigate } from "../../hooks/useViewActivity";
import { useRegisterGameTitle } from "../../hooks/useGameTitle";
import { gameConnect, guestAtLimit, isGuestLimitError, isGuestLimitMessage } from "../../utils/guest";
import { welcomeRedirectTarget, welcomeUrlFor } from "../../utils/authReturn";
import { useSpeechFilterShortcut } from "../../hooks/useSpeechFilterShortcut";
import { useGameMembership } from "../../hooks/useGameMembership";
import { useGameSessionIdentity } from "../../hooks/useGameSessionIdentity";
import { useNewMessageCount } from "../../hooks/useNewMessageCount";
import { RoleCount } from "../../components/Roles";
import Form, { useForm } from "../../components/Form";
import { Modal } from "../../components/Modal";
import SiteLogo from "../../components/SiteLogo";
import LeaveGameDialog from "../../components/LeaveGameDialog";
import ReportDialog from "../../components/ReportDialog";
import { SportsmanshipJoinModal } from "../../components/SportsmanshipJoinModal";
import GuestNamePicker from "../../components/GuestNamePicker";
import GuestLimitDialog from "../../components/GuestLimitDialog";
import { useRankedTutorialGate } from "../../components/TutorialPrompt";
import { useErrorAlert } from "../../components/Alerts";
import {
  MaxGameMessageLength,
  MaxTextInputLength,
  MaxWillLength,
} from "../../Constants";
import { textIncludesSlurs } from "../../lib/profanity";
import { useAudio } from "../../hooks/useAudio";
import { coreAudioConfig } from "../../audio/audioConfigs";

import "css/game.css";
import EmotePicker from "../../components/EmotePicker";
import "./Game.css";
import { Loading } from "../../components/Loading";
import StatusPage from "../../components/StatusPage";
import StateSwitcher from "../../components/gameComponents/StateSwitcher";

import { randomizeMeetingTargetsWithSeed } from "../../utilsFolder";
import { hyphenDelimit } from "../../utils";
import { useIsPhoneDevice } from "../../hooks/useIsPhoneDevice";
import { usePublishedHeight } from "../../hooks/usePublishedHeight";
import { pregameSeatAction } from "shared/pregameSeatAction";
import { useLongPress } from "../../hooks/useLongPress.jsx";
import { WindowedTranscript } from "./components/WindowedTranscript";
import { bindMessageTouch } from "../../utils/messageTouch";
import { mergeDepartedPregamePlayers } from "../../utils/pregameRoster";
import {
  Accordion,
  AccordionSummary,
  AccordionDetails,
  Autocomplete,
  Badge,
  Box,
  Button,
  ButtonGroup,
  Chip,
  Divider,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  Menu,
  MenuItem,
  Select,
  Stack,
  Tab,
  Tabs,
  Tooltip,
  TextField,
  Typography,
  useTheme,
  BottomNavigation,
  BottomNavigationAction,
  Paper,
  Popover,
  useMediaQuery,
  Alert,
} from "@mui/material";
import { PlayerCount } from "../Play/LobbyBrowser/PlayerCount";
import { getSetupBackgroundColor } from "../Play/LobbyBrowser/gameRowColors.js";
import {
  resolveDisplayNameColor,
  resolveDisplayTextColor,
} from "../../utils/accessibleNameColors";

import UiIcon from "components/ui/UiIcon";
import { usePopover, InfoPopover, SetupInfo } from "components/Popover";

import dice1 from "images/emotes/dice1.webp";
import dice2 from "images/emotes/dice2.webp";
import dice3 from "images/emotes/dice3.webp";
import dice4 from "images/emotes/dice4.webp";
import dice5 from "images/emotes/dice5.webp";
import dice6 from "images/emotes/dice6.webp";
import { Timer } from "components/gameComponents/Timer";
import { ChangeHeadPing } from "components/gameComponents/ChangeHeadPing";
import RoleRevealModal from "components/gameComponents/RoleRevealModal";
import PregameSetupActions, {
  SetupSuggestionAction,
  canUsePregameSetupActions,
} from "components/gameComponents/PregameSetupActions";
import UrgencyOverlay from "./components/UrgencyOverlay";
import ReadyCheckDialog from "./components/ReadyCheck";
import PushNotificationPrompt from "./components/PushNotificationPrompt";
import { pushDeepLinkPanel, pushDeepLinkPanelFromMessage } from "./pushDeepLink";
import { releaseSubscription } from "utils/pushNotifications";
import {
  buildReplyPayload,
  canReplyTo,
  describeQuotedMessage,
  isReplyClick,
  isMessageMenuTarget,
  redirectTypingToChat,
  hasSelectionIn,
  REPLY_CLICK_DELAY_MS,
  REPLY_CLICK_MOVE_PX,
  findMessageRow,
  handleGameEscape,
  makeReplyTarget,
  pairReplies,
  showPinButton,
} from "utils/messageReply";
import { buildQuotePayload, findMessageState } from "utils/messageQuote";
import {
  findMessageById,
  formatChatTimestamp,
  formatMessageReportDescription,
  linkedMessageId,
  messageReportContext,
} from "utils/messageReport";
import {
  filterTranscriptMessages,
  hasSpeechFilter,
} from "utils/speechFilters";
import RoleMarkerToggle from "./components/RoleMarkerToggle";
import { playerNameWithAvatarProps } from "./playerDisplay";
import {
  KudosDock,
  KudosPanel,
  KudosIcon,
  kudosAwardedIds,
} from "./components/Kudos";

const emoteMap = {
  dice1: dice1,
  dice2: dice2,
  dice3: dice3,
  dice4: dice4,
  dice5: dice5,
  dice6: dice6,
};

const NO_ONE_NAME = "no one";
const MAGUS_NAME = "Declare Magus Game";
const UNKNOWN_NAME = "???";
const EVERYONE_PING = "@every";

function getOrderedPlayers(players) {
  return Object.values(players)
    .map((player, index) => ({ player, index }))
    .sort((a, b) => {
      const aPosition = a.player.playerListPosition;
      const bPosition = b.player.playerListPosition;
      const aHasPosition = Number.isFinite(aPosition);
      const bHasPosition = Number.isFinite(bPosition);

      if (aHasPosition && bHasPosition && aPosition !== bPosition) {
        return aPosition - bPosition;
      }

      if (aHasPosition !== bHasPosition) {
        return aHasPosition ? -1 : 1;
      }

      return a.index - b.index;
    })
    .map(({ player }) => player);
}

function parsePings(content) {
  return content.match(/@[\w-]*/gm) || [];
}

export const GameTypeContext = createContext({
  singleState: false,
});

// urgent.mp3 does not loop (~15s). Repeat it until the failed player leaves,
// takes a seat, refreshes, or a new ready check starts.
const READY_CHECK_BELL_REPEAT_MS = 15000;
const PENDING_SPEECH_RESEND_MS = 5000;

// Socket replay groups events by type; a buffered init can predate an accepted spectator change.
function readyCheckInitSupersededBySpectator(socket, data) {
  const received = socket && socket.received;
  if (!received) return false;

  let index = -1;
  for (let i = received.length - 1; i >= 0; i--) {
    if (received[i].eventName === "readyCheck init" && received[i].data === data) {
      index = i;
      break;
    }
  }
  // Live delivery runs before Socket buffers the message.
  if (index === -1) return false;

  for (let i = index + 1; i < received.length; i++) {
    if (received[i].eventName === "isSpectator" && received[i].data !== false) {
      return true;
    }
  }
  return false;
}

const GameSignIn = React.lazy(() =>
  import("../../components/Auth").then(({ Auth }) => ({ default: Auth }))
);

const reviewProblemContent = {
  "sign-in": {
    kind: "sign-in",
    icon: "lock",
    title: "Log in to view this review",
    message: "This game review is only available to signed-in players.",
  },
  unavailable: {
    kind: "unavailable",
    icon: "gamepad",
    title: "Game review unavailable",
    message:
      "We couldn't find this game, or its review is private. Public finished games can be reviewed by anyone.",
  },
  retry: {
    kind: "retry",
    icon: "exclamation-triangle",
    title: "Couldn't load this review",
    message:
      "Something went wrong while loading the game review. Check your connection and try again.",
  },
};

const gameProblemContent = {
  "sign-in": {
    kind: "sign-in",
    icon: "lock",
    title: "Log in to continue",
    message: "You must be logged in to join or spectate games.",
  },
  forbidden: {
    kind: "forbidden",
    icon: "eye-cross",
    title: "Unable to open this game",
    message: "You don't have access to this game.",
  },
  retry: {
    kind: "retry",
    icon: "exclamation-triangle",
    title: "Couldn't load this game",
    message:
      "Something went wrong while connecting to this game. Check your connection and try again.",
  },
};

function GameStatusScreen({
  problem,
  onSignIn,
  onRetry,
  onBrowse,
  children,
}) {
  const needsSignIn = problem.kind === "sign-in";
  const needsRetry = problem.kind === "retry";

  return (
    <>
      <div className="game">
        <StatusPage
          fullHeight
          icon={problem.icon}
          title={problem.title}
          message={problem.message}
          actions={
            <>
              {needsSignIn && <Button onClick={onSignIn}>Log in</Button>}
              {needsRetry && <Button onClick={onRetry}>Retry</Button>}
              <Button
                variant={needsSignIn || needsRetry ? "outlined" : "contained"}
                onClick={onBrowse}
              >
                Browse lobbies
              </Button>
            </>
          }
        />
      </div>
      {children}
    </>
  );
}

export default function Game(props) {
  const user = useContext(UserContext);
  // HTTP connect, socket join and reconnect all belong to the same entry URL,
  // even while this session is retained behind an unrelated site page. Only a
  // server-confirmed membership change may replace the spectator join mode
  // within a hosted session; a new lobby entry mounts a new session.
  const joinOptionsRef = useRef(null);
  if (!joinOptionsRef.current) {
    const search = props.joinSearch ?? window.location.search;
    const params = new URLSearchParams(search);
    joinOptionsRef.current = {
      spectate: params.get("spectate") === "true",
      isBot: search === "?bot",
    };
  }
  const [loaded, setLoaded] = useState(false);
  const [review, setReview] = useState(() => Boolean(props.initialReview));
  const reviewRef = useRef(review);
  reviewRef.current = review;
  const [reviewProblem, setReviewProblem] = useState(null);
  const [reviewAttempt, setReviewAttempt] = useState(0);
  const [gameProblem, setGameProblem] = useState(null);
  const [signInOpen, setSignInOpen] = useState(false);
  const signInFromGameRef = useRef(false);
  const initialIdentity = useRef(user.id || null);
  const [leave, setLeave] = useState(false);
  const leaveCauseRef = useRef(null);
  const [finished, setFinished] = useState(false);
  const [signupRedirect, setSignupRedirect] = useState(null);
  const [guestLimitPromptOpen, setGuestLimitPromptOpen] = useState(false);
  const [seatConversion, setSeatConversion] = useState(null);
  const continueRankedJoin = useRef(null);
  const tutorialGate = useRankedTutorialGate(
    () => continueRankedJoin.current?.(),
    () => setLeave(true)
  );
  const acceptingGuestRef = useRef(false);
  const guestPostgameRef = useRef({ started: false, done: false, atLimit: false });
  const finishedRef = useRef(false);
  finishedRef.current = finished;
  const guestPromptShownRef = useRef(false);
  const [guestPromptOpen, setGuestPromptOpen] = useState(false);
  const [port, setPort] = useState();
  const [gameType, setGameType] = useState();
  const [startTime, setStartTime] = useState(Date.now());
  const [token, setToken] = useState();
  const [socket, setSocket] = useState({});
  const [connected, setConnected] = useState(0);
  const [setup, setSetup] = useState();
  const [options, setOptions] = useState({});
  const [emojis, setEmojis] = useState({});
  const [history, updateHistory] = useHistoryReducer();
  // Read by stable callbacks (quoting) without re-rendering every message.
  const historyRef = useRef(history);
  historyRef.current = history;
  const [stateViewing, updateStateViewing] = useStateViewingReducer(history);
  const [players, updatePlayers] = usePlayersReducer();
  const [spectators, setSpectators] = useState();
  const [spectatorCount, setSpectatorCount] = useState(0);
  const [isSpectator, setIsSpectator] = useState(false);
  const isSpectatorRef = useRef(false);
  const [isOmniscientSpectator, setIsOmniscientSpectator] = useState(false);
  const [self, setSelf] = useState();
  const [voteKickUrgency, setVoteKickUrgency] = useState(false);
  const [lastWill, setLastWill] = useState("");
  const [settings, updateSettings] = useSettingsReducer();
  const [showFirstGameModal, setShowFirstGameModal] = useState(false);
  const [sportsmanshipModal, setSportsmanshipModal] = useState({
    open: false,
    type: "ranked",
  });
  const sportsmanshipAcceptedRef = useRef(false);
  const [speechFilters, setSpeechFilters] = useState({
    from: "",
    contains: "",
  });
  const [speechFilterOpen, setSpeechFilterOpen] = useState(false);
  // The transcript reports how many messages match the Message Search and
  // which one the reader is on; the panel's arrows call back into it.
  const [speechSearchStatus, setSpeechSearchStatus] = useState({
    count: 0,
    position: -1,
  });
  const speechSearchStepRef = useRef(null);
  const [isolationEnabled, setIsolationEnabled] = useState(false);
  const [isolatedPlayers, setIsolatedPlayers] = useState(new Set());
  const [dev, setDev] = useState(false);
  const [pingInfo, setPingInfo] = useState(null);
  const [leaveDialogOpen, setLeaveDialogOpen] = useState(false);
  const [messageReport, setMessageReport] = useState(null);
  const [roleRevealModalOpen, setRoleRevealModalOpen] = useState(false);
  const [roleRevealData, setRoleRevealData] = useState(null);
  const [hostId, setHostId] = useState(null);
  const [kudos, setKudos] = useState(null);
  const tutorialGameRef = useRef(false);
  const [tutorialGameId, setTutorialGameId] = useState(null);
  // The tutorial's storyline, so Rehost can start it again (like Play again).
  const tutorialStorylineRef = useRef(null);
  // Set when a participant rehosts this finished game:
  // { gameId, hostId, hostName, setup }
  const [rehostInvite, setRehostInvite] = useState(null);
  // This player clicked "Rehost?" and is waiting for the new lobby.
  const [rehostPending, setRehostPending] = useState(false);
  // Places that can show the invite (see RehostInvite).
  const [rehostInviteSlots, setRehostInviteSlots] = useState([]);
  const rehostInviteSlotsRef = useRef([]);
  rehostInviteSlotsRef.current = rehostInviteSlots;

  const playersRef = useRef();
  const spectatorsRef = useRef();
  const rehostInviteSeenRef = useRef(false);
  const selfRef = useRef();
  const noLeaveRef = useRef();
  const ignoreDeathSoundsRef = useRef(!!user?.settings?.ignoreDeathSounds);
  const deathSoundVolumeRef = useRef(1);

  // A session retained while the user browses the site must be silent. Before
  // the session was kept mounted, navigating away unmounted it and its cleanup
  // stopped the audio. Muting rather than stopping keeps the music where it is,
  // so coming back resumes it instead of waiting for the next track.
  const audibleSettings = useMemo(
    () =>
      props.active !== false
        ? settings
        : {
            ...settings,
            sfxVolume: 0,
            musicVolume: 0,
            pregameMusicVolume: 0,
            importantVolume: 0,
          },
    [props.active, settings]
  );

  const { playAudio, loadAudioFiles, stopAudio, stopAudios, playDeathSounds, stopDeathSounds } =
    useAudio(audibleSettings);
  const playAudioRef = useRef(playAudio);
  const stopAudioRef = useRef(stopAudio);
  const readyBellRepeatRef = useRef(null);
  const stopReadyBellRepeatRef = useRef(() => {});
  const startReadyBellRepeatRef = useRef(() => {});
  playAudioRef.current = playAudio;
  stopAudioRef.current = stopAudio;

  function stopReadyBellRepeat() {
    if (readyBellRepeatRef.current) {
      clearInterval(readyBellRepeatRef.current);
      readyBellRepeatRef.current = null;
    }
    if (stopAudioRef.current) stopAudioRef.current("urgent");
  }

  function startReadyBellRepeat() {
    if (readyBellRepeatRef.current) {
      clearInterval(readyBellRepeatRef.current);
      readyBellRepeatRef.current = null;
    }
    if (playAudioRef.current) playAudioRef.current("urgent");
    readyBellRepeatRef.current = setInterval(() => {
      if (playAudioRef.current) playAudioRef.current("urgent");
    }, READY_CHECK_BELL_REPEAT_MS);
  }

  stopReadyBellRepeatRef.current = stopReadyBellRepeat;
  startReadyBellRepeatRef.current = startReadyBellRepeat;

  const siteInfo = useContext(SiteInfoContext);
  const errorAlert = useErrorAlert();
  const isPhoneDevice = useIsPhoneDevice();
  const { gameId: routeGameId } = useParams();
  // Hosted outside the route table, where useParams is empty; fall back to it
  // so the component still works when rendered inside a route.
  const gameId = props.gameId || routeGameId;
  // False while the session is retained but the user is on another page.
  const active = props.active !== false;
  const needsSignIn =
    reviewProblem === "sign-in" || gameProblem?.kind === "sign-in";
  const reopeningSession =
    !loaded &&
    !leave &&
    active &&
    (initialIdentity.current === null || signInFromGameRef.current) &&
    Boolean(user.id) &&
    gameIdAt(window.location.pathname) === gameId;
  const sessionIdentityValid = useGameSessionIdentity(() => {
    if (reopeningSession) {
      // Open the same game or Review as the signed-in user. Never reuse the
      // guest session across identities or reload another view or a live game.
      window.location.reload();
      return;
    }
    setLeave(true);
  }, acceptingGuestRef.current);
  useEffect(() => {
    if (
      !signInFromGameRef.current ||
      !user.loaded ||
      !user.loggedIn ||
      user.guest ||
      gameIdAt(window.location.pathname) !== gameId
    ) {
      return;
    }
    signInFromGameRef.current = false;
    window.location.reload();
  }, [user.loaded, user.loggedIn, user.guest, user.id, gameId]);
  // Open the dialog with the page, so signing in does not take an extra click.
  // Closing it leaves the explanation and its Log in button.
  useEffect(() => {
    if (!active || !needsSignIn || !user.loaded) return;
    if (user.loggedIn && !user.guest) return;
    signInFromGameRef.current = true;
    setSignInOpen(true);
  }, [active, needsSignIn, user.loaded, user.loggedIn, user.guest]);
  const onEnterReview = props.onEnterReview;
  useEffect(() => {
    if (review && onEnterReview) onEnterReview(gameId);
  }, [review, onEnterReview, gameId]);
  useGameMembership(socket, gameId, sessionIdentityValid && !review);
  // Socket handlers are created once and would otherwise capture the value of
  // `active` from when they were registered.
  const activeRef = useRef(active);
  activeRef.current = active;
  // Bounce is a real-time keyboard game: never steal WASD/arrow keys into the
  // chat box during a live match. Clicking chat (or Escape from it) still
  // focuses/blurs it through the game's own handlers.
  const bounceLiveRef = useRef(false);
  bounceLiveRef.current =
    gameType === "Bounce" && !finished && history.currentState >= 0;
  const connectionRequests = useRef(new LatestRequest());
  const registeredSocketRef = useRef(null);
  useEffect(() => () => connectionRequests.current.invalidate(), []);
  useEffect(() => {
    if (leave || finished) connectionRequests.current.invalidate();
  }, [leave, finished]);
  useEffect(() => {
    if (!active) stopDeathSounds();
  }, [active, stopDeathSounds]);
  const navigate = useNavigate();
  const location = useLocation();
  // The game named by the URL, which is the one being opened. `routeGameId`
  // above is the route param and is empty when the hosted session renders
  // outside the route table.
  const locationGameId = gameIdAt(location.pathname);
  // A report links to one message of the review. The location key lets the same
  // link be opened again.
  const messageLinkId =
    review && locationGameId === gameId ? linkedMessageId(location.search) : null;
  const messageLink = useMemo(
    () => (messageLinkId ? { id: messageLinkId, key: location.key } : null),
    [messageLinkId, location.key]
  );

  // Keep the URL equal to the role the server confirmed. Otherwise a stale
  // ?spectate=true would move a newly seated player back to spectators on
  // reload. The membershipUpdate navigation changes the hosted search without
  // changing the session key, so it does not remount the game. A bot tab has
  // no URL state.
  useEffect(() => {
    if (!active || !loaded || leave || joinOptionsRef.current.isBot) return;
    // Keep a message link in the address bar, so a reload opens it again.
    if (messageLink) return;
    // Null when the URL already names a different game, which is the moment a
    // new session is taking over: do not rewrite it back to this one.
    const target = gameUrlTarget({ routeGameId: locationGameId, gameId, isSpectator });
    if (!target) return;
    const current = window.location.pathname + window.location.search;
    if (current !== target) {
      navigate(target, {
        replace: true,
        state: { membershipUpdate: true },
      });
    }
  }, [active, loaded, leave, isSpectator, gameId, navigate, locationGameId, messageLink]);

  // A lobby Join/Spectate click for the game already hosted asks for the other
  // role. Send that over the existing socket instead of replacing the session
  // and reconnecting. Each navigation is applied once.
  const appliedMembershipRequestRef = useRef(null);
  useEffect(() => {
    if (!active || !loaded || leave || !props.membershipRequest) return;
    const { key, membership } = props.membershipRequest;
    if (appliedMembershipRequestRef.current === key) return;
    appliedMembershipRequestRef.current = key;
    if (membership === (isSpectator ? "spectator" : "player")) return;
    const action = membership === "spectator" ? "spectate" : "takeSeat";
    if (socket && socket.send) socket.send(action);
  }, [active, loaded, leave, isSpectator, props.membershipRequest, socket]);

  const [selectedPanel, setSelectedPanel] = useState("chat");
  const isPhoneDeviceRef = useRef(false);
  isPhoneDeviceRef.current = isPhoneDevice;

  // A push notification's click asks for a panel as well as a game: a kicks
  // reminder that landed on chat would hide the action forms it is about.
  // Applied once per game, so switching panels afterwards still sticks.
  const deepLinkPanelGameRef = useRef(null);
  useEffect(() => {
    if (deepLinkPanelGameRef.current === gameId) return;

    const panel = pushDeepLinkPanel(props.joinSearch ?? window.location.search);
    if (!panel) return;

    deepLinkPanelGameRef.current = gameId;
    setSelectedPanel(panel);
  }, [gameId, props.joinSearch]);

  // Clicking a notification while this game is already open focuses the tab
  // instead of reloading it, so the worker sends the panel as a message.
  useEffect(() => {
    if (typeof navigator === "undefined" || !navigator.serviceWorker) return;

    function onServiceWorkerMessage(event) {
      const panel = pushDeepLinkPanelFromMessage(event.data, gameId);
      if (panel) setSelectedPanel(panel);
    }

    navigator.serviceWorker.addEventListener("message", onServiceWorkerMessage);
    return () =>
      navigator.serviceWorker.removeEventListener(
        "message",
        onServiceWorkerMessage
      );
  }, [gameId]);

  const isParticipant = !isSpectator && !review;
  const currentStateObject = history.states[history.currentState];
  const canReportMessages =
    user.loggedIn && (review || currentStateObject?.name === "Postgame");
  const onMessageReport = useCallback((message, sender, context) => {
    if (!sender?.userId || sender.anonId != null || message.isQuote) return;
    setMessageReport({
      game: gameId,
      userId: sender.userId,
      userName: sender.name,
      description: formatMessageReportDescription(message, {
        ...context,
        gameId,
        origin: window.location.origin,
      }),
    });
  }, [gameId]);

  const unresolvedActionCount = Object.values(
    currentStateObject ? currentStateObject.meetings : {}
  ).filter(
    (meeting) => !meeting.playerHasVoted && meeting.voting && meeting.canVote
  ).length;

  const [readyCheckInfo, setReadyCheckInfo] = useState({
    active: false,
    readyPlayers: {},
    endTime: 0,
  });

  function onReadyCheckVerify() {
    socket.send("readyCheck verify");
    stopReadyBellRepeat();
    // A ready check can arrive while the player is on another page; confirming
    // it returns them to the game. Leaving does not navigate (see Main).
    if (!active) navigate(`/game/${gameId}`);
  }

  // A seated player may watch instead of playing. The server gives up the seat
  // and cancels the running ready check for everyone (Game.spectateFromSeat);
  // refusals arrive as "spectateFailed", which is already shown as an alert.
  function onReadyCheckSpectate() {
    socket.send("spectate");
  }

  // Spectating has to be allowed for the lobby, and the tutorial's one human
  // has to keep the seat; the server refuses both, so do not offer the button.
  const canSpectateFromReadyCheck =
    (options.spectating === true || options.spectating === "true") &&
    !tutorialGameRef.current;

  // "Rehost?": leave this postgame lobby, then ask for a new lobby with the
  // same settings. The server lets only the first click create it; anyone
  // whose click lands after that gets the existing lobby back and joins it.
  function onRehostClick() {
    if (rehostPending || review) return;
    if (!tutorialGameRef.current && guestAtLimit(user)) {
      setSignupRedirect(`/game/${gameId}`);
      return;
    }
    setRehostPending(true);

    // A tutorial is rehosted exactly like Play again: the server closes this
    // tutorial lobby and starts a fresh one of the same storyline.
    if (tutorialGameRef.current && tutorialStorylineRef.current) {
      noLeaveRef.current = true;
      axios
        .post("/api/game/tutorial/host", {
          storyline: tutorialStorylineRef.current,
        })
        .then((res) => {
          window.location.href = window.location.origin + `/game/${res.data}`;
        })
        .catch((e) => {
          noLeaveRef.current = false;
          setRehostPending(false);
          if (isGuestLimitError(e)) {
            setSignupRedirect(`/game/${gameId}`);
          } else {
            errorAlert(e);
          }
        });
      return;
    }

    noLeaveRef.current = true;
    if (socket.on) socket.send("leave");

    setTimeout(() => {
      var stateLengths = {};

      for (let stateName in options.stateLengths)
        stateLengths[stateName] = options.stateLengths[stateName] / 60000;

      axios
        .post("/api/game/host", {
          rehost: gameId,
          gameType: gameType,
          setup: setup.id,
          lobby: options.lobby,
          // A default "<host>'s lobby" name becomes the rehoster's default.
          lobbyName:
            options.lobbyNameCustom === false ? undefined : options.lobbyName,
          private: options.private,
          spectating: options.spectating,
          // As the host set them, not as a leaver left them.
          ranked: options.originalRanked ?? options.ranked,
          competitive: options.originalCompetitive ?? options.competitive,
          readyCheck: options.readyCheck,
          noVeg: options.noVeg,
          anonymousGame: options.anonymousGame,
          anonymousDeckId: (options.anonymousDeck || [])
            .map((deck) => deck.id)
            .join(","),
          stateLengths: stateLengths,
          ...options.gameTypeOptions,
        })
        .then((res) => {
          window.location.href = window.location.origin + `/game/${res.data}`;
        })
        .catch((e) => {
          noLeaveRef.current = false;
          setRehostPending(false);
          if (isGuestLimitError(e)) {
            setSignupRedirect(`/game/${gameId}`);
          } else {
            errorAlert(e);
          }
        });
    }, 500);
  }

  function onJoinRehostClick() {
    if (!rehostInvite) return;
    if (guestAtLimit(user)) {
      setSignupRedirect(`/game/${rehostInvite.gameId}`);
      return;
    }

    // Same leave-then-navigate dance as the Rehost button: leave this
    // postgame lobby first so the new game accepts the join.
    noLeaveRef.current = true;
    if (socket.on) socket.send("leave");

    setTimeout(() => {
      window.location.href =
        window.location.origin + `/game/${rehostInvite.gameId}`;
    }, 500);
  }

  function onLeaveGameClick() {
    if (
      history.currentState == -1 ||
      history.currentState == -2 ||
      finished ||
      !isParticipant
    ) {
      leaveGame();
    } else {
      setLeaveDialogOpen(true);
    }
  }

  function endSessionFromServer() {
    if (noLeaveRef.current || leaveCauseRef.current) return false;
    leaveCauseRef.current = "server";
    // A late connection lookup must not reopen a session the server closed.
    connectionRequests.current.invalidate();
    setLeave(true);
    user.setInGame((current) => (current === gameId ? null : current));
    return true;
  }

  function leaveGame() {
    // A matching socket acknowledgement should not change manual Leave.
    if (!leaveCauseRef.current) leaveCauseRef.current = "manual";
    stopReadyBellRepeat();
    if (finished) siteInfo.hideAllAlerts();

    // Drop the server-side push target, but leave the browser subscription in
    // place: keeping it means rejoining a lobby later re-registers silently
    // instead of prompting for permission again.
    const pushEndpoint = releaseSubscription();
    if (pushEndpoint && socket.on) {
      socket.send("pushUnsubscribe", { endpoint: pushEndpoint });
    }

    if (socket.on) socket.send("leave");

    // Navigate immediately. Waiting only for the server's "left" event races
    // with socket terminate() in playerLeave and often fails on iOS Safari.
    setLeave(true);

    user.setInGame((current) => (current === gameId ? null : current));

    setLeaveDialogOpen(false);
  }

  // A conversion can be opened from the in-game prompt or the lobby while
  // this spectator session is retained. Before auth changes the account,
  // release the old spectator intent (signup keeps the same account id).
  useEffect(() => {
    if (!loaded || leave || !isSpectator || location.pathname !== "/welcome") return;
    const params = new URLSearchParams(location.search);
    if (!params.has("login") && !params.has("signup")) return;
    if (welcomeRedirectTarget(location.search) === `/game/${gameId}`) leaveGame();
  }, [loaded, leave, isSpectator, location.pathname, location.search, gameId]);


  // Message the next chat line replies to (shown above the chat box). The ref
  // lets the window Escape handler see the current value.
  const [replyTarget, setReplyTarget] = useState(null);
  const replyTargetRef = useRef(replyTarget);
  replyTargetRef.current = replyTarget;

  const replyMeetingId = getCurrentSpeechTarget(history, isSpectator).meetingId;
  useEffect(() => {
    setReplyTarget((target) => {
      if (!target) return target;
      return target.deliveryMeetingId === replyMeetingId &&
        target.currentState === history.currentState
        ? target : null;
    });
  }, [replyMeetingId, history.currentState]);

  useEffect(() => {
    // Only the visible session reacts to Escape. A session retained while the
    // user browses another page must not capture the key.
    if (!active) return;

    // A pending reply takes Escape first: it cancels the reply and the
    // leave dialog stays closed. The chat box has no Escape handler of its
    // own, so this is the one place Escape is handled.
    function handleKeyDown(e) {
      if (bounceLiveRef.current && e.key === "Escape" &&
          e.target?.id === "speechInput" && !replyTargetRef.current) {
        e.preventDefault();
        e.target.blur();
        document.querySelector(".bounce-canvas")?.focus?.({ preventScroll: true });
        return;
      }
      if (bounceLiveRef.current && e.key === "Enter" &&
          !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey &&
          !e.isComposing && !e.repeat &&
          !e.target?.isContentEditable &&
          !e.target?.closest?.("input, textarea, select, button, a, [role=combobox], [role=slider], [role=menu], [role=listbox], [role=dialog]")) {
        const visibleModal = Array.from(document.querySelectorAll(".MuiModal-root")).some(
          (el) => el.getClientRects().length && getComputedStyle(el).visibility !== "hidden"
        );
        const input = document.getElementById("speechInput");
        if (!visibleModal && input && !input.disabled && input.getClientRects().length) {
          e.preventDefault();
          input.focus();
          return;
        }
      }
      handleGameEscape(e, {
        replyPending: Boolean(replyTargetRef.current),
        cancelReply: () => setReplyTarget(null),
        // Escape is easy to press accidentally: always ask, including in
        // pregame. Do not capture onLeaveGameClick here: this effect only
        // rebinds on visibility changes, so its phase/socket can be stale
        // after joining or returning from a profile. The dialog's Confirm
        // button uses the current leaveGame callback.
        leave: () => setLeaveDialogOpen(true),
      });
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [active]);

  // The session is hosted by Main, which owns teardown and the redirect. The
  // game only reports that it left, whether by the player's action or because
  // the server ended the game.
  useEffect(() => {
    if (leave && props.onLeave) {
      props.onLeave({ returnToLobby: leaveCauseRef.current === "server" });
    }
  }, [leave, props.onLeave]);

  // Warn before a reload or tab close while a game is in progress. In-app
  // navigation is not blocked, because the shell retains the session; this
  // covers the destructive cases the browser controls.
  useEffect(() => {
    if (!active) return;

    const inProgress =
      history.currentState >= 0 && !finished && !review && isParticipant;
    if (!inProgress) return;

    function handleBeforeUnload(event) {
      event.preventDefault();
      event.returnValue = "";
      return "";
    }

    window.addEventListener("beforeunload", handleBeforeUnload);
    return () =>
      window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [active, history.currentState, finished, review, isParticipant]);

  useEffect(() => {
    return () => {
      if (readyBellRepeatRef.current) {
        clearInterval(readyBellRepeatRef.current);
        readyBellRepeatRef.current = null;
      }
    };
  }, []);

  const [persistentGameData, updatePersistentGameData] = useReducer(
    (state, action) => {
      let newState = state;
      let persistAfterAction = true;

      switch (action.type) {
        case "addPinnedMessage": {
          if (action.message && action.message.id) {
            newState = update(state, {
              pinnedMessages: {
                [action.message.id]: { $set: action.message },
              },
            });
          }
          break;
        }
        case "removePinnedMessage": {
          if (action.messageId) {
            newState = update(state, {
              pinnedMessages: {
                $unset: [action.messageId],
              },
            });
          }
          break;
        }
        case "toggleRolePrediction": {
          if (action.prediction === null) {
            newState = update(state, {
              rolePredictions: {
                $unset: [action.playerId],
              },
            });
          } else {
            newState = update(state, {
              rolePredictions: {
                [action.playerId]: { $set: action.prediction },
              },
            });
          }
          break;
        }
        case "setPersistentGameData": {
          persistAfterAction = false;
          newState = action.state;
          break;
        }
        default: {
          throw Error("Unknown action: " + action.type);
        }
      }

      if (persistAfterAction && !reviewRef.current) {
        // Save data in localStorage for remembering it in future refreshes
        window.localStorage.setItem(
          "persistentGameData",
          JSON.stringify({
            state: newState,
            gameId: gameId,
          })
        );
      }

      return newState;
    },
    {
      rolePredictions: {},
      pinnedMessages: {},
    }
  );

  // If a user refreshes, retain their persistent game data
  useEffect(() => {
    // Reviews can be open alongside a retained live game; do not touch its
    // saved predictions or pinned messages.
    if (reviewRef.current) return;
    let _persistentGameData = window.localStorage.getItem("persistentGameData");

    if (_persistentGameData) {
      _persistentGameData = JSON.parse(_persistentGameData);

      if (_persistentGameData.gameId !== gameId) {
        window.localStorage.removeItem("persistentGameData");
      } else {
        updatePersistentGameData({
          type: "setPersistentGameData",
          state: _persistentGameData.state,
        });
      }
    }
  }, []);

  const isMessagePinned = useCallback((message) => {
    return message && message.id in persistentGameData.pinnedMessages;
  }, [persistentGameData.pinnedMessages]);

  const onPinMessage = useCallback((message) => {
    if (isMessagePinned(message)) {
      updatePersistentGameData({
        type: "removePinnedMessage",
        messageId: message.id,
      });
    } else {
      updatePersistentGameData({
        type: "addPinnedMessage",
        message: {
          ...message,
          fromState: findMessageState(
            historyRef.current,
            message,
            message.fromState
          ),
        },
      });
    }
  }, [isMessagePinned]);

  const togglePlayerIsolation = (playerId) => {
    const newIsolatedPlayers = new Set(isolatedPlayers);

    if (newIsolatedPlayers.has(playerId)) {
      newIsolatedPlayers.delete(playerId);
    } else {
      newIsolatedPlayers.add(playerId);
    }
    setIsolatedPlayers(newIsolatedPlayers);
  };

  const toggleRolePrediction = (playerId, prediction) => {
    updatePersistentGameData({
      type: "toggleRolePrediction",
      playerId: playerId,
      prediction: prediction,
    });
  };

  useEffect(() => {
    if (token == null || !sessionIdentityValid || leave || finished || review) return;

    var socketURL;

    // The configured socket host defaults to "localhost", which is wrong for any
    // client that is not the host machine -- a phone on the LAN or a tailnet, for
    // example. Fall back to the page's own host, so the same build works from
    // localhost, a LAN/tailnet address, or the real domain.
    const configuredSocketHost = import.meta.env.REACT_APP_SOCKET_URI;
    const usePageHost =
      !configuredSocketHost || configuredSocketHost === "localhost";
    const socketHost = usePageHost
      ? window.location.hostname
      : configuredSocketHost;
    // Sockets routed by path share the page's port, which is not always the
    // default one: the dev server runs on 3001, and a dev server proxying a live
    // backend needs its own port here too.
    const pathSocketHost = usePageHost
      ? window.location.host
      : configuredSocketHost;
    // A path-routed socket shares the page's scheme. https pages (such as a
    // tailnet proxy) must use wss or the browser blocks the connection.
    const pathProtocol = pathSocketProtocol({
      locationProtocol: window.location.protocol,
      usePageHost,
      configuredProtocol: import.meta.env.REACT_APP_SOCKET_PROTOCOL,
    });

    if (import.meta.env.REACT_APP_USE_PORT === "true")
      socketURL = `${import.meta.env.REACT_APP_SOCKET_PROTOCOL}://${socketHost}:${port}`;
    else
      socketURL = `${pathProtocol}://${
        import.meta.env[`REACT_APP_SOCKET_URI_${port}`] || pathSocketHost
      }/${port}`;

    var newSocket = new Socket(socketURL);
    newSocket.on("connected", () => setConnected((current) => current + 1));
    newSocket.on("disconnected", () => setConnected((current) => current - 1));
    setSocket(newSocket);

    return () => {
      if (newSocket) newSocket.clear();
    };
  }, [token, port, gameId, leave, finished, review, sessionIdentityValid]);

  useEffect(() => {
    if (finished) {
      socket.clear?.();
      setSocket({ send: () => {} });
    }
  }, [finished]);

  useEffect(() => {
    if (!active || review || !user.guest || leave) return;
    const postgame = finished || history.currentState === -2;
    if (!postgame) return;
    const state = guestPostgameRef.current;
    if (!state.started) {
      state.started = true;
      user.refreshUser().then((session) => {
        state.done = true;
        state.atLimit = guestAtLimit(session);
        if (state.atLimit) {
          setGuestLimitPromptOpen(true);
        } else if (finishedRef.current) {
          endSessionFromServer();
        }
      });
      return;
    }
    if (finished && state.done && !state.atLimit) {
      endSessionFromServer();
    }
  }, [active, review, finished, history.currentState, user.guest, leave]);

  useEffect(() => {
    // Leave the retained game only after the signup navigation has committed.
    if (signupRedirect && !active) setLeave(true);
  }, [signupRedirect, active]);

  useEffect(() => {
    ignoreDeathSoundsRef.current = !!user?.settings?.ignoreDeathSounds;
  }, [user?.settings?.ignoreDeathSounds]);

  useEffect(() => {
    const v = Number(settings?.deathSoundVolume);
    deathSoundVolumeRef.current = Number.isFinite(v)
      ? Math.max(0, Math.min(1, v))
      : 1;
  }, [settings?.deathSoundVolume]);

  useEffect(() => {
    updateSettings({ type: "load" });

    if (!review) {
      loadAudioFiles(coreAudioConfig);

      function onKeydown(e) {
        if (!activeRef.current) return;
        if (bounceLiveRef.current) return;
        redirectTypingToChat(e);
      }

      window.addEventListener("keydown", onKeydown);

      return () => {
        window.removeEventListener("keydown", onKeydown);

        stopAudio();
      };
    }
  }, [review]);

  const reviewTitle = review ? `Review Game ${gameId} | UltiMafia` : null;
  useRegisterGameTitle(reviewTitle, Boolean(reviewTitle) && active);
  useEffect(() => {
    if (reviewTitle && active) document.title = reviewTitle;
  }, [reviewTitle, active]);

  useEffect(() => {
    if (!review) return;
    function loadReview() {
      axios
        .get(`/api/game/${gameId}/review/data`, { signal: request.signal })
        .then((res) => {
          if (request.signal.aborted) return;
          var data = res.data;

          if (data.broken) {
            setReviewProblem("unavailable");
            return;
          }

          setGameType(data.type);
          setSetup(data.setup);
          setStartTime(data.startTime);

          setOptions({
            lobby: data.lobby,
            // Reviews have no live bounceInit packet. Keep the played
            // layout here even if its library entry has since changed.
            ...(data.type === "Bounce" && { gameTypeOptions: JSON.parse(data.gameTypeOptions || "{}") }),
            ranked: data.ranked,
            competitive: data.competitive,
            spectating: data.spectating,
            private: false,
            anonymousGame: data.anonymousGame,
            anonymousDeck: data.anonymousDeck,
            graveyardParticipation: data.graveyardParticipation,
          });

          updateHistory({
            type: "set",
            history: JSON.parse(data.history),
            spectatorHistory: data.spectatorHistory
              ? JSON.parse(data.spectatorHistory)
              : undefined,
          });

          var players = {};
          var spectators = {};
          const kudosUserIds = (data.kudosReceivers || []).concat(
            data.kudosReceiver ? [data.kudosReceiver] : []
          );

          for (let i in data.players) {
            players[data.players[i]] = {
              id: data.players[i],
              name: data.names[i],
              guest:
                !data.anonymousGame &&
                data.users[i] &&
                data.users[i].guest === true,
              userId: data.users[i] ? data.users[i].id : "",
              avatar: data.users[i] ? data.users[i].avatar : false,
              textColor: data.users[i] && data.users[i].settings.textColor,
              nameColor: data.users[i] && data.users[i].settings.nameColor,
              customEmotes:
                data.users[i] && data.users[i].settings.customEmotes,
              customStickers:
                data.users[i] && data.users[i].settings.customStickers,
              nameFont: data.users[i] && data.users[i].settings.nameFont,
              avatarShape: data.anonymousGame
                ? "circle"
                : data.users[i] && data.users[i].settings.gameAvatarShape,
              animatedNameColor:
                data.users[i] && data.users[i].settings.animatedNameColor,
              nameGradientColorA:
                data.users[i] && data.users[i].settings.nameGradientColorA,
              nameGradientColorB:
                data.users[i] && data.users[i].settings.nameGradientColorB,
              nameGradientColorC:
                data.users[i] && data.users[i].settings.nameGradientColorC,
              left: data.left.indexOf(data.players[i]) !== -1,
              kudos:
                !!data.users[i] && kudosUserIds.includes(data.users[i].id),
            };
          }

          for (let i in data.spectators) {
            spectators[data.spectators[i]] = {
              id: data.spectators[i],
              name: data.spectatorNames[i],
              guest:
                data.spectatorsUsers[i] &&
                data.spectatorsUsers[i].guest === true,
              userId: data.spectatorsUsers[i] ? data.spectatorsUsers[i].id : "",
              avatar: data.spectatorsUsers[i] ? data.spectatorsUsers[i].avatar : false,
              textColor: data.spectatorsUsers[i] && data.spectatorsUsers[i].settings.textColor,
              nameColor: data.spectatorsUsers[i] && data.spectatorsUsers[i].settings.nameColor,
              customEmotes:
                data.spectatorsUsers[i] && data.spectatorsUsers[i].settings.customEmotes,
              customStickers:
                data.spectatorsUsers[i] && data.spectatorsUsers[i].settings.customStickers,
              nameFont:
                data.spectatorsUsers[i] && data.spectatorsUsers[i].settings.nameFont,
              avatarShape: data.anonymousGame
                ? "circle"
                : data.spectatorsUsers[i] &&
                  data.spectatorsUsers[i].settings.gameAvatarShape,
              animatedNameColor:
                data.spectatorsUsers[i] &&
                data.spectatorsUsers[i].settings.animatedNameColor,
              nameGradientColorA:
                data.spectatorsUsers[i] &&
                data.spectatorsUsers[i].settings.nameGradientColorA,
              nameGradientColorB:
                data.spectatorsUsers[i] &&
                data.spectatorsUsers[i].settings.nameGradientColorB,
              nameGradientColorC:
                data.spectatorsUsers[i] &&
                data.spectatorsUsers[i].settings.nameGradientColorC,
              left: data.left.indexOf(data.spectators[i]) !== -1,
            };
          }

          // Players who left during pregame still have messages in the stored
          // history; without their snapshot those messages render nameless.
          mergeDepartedPregamePlayers(players, data.pastPregamePlayers);

          updatePlayers({
            type: "set",
            players,
          });

          setSpectators(spectators);

          setLoaded(true);
        })
        .catch((e) => {
          if (request.signal.aborted) return;
          const status = e?.response?.status;
          setReviewProblem(
            status === 401 ? "sign-in" : status === 404 ? "unavailable" : "retry"
          );
        });
    }

    const request = new AbortController();
    loadReview();
    return () => request.abort();
  }, [gameId, review, reviewAttempt]);

  useEffect(() => {
    selfRef.current = self;
  }, [self]);

  useEffect(() => {
    if (stateViewing == null) updateStateViewing({ type: "current" });
  }, [history.currentState]);

  useEffect(() => {
    playersRef.current = players;
  }, [players]);

  useEffect(() => {
    spectatorsRef.current = spectators;
  }, [spectators]);

  useEffect(() => {
    if (
      !active || !user.loaded || user.loggedIn || leave || review ||
      signupRedirect || locationGameId !== gameId
    ) return;

    // A review does not need a guest session. Resolve archived/missing games
    // before signing up, including when a review URL is opened directly.
    const request = new AbortController();
    axios.get(`/api/game/${gameId}/info`, { signal: request.signal })
      .then(async ({ data }) => {
        if (request.signal.aborted) return;
        if (data.endTime && !data.status) {
          setReview(true);
          return;
        }
        if (data.settings?.competitive && !joinOptionsRef.current.spectate) {
          setGuestPromptOpen(false);
          setGameProblem({
            kind: "sign-in",
            message: "Competitive games require an account. Sign in to play.",
          });
          return;
        }
        if (user.guestSignupsEnabled === false) {
          setGuestPromptOpen(false);
          setGameProblem({
            kind: "sign-in",
            message: "Guest play is currently unavailable. Please sign in to continue.",
          });
          return;
        }
        acceptingGuestRef.current = true;
        if (!guestPromptShownRef.current) {
          guestPromptShownRef.current = true;
          setGuestPromptOpen(true);
        }
      })
      .catch((e) => {
        if (request.signal.aborted) return;
        if (e.response?.status === 404) setReview(true);
        else {
          errorAlert(e);
          setLeave(true);
        }
      });
    return () => request.abort();
  }, [active, user.loaded, user.loggedIn, user.guestSignupsEnabled, leave, review, signupRedirect, gameId, locationGameId, errorAlert]);

  useEffect(() => {
    if (
      !sessionIdentityValid || !user.loggedIn || leave || finished || review ||
      signupRedirect || gameProblem
    ) {
      return;
    }
    if (socket.readyState !== 1) {
      if (
        (socket.readyState == null || socket.readyState === 3) &&
        !sportsmanshipModal.open && !tutorialGate.open
      ) {
        getConnectionInfo();
      }

      return;
    }

    console.log("[WEBSOCKET] Successfully connected");

    socket.send("auth", token);

    const replay = registeredSocketRef.current !== socket;
    registeredSocketRef.current = socket;
    return subscribeSocketListeners(socket, (socket) => {
    socket.on("authSuccess", () => {
      socket.send("join", {
        gameId,
        isBot: joinOptionsRef.current.isBot,
        spectate: joinOptionsRef.current.spectate,
      });
    });

    socket.on("loaded", () => {
      console.log("[WEBSOCKET] loaded");
      setLoaded(true);
    });

    socket.on("setup", (data) => {
      setSetup(data);
    });

    socket.on("options", (options) => {
      setOptions(options);
    });

    socket.on("hostId", (id) => {
      setHostId(id);
    });

    socket.on("emojis", (emojis) => {
      setEmojis(emojis);
    });

    socket.on("finished", () => {
      setFinished(true);
      if (!user.guest) endSessionFromServer();
    });

    // Tutorial games have no kudos at all (the server never starts a vote).
    socket.on("kudos", (data) => {
      if (!tutorialGameRef.current) setKudos(data);
    });
    socket.on("tutorial", (data) => {
      tutorialGameRef.current = true;
      setTutorialGameId(gameId);
      if (data && data.storyline) tutorialStorylineRef.current = data.storyline;
      setKudos(null);
    });

    socket.on("rehosted", (info) => {
      if (!info || !info.gameId) return;

      // On phones, open the tab that shows the invite the first time.
      if (!rehostInviteSeenRef.current && isPhoneDeviceRef.current) {
        const inActions = rehostInviteSlotsRef.current.some((s) => s.priority === 0);
        setSelectedPanel(inActions ? "actions" : "players");
      }
      rehostInviteSeenRef.current = true;
      setRehostInvite(info);
    });

    socket.on("state", (state) => {
      updateHistory({ type: "addState", state: state });
    });

    socket.on("history", (history) => {
      console.log("[WEBSOCKET] Retrieved history", history);
      updateHistory({
        type: "set",
        history,
      });
    });

    socket.on("players", (players) => {
      updatePlayers({
        type: "set",
        players,
      });
    });

    socket.on("hostId", (newHostId) => {
      setHostId(newHostId);
    });

    socket.on("playerJoin", (player) => {
      updatePlayers({
        type: "add",
        player,
      });
      playAudio("join");
    });

    socket.on("playerLeave", (playerId) => {
      updatePlayers({
        type: "remove",
        playerId,
      });
      playAudio("leave");
    });

    socket.on("spectatorCount", (count) => {
      setSpectatorCount(count);
    });

    socket.on("spectators", (spectators) => {
      setSpectators(spectators);
    });

    socket.on("self", (playerId) => {
      setSelf(playerId);
    });

    socket.on("obituaries", (info) => {
      updateHistory({
        type: "obituaries",
        obituariesMessage: info,
      });
    });

    socket.on("winners", (info) => {
      updateHistory({
        type: "winners",
        winnersInfo: info,
      });
    });

    socket.on("reveal", (info) => {
      toggleRolePrediction(info.playerId, null);

      updateHistory({
        type: "reveal",
        playerId: info.playerId,
        role: info.role,
      });
    });

    socket.on("roleReveal", (info) => {
      // const appearance = info.role || "";
      // const roleName = appearance.split(":")[0];
      // const modPart = appearance.split(":")[1];
      // const roleData = {
      //   roleName,
      //   modifiers: modPart ? modPart.split("/") : [],
      // };
      // Only show modal if this is for the current player and game type supports it
      if (
        info.playerId === selfRef.current &&
        (gameType === "Mafia" || gameType === "Secret Dictator")
      ) {
        setRoleRevealData(info.roleData);
        setRoleRevealModalOpen(true);
      }

      // Still update history for role prediction clearing
      toggleRolePrediction(info.playerId, null);
      updateHistory({
        type: "reveal",
        playerId: info.playerId,
        role: info.role,
      });
    });

    socket.on("death", (playerId) => {
      toggleRolePrediction(playerId, null);
      updateHistory({
        type: "death",
        playerId,
      });
    });

    // Custom death sounds: server sends URLs already shuffled; play one-by-one
    socket.on("deathSounds", (urls) => {
      if (!activeRef.current) return;
      if (!Array.isArray(urls) || urls.length === 0) return;
      // User preference: skip all custom death sounds (ref stays current mid-game)
      if (ignoreDeathSoundsRef.current) return;

      void playDeathSounds(urls, () =>
        activeRef.current ? deathSoundVolumeRef.current : 0
      );
    });

    socket.on("revival", (playerId) => {
      updateHistory({
        type: "revival",
        playerId,
      });
    });

    socket.on("exorcised", (info) => {
      const playerId = typeof info === "string" ? info : info?.playerId;
      if (playerId) {
        updateHistory({ type: "exorcised", playerId, exorcised: info.exorcised !== false });
      }
    });

    socket.on("meeting", (meeting) => {
      updateHistory({
        type: "addMeeting",
        meeting,
      });
    });

    socket.on("members", (info) => {
      updateHistory({
        type: "meetingMembers",
        meetingId: info.meetingId,
        members: info.members,
      });
    });

    socket.on("leftMeeting", (meetingId) => {
      updateHistory({
        type: "removeMeeting",
        meetingId,
      });
    });

    socket.on("stateEvents", (stateEvents) => {
      updateHistory({
        type: "stateEvents",
        stateEvents,
      });
    });

    socket.on("message", (message) => {
      updateHistory({
        type: "addMessage",
        message,
      });

      const pings = parsePings(message.content);
      const iWasPinged =
        pings.indexOf("@" + playersRef?.current?.[selfRef?.current]?.name) !==
        -1;

      const spectatorWasPinged = isSpectatorPing(
        message.content,
        isSpectatorRef.current
      );
      if (
        spectatorWasPinged ||
        (selfRef.current &&
          playersRef.current[selfRef.current] &&
          (iWasPinged || pings.some((p) => p.startsWith(EVERYONE_PING))))
      ) {
        playAudio("ping");
        if (iWasPinged) {
          // Spectators are not in `players`, so a spectator ping used to name
          // the sender "undefined".
          const senderName = pingSenderName(
            message,
            playersRef?.current,
            spectatorsRef?.current
          );
          setPingInfo({
            msg: `⚠ ${senderName || "Someone"} pinged you!`,
            timestamp: new Date().getTime(),
          });
        }
      }
    });

    socket.on("quote", (quote) => {
      updateHistory({
        type: "addQuote",
        quote,
      });
    });

    socket.on("vote", (vote) => {
      updateHistory({
        type: "vote",
        vote,
      });
    });

    socket.on("unvote", (info) => {
      updateHistory({
        type: "unvote",
        info,
      });
    });

    socket.on("youAreBeingVoteKicked", (data) => {
      const status = data.status;
      setVoteKickUrgency(status);
      if (status) {
        playAudio("urgent");
        setPingInfo({
          msg: `⚠ You are vegging!`,
          timestamp: new Date().getTime(),
        });
      }
      else {
        stopAudio("urgent");
      }
    });

    socket.on("lastWill", (will) => {
      setLastWill(will);
    });

    socket.on("firstGame", () => {
      setShowFirstGameModal(true);
    });

    socket.on("isSpectator", (value) => {
      const spectatingNow = value !== false;
      joinOptionsRef.current.spectate = spectatingNow;
      isSpectatorRef.current = spectatingNow;
      setIsSpectator(spectatingNow);
      if (!spectatingNow) stopReadyBellRepeatRef.current();
      else {
        // Spectating does not send readyCheck cancel. Leave the missed-ready bell alone.
        setReadyCheckInfo({ active: false, readyPlayers: {}, endTime: 0 });
      }
    });

    socket.on("omniscientSpectator", () => {
      setIsOmniscientSpectator(true);
    });

    socket.on("left", (data) => {
      isSpectatorRef.current = false;
      stopReadyBellRepeatRef.current();
      if (endSessionFromServer()) {
        siteInfo.hideAllAlerts();
        // The server says why it removed us (e.g. a missed ready check).
        if (data && typeof data.reason === "string") {
          siteInfo.showAlert(data.reason, "warning", true);
        }
      }
    });

    socket.on("error", (error) => {
      setLeave(true);
      errorAlert(error);
    });

    socket.on("takeSeatFailed", (message) => {
      if (isCompetitiveAccountRequired(message)) {
        setSeatConversion({ kind: "login", message });
      } else if (isGuestLimitMessage(message)) {
        setSeatConversion({ kind: "signup" });
      } else {
        errorAlert(message);
      }
    });

    socket.on("spectateFailed", (message) => {
      errorAlert(message);
    });

    socket.on("dev", () => {
      setDev(true);
    });

    socket.on("readyCheck init", (data) => {
      if (readyCheckInitSupersededBySpectator(socket, data)) return;
      stopReadyBellRepeatRef.current();
      const readyMap = {};
      if (data.readyPlayers) data.readyPlayers.forEach((id) => (readyMap[id] = true));
      setReadyCheckInfo({
        active: true,
        readyPlayers: readyMap,
        endTime: data.endTime,
        timeLeft: data.timeLeft,
      });
      playAudio("urgent");
      setPingInfo({
        msg: `⚠ Ready Check!`,
        timestamp: new Date().getTime(),
      });
    });

    socket.on("readyCheck cancel", () => {
      stopReadyBellRepeatRef.current();
      setReadyCheckInfo({ active: false, readyPlayers: {}, endTime: 0 });
    });

    socket.on("readyCheck success", () => {
      stopReadyBellRepeatRef.current();
      setReadyCheckInfo({ active: false, readyPlayers: {}, endTime: 0 });
    });

    socket.on("readyCheck failed", () => {
      setReadyCheckInfo({ active: false, readyPlayers: {}, endTime: 0 });
      startReadyBellRepeatRef.current();
    });

    socket.on("readyCheck update", (data) => {
      setReadyCheckInfo((prev) => ({
        ...prev,
        readyPlayers: { ...prev.readyPlayers, [data.playerId]: true },
      }));
      playAudio("readyCheck");
    });

    socket.on("audio", (audioName) => {
      if (typeof audioName === "string" && audioName.length > 0) {
        playAudio(audioName);
      }
    });
    }, { replay });
  }, [
    connected,
    user.loaded,
    user.loggedIn,
    sportsmanshipModal.open,
    sessionIdentityValid,
    leave,
    finished,
    review,
    signupRedirect,
    gameProblem,
  ]);

  function settingIsTrue(value) {
    return value === true || value === "true";
  }

  function connectToGame(isSpectating) {
    const request = connectionRequests.current.begin();
    const started = isSpectating &&
      props.takeSpectatorEntry?.(gameId, user.id, request.signal);
    const response = started ||
      gameConnect(gameId, isSpectating, {
        signal: request.signal,
        bot: joinOptionsRef.current.isBot,
      });
    response
      .then((res) => {
        if (!request.isCurrent()) return;
        // React 17 doesn't batch promise callbacks. Publish the complete
        // connection together so the socket effect sees one consistent set.
        unstable_batchedUpdates(() => {
          setGameType(res.data.type);
          setPort(res.data.port);
          setToken(res.data.token || false);
          setHostId(res.data.hostId);
        });
      })
      .catch((e) => {
        if (!request.isCurrent()) return;
        if (isGuestLimitError(e)) {
          setSignupRedirect(`/game/${gameId}`);
          user.refreshUser();
          return;
        }
        const problem = classifyGameConnectError(e);
        if (problem.kind === "review") {
          setReview(true);
          return;
        }
        if (!loaded) {
          setGameProblem(problem);
          return;
        }
        setLeave(true);
        errorAlert(e);
      });
  }

  function getConnectionInfo() {
    const isSpectating = joinOptionsRef.current.spectate;

    if (isSpectating || sportsmanshipAcceptedRef.current) {
      connectToGame(isSpectating);
      return;
    }

    const request = connectionRequests.current.begin();
    axios
      .get(`/api/game/${gameId}/info`, { signal: request.signal })
      .then((res) => {
        if (!request.isCurrent()) return;
        const game = res.data;
        // /info returns a saved record (endTime, no live status) when the
        // worker has retired the game. Live postgame still needs its socket.
        if (game.endTime && !game.status) {
          setReview(true);
          return;
        }
        const ranked = !!game.settings?.ranked;
        const competitive = !!game.settings?.competitive;
        const alreadyInGame = user.inGame === gameId;
        const isHost = !!(user.id && game.hostId === user.id);
        const isOpenGame = game.status === "Open";

        if (
          isOpenGame &&
          !alreadyInGame &&
          !isHost &&
          (ranked || competitive)
        ) {
          const proceed = () => {
            if (!request.isCurrent()) return;
            const type = competitive ? "competitive" : "ranked";
            const hideSetting =
              type === "competitive"
                ? user.settings?.hideCompetitiveModal
                : user.settings?.hideRankedModal;
            if (!settingIsTrue(hideSetting)) {
              setSportsmanshipModal({ open: true, type });
            } else {
              connectToGame(isSpectating);
            }
          };
          // The lobby couldn't recommend the tutorial before guest creation.
          // Offer the same gate here, then continue this exact join on Skip.
          if (user.guest && ranked && !competitive && !joinOptionsRef.current.isBot && tutorialGate.offer()) {
            continueRankedJoin.current = proceed;
          } else {
            proceed();
          }
          return;
        }

        connectToGame(isSpectating);
      })
      .catch(() => {
        if (!request.isCurrent()) return;
        // Finished / missing games fall through to connect (review path)
        connectToGame(isSpectating);
      });
  }

  function onSportsmanshipAccept(doNotShowAgain) {
    const type = sportsmanshipModal.type;
    sportsmanshipAcceptedRef.current = true;
    setSportsmanshipModal({ open: false, type });

    if (doNotShowAgain) {
      const prop =
        type === "competitive"
          ? "hideCompetitiveModal"
          : "hideRankedModal";

      axios
        .post("/api/user/settings/update", { prop, value: true })
        .then(() => {
          user.updateSetting(prop, true);
        })
        .catch(() => {});
    }
  }

  function onSportsmanshipCancel() {
    setSportsmanshipModal({ open: false, type: sportsmanshipModal.type });
    setLeave(true);
  }

  const onMessageReply = useCallback((message, deliveryMeetingId) => {
    if (!canReplyTo(message, { review })) return;
    const current = historyRef.current;
    const meetingId = deliveryMeetingId || getCurrentSpeechTarget(current, isSpectator).meetingId;
    if (!meetingId) return;
    if (stateViewing !== current.currentState) updateStateViewing({ type: "current" });
    setSelectedPanel("chat");
    setReplyTarget({
      ...makeReplyTarget(message, findMessageState(current, message, stateViewing)),
      deliveryMeetingId: meetingId,
      currentState: current.currentState,
    });
    document.getElementById("speechInput")?.focus();
  }, [review, stateViewing, isSpectator, updateStateViewing]);
  // Pinned rows show a stored copy while the current state is on screen, so
  // the quote has to find the state the original was sent in.
  const onMessageQuote = useCallback((message, deliveryMeetingId) => {
    const current = historyRef.current;
    const quoteMeetingId = deliveryMeetingId || getCurrentSpeechTarget(current, isSpectator).meetingId;
    if (!quoteMeetingId) return;
    const quote = buildQuotePayload(message, {
      review,
      toMeetingId: quoteMeetingId,
      history: current,
      stateViewing,
    });
    if (quote) socket.send("quote", quote);
  }, [review, socket, isSpectator, stateViewing]);

  function getSetupGameSetting(gameSetting) {
    if (setup && setup.gameSettings && gameSetting in setup.gameSettings) {
      return setup.gameSettings[gameSetting];
    }

    return null;
  }

  function cancelGuestPrompt() {
    setGuestPromptOpen(false);
    setLeave(true);
  }

  function openGameSignIn() {
    signInFromGameRef.current = true;
    setSignInOpen(true);
  }

  function signInFromGuestPrompt() {
    setGuestPromptOpen(false);
    openGameSignIn();
  }

  // Stay on the game URL until the reload above; redirecting would lose it.
  if (!sessionIdentityValid && reopeningSession) return null;
  if (leave || !sessionIdentityValid) return props.onLeave ? null : <Navigate to="/play" />;

  if (signupRedirect) {
    return locationGameId === gameId ? (
      <ViewNavigate to={welcomeUrlFor(signupRedirect, { signup: true })} replace />
    ) : null;
  }

  const closeSignInDialog = () => {
    setSignInOpen(false);
    if (!user.loggedIn && user.guestSignupsEnabled !== false) {
      setGuestPromptOpen(true);
    }
  };
  const signInDialog = active && signInOpen && (
    <React.Suspense fallback={null}>
      <GameSignIn
        asDialog
        open
        onClose={closeSignInDialog}
      />
    </React.Suspense>
  );

  // Sign-in from the guest prompt stays on the invite/game URL and reloads as
  // the authenticated account once login completes.
  if (active && signInOpen && !needsSignIn) {
    return (
      <div className="game">
        {signInDialog}
      </div>
    );
  }

  if (reviewProblem) {
    const problem = reviewProblemContent[reviewProblem];
    return (
      <GameStatusScreen
        problem={problem}
        onSignIn={openGameSignIn}
        onRetry={() => {
          setReviewProblem(null);
          setReviewAttempt((attempt) => attempt + 1);
        }}
        onBrowse={() => navigate("/play")}
      >
        {signInDialog}
      </GameStatusScreen>
    );
  }
  if (gameProblem) {
    const content = gameProblemContent[gameProblem.kind] || gameProblemContent.forbidden;
    const problem = gameProblem.message
      ? { ...content, message: gameProblem.message }
      : content;
    return (
      <GameStatusScreen
        problem={problem}
        onSignIn={openGameSignIn}
        onRetry={() => setGameProblem(null)}
        onBrowse={() => navigate("/play")}
      >
        {signInDialog}
      </GameStatusScreen>
    );
  }
  if (active && guestPromptOpen && !user.loggedIn) {
    return (
      <div
        className="game"
        style={{ overflowY: "auto", alignItems: "center", paddingBottom: 24 }}
      >
        <GuestNamePicker
          onJoined={() => setGuestPromptOpen(false)}
          onCancel={cancelGuestPrompt}
          onSignIn={signInFromGuestPrompt}
        />
      </div>
    );
  }
  if (!loaded || stateViewing == null)
    return (
      <div className="game">
        <SportsmanshipJoinModal
          open={active && sportsmanshipModal.open}
          type={sportsmanshipModal.type}
          onAccept={onSportsmanshipAccept}
          onCancel={onSportsmanshipCancel}
        />
        {active && tutorialGate.dialog}
        {!sportsmanshipModal.open && !tutorialGate.open && <Loading />}
      </div>
    );
  else {
    const gameContext = {
      gameId: gameId,
      onMessageReport: canReportMessages ? onMessageReport : undefined,
      messageLink,
      active: active,
      socket: socket,
      review: review,
      gameType: gameType,
      setup: setup,
      getSetupGameSetting: getSetupGameSetting,
      startTime: startTime,
      history: history,
      updateHistory: updateHistory,
      unresolvedActionCount: unresolvedActionCount,
      stateViewing: stateViewing,
      updateStateViewing: updateStateViewing,
      self: self,
      isSpectator: isSpectator,
      isOmniscientSpectator: isOmniscientSpectator,
      isParticipant: isParticipant,
      players: players,
      updatePlayers: updatePlayers,
      options: options,
      isTutorial: tutorialGameId === gameId,
      spectatorCount: spectatorCount,
      lastWill: lastWill,
      emojis: emojis,
      setLeave: setLeave,
      onLeaveGameClick: onLeaveGameClick,
      leaveGame: leaveGame,
      finished: finished,
      settings: settings,
      selectedPanel: selectedPanel,
      setSelectedPanel: setSelectedPanel,
      updateSettings: updateSettings,
      speechFilters: speechFilters,
      setSpeechFilters: setSpeechFilters,
      speechFilterOpen,
      setSpeechFilterOpen,
      speechSearchStatus,
      setSpeechSearchStatus,
      speechSearchStepRef,
      isolationEnabled,
      setIsolationEnabled,
      isolatedPlayers,
      togglePlayerIsolation,
      rolePredictions: persistentGameData.rolePredictions,
      toggleRolePrediction,
      pinnedMessages: persistentGameData.pinnedMessages,
      onPinMessage: onPinMessage,
      isMessagePinned: isMessagePinned,
      onMessageQuote: onMessageQuote,
      onMessageReply: onMessageReply,
      replyTarget: replyTarget,
      setReplyTarget: setReplyTarget,
      loadAudioFiles: loadAudioFiles,
      playAudio: playAudio,
      stopAudio: stopAudio,
      stopAudios: stopAudios,
      noLeaveRef,
      rehostInvite: rehostInvite,
      onJoinRehostClick: onJoinRehostClick,
      onRehostClick: onRehostClick,
      rehostPending: rehostPending,
      rehostInviteSlots: rehostInviteSlots,
      setRehostInviteSlots: setRehostInviteSlots,
      dev: dev,
      hostId: hostId,
      spectators: spectators,
      setSpectators: setSpectators,
      readyCheckInfo: readyCheckInfo,
      kudos: review ? null : kudos,
      overGameWarning: props.overGameWarning,
    };

    const isUrgent = voteKickUrgency || (readyCheckInfo.active && !readyCheckInfo.readyPlayers[self]);

    return (
      <GameContext.Provider value={gameContext}>
        <IsPhoneDeviceContext.Provider value={isPhoneDevice}>
        <ChangeHeadPing title={pingInfo?.msg} timestamp={pingInfo?.timestamp} />
        <Stack
          direction="column"
          sx={{
            height: "100%",
          }}
        >
          <Box
            className="game no-highlight"
            sx={{
              backgroundColor: "background.paper",
            }}
          >
            <FirstGameModal
              showModal={active && showFirstGameModal}
              setShowModal={setShowFirstGameModal}
            />
            <RosterTypingProvider>
              {gameType === "Mafia" && <MafiaGame />}
              {gameType === "Jotto" && <JottoGame />}
              {gameType === "Acrotopia" && <AcrotopiaGame />}
              {gameType === "Secret Dictator" && <SecretDictatorGame />}
              {gameType === "Wacky Words" && <WackyWordsGame />}
              {gameType === "Draw It" && <DrawItGame />}
              {gameType === "Liars Dice" && <LiarsDiceGame />}
              {gameType === "Texas Hold Em" && <TexasHoldEmGame />}
              {gameType === "Cheat" && <CheatGame />}
              {gameType === "Ratscrew" && <RatscrewGame />}
              {gameType === "Battlesnakes" && <BattlesnakesGame />}
              {(gameType === "Dice Wars" || gameType === "DiceWars") && (
                <DiceWarsGame />
              )}
              {gameType === "Connect Four" && <ConnectFourGame />}
              {gameType === "Spot It" && <SpotItGame />}
              {gameType === "Battleship" && <BattleshipGame />}
              {gameType === "Chess" && <ChessGame />}
              {gameType === "Bounce" && <BounceGame />}
            </RosterTypingProvider>
          </Box>
        </Stack>
        <UrgencyOverlay hidden={!isUrgent} />
        {active && !review && history.currentState == -1 && (
          <PushNotificationPrompt socket={socket} />
        )}
        <ReadyCheckDialog
          open={readyCheckInfo.active && !readyCheckInfo.readyPlayers[self]}
          endTime={readyCheckInfo.endTime}
          timeLeft={readyCheckInfo.timeLeft}
          onReady={onReadyCheckVerify}
          onLeave={leaveGame}
          onSpectate={
            canSpectateFromReadyCheck ? onReadyCheckSpectate : undefined
          }
        />
        <LeaveGameDialog
          open={active && leaveDialogOpen}
          onClose={() => setLeaveDialogOpen(false)}
          onConfirm={leaveGame}
          isParticipationRequired={(() => {
            const currentStateInfo = history.states[history.currentState];
            const isAlive =
              !!self && currentStateInfo && !currentStateInfo.dead?.[self];
            return isAlive || !!options.graveyardParticipation;
          })()}
          lockSeconds={
            (!options.ranked && !options.competitive) || dev ? 2 : 10
          }
          isPenaltyEnforced={!!(options.ranked || options.competitive)}
        />
        {(gameType === "Mafia" || gameType === "Secret Dictator") && (
          <RoleRevealModal
            open={active && roleRevealModalOpen}
            onClose={() => setRoleRevealModalOpen(false)}
            roleData={roleRevealData}
            gameType={gameType}
          />
        )}
        <ReportDialog
          open={active && messageReport !== null}
          sessionOpen={messageReport !== null}
          onClose={() => setMessageReport(null)}
          prefilledArgs={messageReport || {}}
        />
        <Dialog open={active && seatConversion?.kind === "login"} onClose={() => setSeatConversion(null)}>
          <DialogTitle>Sign in to take a seat</DialogTitle>
          <DialogContent>{seatConversion?.message}</DialogContent>
          <DialogActions>
            <Button onClick={() => setSeatConversion(null)}>Not now</Button>
            <Button component={Link} to={welcomeUrlFor(`/game/${gameId}`, { login: true })}
              onClick={() => setSeatConversion(null)} variant="contained">
              Sign in
            </Button>
          </DialogActions>
        </Dialog>
        <GuestLimitDialog
          open={active && (guestLimitPromptOpen || seatConversion?.kind === "signup")}
          onClose={() => {
            setGuestLimitPromptOpen(false);
            setSeatConversion(null);
          }}
          redirectTo={`/game/${gameId}`}
        />
        </IsPhoneDeviceContext.Provider>
      </GameContext.Provider>
    );
  }
}

/**
 * The postgame rehost box, shown once the game is over.
 *  - Before anyone rehosts: a "Rehost?" button for every player. The first to
 *    click becomes host of a new lobby with this game's settings (the server
 *    lets only one click create it; later clicks join that lobby).
 *  - After someone rehosts (pushed live via the "rehosted" event): the new
 *    game's setup card and "Leave & Join New Game", for players and
 *    spectators alike. Spectators can join a rehost but not start one.
 *
 * It is rendered inline in exactly one place per layout. Candidates register
 * with a priority and the best one wins:
 *   0 - the main action list (Mafia etc.: right under the kudos vote)
 *   1 - a filtered action list (games whose action list only holds kicks)
 *   2 - the bottom of the player list (games without an action list)
 */
function RehostInvite({ priority = 0 }) {
  const game = useContext(GameContext);
  const invite = game.rehostInvite;
  const { rehostInviteSlots, setRehostInviteSlots } = game;
  const slotId = useRef(null);

  if (slotId.current === null) slotId.current = ++rehostInviteSlotCounter;

  useEffect(() => {
    if (!setRehostInviteSlots) return;

    const slot = { id: slotId.current, priority };
    setRehostInviteSlots((slots) => [...slots, slot]);
    return () =>
      setRehostInviteSlots((slots) => slots.filter((s) => s.id !== slot.id));
  }, [priority, setRehostInviteSlots]);

  if (game.review) return null;

  const gameOver =
    game.finished || (game.history && game.history.currentState === -2);
  const canRehost = !invite && gameOver && game.isParticipant && !!game.setup;
  if (!invite && !canRehost) return null;

  const best = (rehostInviteSlots || []).reduce(
    (a, b) =>
      !a || b.priority < a.priority || (b.priority === a.priority && b.id < a.id)
        ? b
        : a,
    null
  );
  if (!best || best.id !== slotId.current) return null;

  const setup = (invite && invite.setup) || game.setup;

  return (
    <Stack
      spacing={1}
      data-testid="rehost-invite"
      sx={{ p: 1, mt: 1, minWidth: 0, border: 2, borderColor: "primary.main", borderRadius: 1 }}
    >
      {setup && (
        <Box sx={{ minWidth: 0 }}>
          <Setup setup={setup} />
        </Box>
      )}
      {invite ? (
        <Button
          variant="contained"
          color="primary"
          size="large"
          fullWidth
          data-testid="rehost-join"
          onClick={game.onJoinRehostClick}
          startIcon={<i className="fas fa-sign-in-alt" />}
          sx={{ minHeight: 48, fontWeight: 700 }}
        >
          Leave & Join New Game
        </Button>
      ) : (
        <Button
          variant="contained"
          color="primary"
          size="large"
          fullWidth
          data-testid="rehost-start"
          disabled={game.rehostPending}
          onClick={game.onRehostClick}
          startIcon={<i className="fas fa-redo" />}
          sx={{ minHeight: 48, fontWeight: 700 }}
        >
          Rehost?
        </Button>
      )}
      <Typography variant="caption" sx={{ opacity: 0.7, textAlign: "center" }}>
        {invite
          ? invite.hostName
            ? `Rehosted by ${invite.hostName}`
            : "This game was rehosted"
          : "Same setup and settings. The first to click hosts the new lobby."}
      </Typography>
    </Stack>
  );
}

let rehostInviteSlotCounter = 0;

// options.replay (default true): also deliver the events this socket already
// received before the listeners subscribed. Pass { replay: false } for
// listeners that only play sounds, so a component that remounts mid-game does
// not replay old bells, gunshots and music.
export function useSocketListeners(listeners, socket, options) {
  const replay = !options || options.replay !== false;
  useEffect(() => {
    return subscribeSocketListeners(socket, listeners, { replay });
  }, [socket]);
}

export function TopBar({ forceShow = false, inInfoTab = false } = {}) {
  const game = useContext(GameContext);
  const { singleState } = useContext(GameTypeContext);

  const theme = useTheme();
  const isPhoneDevice = useIsPhoneDevice();
  // The mobile layout is the phone's top bar and, inside MobileLayout, the
  // setup details at the top of the Info tab. inInfoTab pins it to the mobile
  // layout, so the first render does not take the desktop branch while the
  // media query is still resolving.
  const isPhoneLayout = isPhoneDevice || inInfoTab;
  const gameId = game.gameId;
  const errorAlert = useErrorAlert();
  const siteInfo = useContext(SiteInfoContext);

  function onTestClick() {
    for (let i = 0; i < game.setup.total - 1; i++)
      window.open(window.location + "?bot");
  }

  function onArchiveGameClick() {
    axios
      .post(`/api/game/${gameId}/archive`)
      .then((res) => {
        siteInfo.showAlert(res.data, "success");
      })
      .catch((e) => {
        errorAlert(e);
      });
  }

  if (isPhoneLayout && !forceShow && !inInfoTab) {
    // On a phone the setup details are the top of the Info tab, which
    // MobileLayout renders (inInfoTab). forceShow is the copy for games that
    // hide that tab and show the details on the Menu panel instead.
    return <></>;
  }

  // A one-phase game (pregame, a single-round game, or a finished single-state
  // game) has nothing to switch between, so the strip is left out entirely and
  // the rest of the bar keeps its normal width.
  const stateCount = Object.keys(game.history.states || {}).length;
  const showStateSwitcher = !singleState && stateCount > 1;

  const logo = (
    <Stack direction="row" sx={{
      // With a history strip beside it, the wordmark is a fixed-size image and
      // growing would only take width the strip can use.
      flex: isPhoneLayout
        ? "1"
        : showStateSwitcher
        ? "0 0 auto"
        : "1 1 14rem",
      alignItems: "center",
    }}>
      <SiteLogo />
    </Stack>
  );

  const stateSwitcher = (
    <Stack direction="column" spacing={1} sx={{
      alignItems: "stretch",
      justifyContent: "center",
      flex: isPhoneLayout || !showStateSwitcher ? "none" : "1 1 0",
      // Keep a usable strip when a large setup wants most of the bar.
      minWidth: isPhoneLayout || !showStateSwitcher ? 0 : 320,
    }}>
      {showStateSwitcher && (
        <Paper sx={{ minWidth: 0 }}>
          <StateSwitcher />
        </Paper>
      )}
    </Stack>
  );

  const setup = game.setup ? (
    <Setup
      setup={game.setup}
      backgroundColor={getSetupBackgroundColor(
        game.options,
        false,
        theme.palette.mode === "light"
      )}
      // The setup takes the width its roles need instead of stretching across
      // whatever the strip (or an empty bar) leaves, capped near the width the
      // old top bar gave it so a large setup cannot crowd out the strip.
      fitContent={!isPhoneLayout}
      maxWidth={!isPhoneLayout ? "32rem" : undefined}
    />
  ) : (
    <></>
  );

  const buttonGroup = (
    <ButtonGroup
      variant="contained"
      sx={{
        alignSelf: "stretch",
        backgroundColor: theme.palette.secondary.main,
        borderRadius: 1,
      }}
    >
      {game.review && (
        <Tooltip title="Archive">
          <IconButton size="large" aria-label="Archive" onClick={onArchiveGameClick}>
            <UiIcon
              name="archive"
              sx={{ color: theme.palette.getContrastText(theme.palette.secondary.main) }}
            />
          </IconButton>
        </Tooltip>
      )}

      {game.dev && game.history.currentState == -1 && (
        <Tooltip title="Fill">
          <IconButton size="large" aria-label="Fill" onClick={onTestClick}>
            <UiIcon
              name="robot"
              sx={{ color: theme.palette.getContrastText(theme.palette.secondary.main) }}
            />
          </IconButton>
        </Tooltip>
      )}

      {!isPhoneLayout && canUsePregameSetupActions(game) && (
        <PregameSetupActions iconOnly />
      )}

      {!isPhoneLayout && (
        <Button
          onClick={game.onLeaveGameClick}
          startIcon={<UiIcon name="logout" size={20} />}
        >
          Leave
        </Button>
      )}
    </ButtonGroup>
  );

  if (!isPhoneLayout) {
    // DESKTOP ================================================================
    return (
      <Stack
        direction="row"
        spacing={1}
        useFlexGap
        sx={{
          px: 1,
          pb: 1,
          // Everything on the row can shrink to fit, so wrapping would only
          // push the setup box onto its own line.
          flexWrap: "nowrap",
          alignItems: "center",
        }}
      >
        {logo}
        {stateSwitcher}
        <Stack
          direction="row"
          spacing={1}
          key="miscWrapper"
          ref={game.scrollDownTriggerRef}
          sx={{
            alignItems: "center",
            // The setup keeps its content width; the strip (or the logo, when
            // there is no strip) takes the remaining room.
            flex: "0 1 auto",
            minWidth: "0px",
          }}
        >
          {setup}
          {buttonGroup}
        </Stack>
      </Stack>
    );
  } else {
    // MOBILE ================================================================
    // In the Info tab the details sit in the tab's own scroll page (inInfoTab),
    // so they keep their natural height. On the Menu panel (forceShow) there
    // is no outer scroller, so this box scrolls on its own.
    return (
      <Stack
        direction="column"
        spacing={1}
        sx={
          inInfoTab
            ? { p: 1, flexShrink: 0 }
            : { p: 1, flex: "1 1", overflowY: "scroll" }
        }
      >
        <Stack direction="row" spacing={1}>
          {logo}
          {buttonGroup}
        </Stack>
        <Typography variant="h3">
          {game.setup?.name}
        </Typography>
        <SetupInfo
          setup={game.setup}
          gameTypeOptions={game.options?.gameTypeOptions}
        />
        <PregameSetupActions sx={{ p: 0 }} />
      </Stack>
    );
  }
}

function UnresolvedActionCount({ children }) {
  const game = useContext(GameContext);

  const { isParticipant, unresolvedActionCount } = game;

  const hideBadge = !isParticipant || unresolvedActionCount === 0;

  return (
    <Badge
      badgeContent={unresolvedActionCount}
      color="primary"
      invisible={hideBadge}
      sx={{
        "& .MuiBadge-badge": {
          transform: "scale(1) translate(100%, -50%)",
        },
      }}
    >
      {children}
    </Badge>
  );
}

function MobileMenu() {
  const game = useContext(GameContext);

  const menuContent = (
    <Stack
      direction="column"
      sx={{
        flex: "1",
        p: 1,
        paddingBottom: 0,
      }}
    >
      <SettingsForm onLeave={game.onLeaveGameClick} />
    </Stack>
  );

  return <SideMenu scrollable title="Settings" content={menuContent} />;
}

function gameRootFor(element) {
  return element.closest(".game");
}

export function MobileLayout({
  outerLeftNavigationProps = {
    label: "Players",
    value: "players",
    icon: <i className="fas fa-user" />,
  },
  outerLeftContent = <PlayerList />,
  centerContent = <TextMeetingLayout />,
  innerRightNavigationProps = {
    label: "Actions",
    value: "actions",
    icon: (
      <UnresolvedActionCount>
        <i className="fas fa-bolt" />
      </UnresolvedActionCount>
    ),
  },
  innerRightContent = <ActionList />,
  additionalInfoContent = <></>,
  hideInfoTab = false,
}) {
  const game = useContext(GameContext);
  const isPhoneDevice = useIsPhoneDevice();
  const tabBarRef = useRef(null);
  usePublishedHeight(tabBarRef, "--game-tab-bar-height", gameRootFor, isPhoneDevice);

  if (!isPhoneDevice) {
    // Mobile only
    return <></>;
  }

  const { selectedPanel, setSelectedPanel } = game;

  function onBottomNavigationChange(event, newValue) {
    if (newValue === "leave") {
      game.onLeaveGameClick();
    } else {
      setSelectedPanel(newValue);
    }
  }

  return (
    <>
      <Stack
        data-tutorial-pad
        sx={{
          flex: "1",
          display:
            selectedPanel === outerLeftNavigationProps.value
              ? undefined
              : "none",
        }}
      >
        {outerLeftContent}
      </Stack>
      {!hideInfoTab && (
        <Box data-testid="game-info-tab" sx={mobileInfoTabSx(selectedPanel)}>
          {/* One scrolling page: the mobile top bar's setup details come
              first, the game's additional info (the guide list) sits below
              them in normal flow. The top bar only mounts while this tab is
              the one on screen, as it did when it sat above the tab. */}
          {selectedPanel === "info" && <TopBar inInfoTab />}
          {additionalInfoContent}
        </Box>
      )}
      <Stack
        sx={{
          flex: "1",
          display: selectedPanel === "chat" ? undefined : "none",
        }}
      >
        {centerContent}
      </Stack>
      <Stack
        data-tutorial-pad
        sx={{
          flex: "1",
          display:
            selectedPanel === innerRightNavigationProps.value
              ? undefined
              : "none",
        }}
      >
        {innerRightContent}
      </Stack>
      <Stack
        sx={{
          flex: "1",
          display: selectedPanel === "menu" ? undefined : "none",
        }}
      >
        {/* Games that hide the Info tab still show setup details on Menu */}
        {hideInfoTab && <TopBar forceShow />}
        <MobileMenu />
      </Stack>
      {game.overGameWarning}
      <Paper ref={tabBarRef} elevation={3}>
        <Divider orientation="horizontal" />
        <BottomNavigation
          showLabels
          value={selectedPanel}
          onChange={onBottomNavigationChange}
          sx={{
            "& > .MuiBottomNavigationAction-root": {
              minWidth: "unset",
              flex: 1,
            },
          }}
        >
          <BottomNavigationAction
            {...outerLeftNavigationProps}
            data-tutorial={`${outerLeftNavigationProps.value}-tab`}
          />
          {!hideInfoTab && (
            <BottomNavigationAction
              label="Info"
              value="info"
              icon={<i className="fas fa-info" />}
            />
          )}
          <BottomNavigationAction
            label="Chat"
            value="chat"
            icon={<i className="fas fa-comments" />}
            data-tutorial="chat-tab"
          />
          <BottomNavigationAction
            {...innerRightNavigationProps}
            data-tutorial={`${innerRightNavigationProps.value}-tab`}
          />
          <BottomNavigationAction
            label="Menu"
            value="menu"
            icon={<i className="fas fa-bars" />}
          />
        </BottomNavigation>
      </Paper>
    </>
  );
}

export function ThreePanelLayout({
  leftPanelContent,
  centerPanelContent,
  rightPanelContent,
  className,
}) {
  const isPhoneDevice = useIsPhoneDevice();

  if (isPhoneDevice) {
    // Desktop only
    return <></>;
  }

  return (
    <Stack
      className={`main${className ? ` ${className}` : ""}`}
      direction="row"
      sx={{ gap: 2 }}
    >
      <div className="left-panel panel with-radial-gradient">
        {leftPanelContent}
      </div>
      <div className="center-panel panel with-radial-gradient">
        {centerPanelContent}
      </div>
      <div
        className="right-panel panel with-radial-gradient"
        data-tutorial="actions-panel"
      >
        {rightPanelContent}
      </div>
    </Stack>
  );
}

// Spectator chat has no tab of its own: it is shown inline in the selected
// chat (see shared/spectatorChat.js).
function getSpeechMeetings(meetings) {
  return Object.values(meetings || {}).filter(
    (meeting) => meeting.speech && !isSpectatorChatMeeting(meeting)
  );
}

function getDefaultSpeechMeetingId(speechMeetings) {
  return speechMeetings[0]?.id;
}

function getCurrentSpeechTarget(history, isSpectator) {
  const state = history.states[history.currentState];
  const meetings = state?.meetings;
  const tab = state?.selTab || getDefaultSpeechMeetingId(getSpeechMeetings(meetings));
  return pickSpeechTarget({
    activeMeeting: meetings?.[tab],
    spectatorMeeting: findSpectatorChatMeeting(meetings, isSpectator),
    isPregame: history.currentState === -1,
  });
}

const EMPTY_CHAT_STATE = { meetings: {}, alerts: [], obituaries: {} };

// Pregame seat actions ("Join open seat" and "Spectate") which sits
// above the chat box on mobile and sits in the player list on desktop
export function PregameSeatActions() {
  const isPhoneDevice = useIsPhoneDevice();
  const { review, history, isSpectator, socket, options } =
    useContext(GameContext);
  const action = pregameSeatAction({ review, history, isSpectator, options });
  if (!action) return null;
  const showJoin = action === "join";

  const sx = isPhoneDevice ? {
      display: "flex",
      flexShrink: 0,
      width: "100%",
      boxSizing: "border-box",
      px: 1.25,
      py: 0.5,
      py: 0.5,
  } : {
      display: "flex",
      flexShrink: 0,
      boxSizing: "border-box",
      px: 1.25,
      py: 0.5,
      py: 0.5,
  };

  return (
    <Box
      sx={sx}
    >
    {showJoin ? (
      <Button
        variant="contained"
        fullWidth={true}
        size={"small"}
        onClick={() => {
          if (socket && socket.on) socket.send("takeSeat");
        }}
      >
      Join open seat
      </Button>
    ) : (
      <Button
        variant="outlined"
        fullWidth={true}
        size={"small"}
        onClick={() => {
          if (socket && socket.on) socket.send("spectate");
        }}
      >
      Spectate
      </Button>
    )}
    </Box>
  );
}

// When seatActions is false, the join spectators/players button is hidden on mobile.
// This is needed because some minigames show the chat in the board panel
// during pregame, so without setting seatActions to false, the button
// would appear twice.
export function TextMeetingLayout({ seatActions = true } = {}) {
  const game = useContext(GameContext);
  const isPhoneDevice = useIsPhoneDevice();
  const { singleState } = useContext(GameTypeContext);
  const { isolationEnabled, isolatedPlayers, isSpectator } = game;
  const {
    history,
    players,
    stateViewing,
    updateHistory,
    settings,
    review,
    speechFilters: filters,
    spectators,
  } = game;
  // Explicit fixture overrides win; partial legacy contexts retain the full DOM.
  const windowed = typeof game.transcriptWindowing === "boolean"
    ? game.transcriptWindowing
    : settings.virtualizeTranscript === true;

  const stateInfo = history.states[stateViewing];
  const meetings = stateInfo ? stateInfo.meetings : EMPTY_CHAT_STATE.meetings;
  const alerts = stateInfo ? stateInfo.alerts : EMPTY_CHAT_STATE.alerts;
  const obituaries = stateInfo ? stateInfo.obituaries : EMPTY_CHAT_STATE.obituaries;
  const winners = stateInfo ? stateInfo.winners : null;
  const selTab = stateInfo && stateInfo.selTab;

  const reviewSpectatorHistory = review ? history.spectatorHistory : undefined;
  const reviewSpectatorMessages = useMemo(() => {
    if (!reviewSpectatorHistory) return [];
    return Object.entries(reviewSpectatorHistory)
      .flatMap(([state, meetings]) =>
        Object.values(meetings).flatMap((meeting) =>
          mergeSpectatorChat([], meeting).map((message) => ({
            ...message,
            transcriptState: state,
          }))
        )
      )
      .sort((a, b) => a.time - b.time);
  }, [reviewSpectatorHistory]);
  // Share lookup data with the existing quote/reply renderer, without adding
  // spectator meetings to the phase tabs or the normal combined transcript.
  const quoteHistory = useMemo(() => {
    if (!reviewSpectatorHistory) return history;
    const states = { ...history.states };
    for (const [state, meetings] of Object.entries(reviewSpectatorHistory)) {
      const original = states[state];
      if (original) {
        states[state] = { ...original, meetings: { ...original.meetings, ...meetings } };
      }
    }
    return { ...history, states };
  }, [history, reviewSpectatorHistory]);
  const [viewSpectatorChat, setViewSpectatorChat] = useState(false);
  const showingSpectatorChat = viewSpectatorChat && reviewSpectatorMessages.length > 0;
  const [speechInput, setSpeechInput] = useState("");
  const [autoScroll, setAutoScrollState] = useState(true);
  const [mouseMoved, setMouseMoved] = useState(false);
  const speechDisplayRef = useRef();
  const lastSpeechScrollTop = useRef(0);
  const autoScrollRef = useRef(true);
  const autoScrollFrame = useRef(null);
  const hasMouse = useMediaQuery("(pointer:fine)");
  const [quoteJump, setQuoteJump] = useState(null);
  const quoteJumpRef = useRef(null);
  const onQuoteJump = useCallback((quote) => {
    const sourceState = quoteHistory.states[quote.fromState];
    const sourceMeeting = sourceState?.meetings?.[quote.fromMeetingId];
    const sourceMessage = sourceMeeting?.messages?.find(
      (entry) => entry.id === quote.messageId
    );
    // Only navigate history already delivered to this viewer. Never fetch or
    // infer a hidden meeting or an anonymous sender.
    if (!sourceMessage) {
      return;
    }
    const sourceTabs = getSpeechMeetings(sourceState.meetings);
    const sourceSpectatorChat = findSpectatorChatMeeting(sourceState.meetings, isSpectator);
    const sourceTab = sourceTabs.find((meeting) => meeting.id === quote.fromMeetingId);
    const spectatorSource = sourceSpectatorChat?.id === quote.fromMeetingId;
    const reviewSpectatorSource = Boolean(
      reviewSpectatorHistory?.[quote.fromState]?.[quote.fromMeetingId]
    );
    if (!singleState && !sourceTab && !spectatorSource && !reviewSpectatorSource) {
      return;
    }
    setViewSpectatorChat(reviewSpectatorSource);
    const target = {
      reviewSpectatorSource,
      state: String(quote.fromState),
      meeting: String(quote.fromMeetingId),
      message: String(quote.messageId),
      tab: sourceTab?.id ?? getDefaultSpeechMeetingId(sourceTabs),
    };
    quoteJumpRef.current = target;
    setQuoteJump(target);
    setAutoScroll(false);
    if (!singleState && !reviewSpectatorSource) {
      updateHistory({ type: "selTab", state: quote.fromState, meetingId: target.tab });
      game.updateStateViewing({ type: "set", stateNum: Number(quote.fromState) });
    }
  }, [quoteHistory, reviewSpectatorHistory, isSpectator, singleState, updateHistory, game.updateStateViewing]);

  // Open a linked message the way a quote does. The timer lets the game page
  // choose its first phase before this moves to the linked one. A message this
  // viewer was not sent leaves the page as it is.
  const { messageLink } = game;
  const openedMessageLink = useRef(null);
  useEffect(() => {
    if (!messageLink || stateViewing == null) return;
    if (openedMessageLink.current === messageLink.key) return;
    const source = findMessageById(quoteHistory, messageLink.id);
    if (!source) return;
    const timer = setTimeout(() => {
      openedMessageLink.current = messageLink.key;
      onQuoteJump(source);
    });
    return () => clearTimeout(timer);
  }, [messageLink, stateViewing, quoteHistory, onQuoteJump]);

  const speechMeetings = getSpeechMeetings(meetings);
  const spectatorChatMeeting = findSpectatorChatMeeting(meetings, isSpectator);

  function setAutoScroll(enabled) {
    autoScrollRef.current = enabled;
    if (enabled) {
      lastSpeechScrollTop.current = Math.round(
        speechDisplayRef.current?.scrollTop || 0
      );
    } else {
      cancelAnimationFrame(autoScrollFrame.current);
      autoScrollFrame.current = null;
    }
    setAutoScrollState(enabled);
  }

  function onTabChange(event, newValue) {
    setViewSpectatorChat(false);
    updateHistory({
      type: "selTab",
      state: stateViewing,
      meetingId: newValue,
    });
    setAutoScroll(true);
  }

  useEffect(() => {
    if (stateViewing == null || !speechMeetings.length) return;

    const visibleSpeechMeetings = getSpeechMeetings(meetings);
    const selTabMeeting = selTab ? meetings[selTab] : null;
    const selTabMissing =
      (selTab && !selTabMeeting) ||
      (selTabMeeting &&
        !visibleSpeechMeetings.some((meeting) => meeting.id === selTab));

    const defaultMeetingId = getDefaultSpeechMeetingId(speechMeetings);
    if ((!selTab || selTabMissing) && defaultMeetingId) {
      updateHistory({
        type: "selTab",
        state: stateViewing,
        meetingId: defaultMeetingId,
      });
    }
  }, [stateViewing, speechMeetings, selTab, meetings, isSpectator]);

  useEffect(() => {
    if (stateViewing === history.currentState && !quoteJumpRef.current) setAutoScroll(true);
    else setAutoScroll(false);
  }, [stateViewing]);

  useEffect(() => {
    function onMouseMove() {
      setMouseMoved(true);
      document.removeEventListener("mousemove", onMouseMove);
    }

    document.addEventListener("mousemove", onMouseMove);

    return () => document.removeEventListener("mousemove", onMouseMove);
  }, []);

  function doAutoScroll() {
    const container = speechDisplayRef.current;
    if (autoScrollRef.current && container) {
      cancelAnimationFrame(autoScrollFrame.current);
      autoScrollFrame.current = requestAnimationFrame(() => {
        autoScrollFrame.current = null;
        if (autoScrollRef.current) container.scrollTo(0, container.scrollHeight);
      });
    }
  }

  function onTabClick(tabId) {
    updateHistory({
      type: "selTab",
      state: stateViewing,
      meetingId: tabId,
    });

    setAutoScroll(true);
  }

  function onSpeechScroll() {
    var speech = speechDisplayRef.current;
    const scrollTop = Math.round(speech.scrollTop);
    const scrolledUp = scrollTop < lastSpeechScrollTop.current;
    lastSpeechScrollTop.current = scrollTop;

    if (hasMouse && !mouseMoved) {
      doAutoScroll();
      return;
    }

    if (
      Math.round(speech.scrollTop + speech.clientHeight) >=
      Math.round(speech.scrollHeight - 10)
    )
      setAutoScroll(true);
    // Use decreasing scrollTop as the signal to stop following. New rows or
    // growing content can land between a scroll to the bottom and its event.
    else if (scrolledUp) setAutoScroll(false);
    else doAutoScroll();
  }

  const tabs = speechMeetings.map((meeting) => {
    return (
      <div
        className={`tab ${selTab === meeting.id ? "sel" : ""}`}
        key={meeting.id}
        onClick={() => onTabClick(meeting.id)}
      >
        {meeting.name}
      </div>
    );
  });

  function shouldChainToPreviousMessage(message, previousMessage) {
    if (!previousMessage) {
      return false;
    }

    if (message.senderId === "server" || message.senderId === "anonymous") {
      return false;
    }

    if (Math.abs(message.time - previousMessage.time) > 30000) {
      return false;
    }

    if (message.replyTo) {
      return false;
    }

    if (message.senderId === previousMessage.senderId) {
      return true;
    } else {
      return false;
    }
  }

  const activeMeeting = selTab ? meetings[selTab] : null;

  // A spectator who cannot talk in the selected meeting talks in spectator
  // chat instead, which shows inline in the same stream.
  const speechTarget = pickSpeechTarget({
    activeMeeting,
    spectatorMeeting: spectatorChatMeeting,
    isPregame: history.currentState == -1,
  });
  const canSpeak =
    !showingSpectatorChat && !!speechTarget.meetingId && stateViewing === history.currentState;
  const referenceDestination = stateViewing === history.currentState
    ? speechTarget.meetingId
    : getCurrentSpeechTarget(history, isSpectator).meetingId;

  const messages = useMemo(() => {
    var messageData;
    if (showingSpectatorChat) {
      messageData = filterTranscriptMessages(
        reviewSpectatorMessages, players, spectators, filters, quoteHistory
      );
    } else if (singleState) {
      messageData = filterTranscriptMessages(
        getAllMessagesToDisplay(history),
        players,
        spectators,
        filters,
        quoteHistory
      );
    } else {
      messageData = getMessagesToDisplay(
        meetings,
        alerts,
        obituaries,
        winners,
        stateViewing,
        quoteHistory,
        selTab,
        players,
        settings,
        filters,
        spectators,
        spectatorChatMeeting
      );
    }

    var previousMessage = null;
    // A reply and the quote right above it are drawn as one row.
    return pairReplies(messageData).map(({ message, replyQuote, replyMerged }, i) => {
      const isNotServerMessage = message.senderId !== "server";
      const unfocusedMessage =
        isolationEnabled &&
        isNotServerMessage &&
        isolatedPlayers.size &&
        !isolatedPlayers.has(message.senderId);

      const chainToPrevious = shouldChainToPreviousMessage(
        message,
        previousMessage
      );
      previousMessage = message;

      const messageState = message.transcriptState ??
        (singleState ? message.fromState : stateViewing);
      return (
        <Message
          message={message}
          review={game.review}
          history={quoteHistory}
          players={players}
          self={game.self}
          isSpectator={game.isSpectator}
          spectators={spectators}
          stateViewing={
            singleState && !message.obituaries && !message.winners
              ? rowStateClass(stateViewing)
              : stateViewing
          }
          meetingState={messageState}
          sourceState={messageState}
          onQuoteJump={onQuoteJump}
          key={message.id || message.messageId + message.time || i}
          onMessageQuote={referenceDestination && game.onMessageQuote
            ? (message) => game.onMessageQuote(message, referenceDestination) : undefined}
          onMessageReply={referenceDestination && typeof game.onMessageReply === "function"
            ? (message) => game.onMessageReply(message, referenceDestination)
            : undefined}
          onPinMessage={game.onPinMessage}
          isMessagePinned={game.isMessagePinned}
          settings={settings}
          unfocusedMessage={unfocusedMessage}
          chainToPrevious={chainToPrevious}
          replyQuote={replyQuote}
          replyMerged={replyMerged}
        />
      );
    });
  }, [
    history,
    quoteHistory,
    reviewSpectatorMessages,
    showingSpectatorChat,
    meetings,
    alerts,
    obituaries,
    winners,
    selTab,
    stateViewing,
    singleState,
    players,
    spectators,
    settings,
    filters,
    spectatorChatMeeting,
    isolationEnabled,
    isolatedPlayers,
    game.review,
    game.onMessageQuote,
    onQuoteJump,
    game.onMessageReply,
    referenceDestination,
    game.onPinMessage,
    game.isMessagePinned,
    game.self,
    game.isSpectator,
  ]);

  useEffect(() => {
    if (!quoteJump || showingSpectatorChat !== quoteJump.reviewSpectatorSource) return;
    if (!showingSpectatorChat && !singleState &&
        (String(stateViewing) !== quoteJump.state || selTab !== quoteJump.tab)) return;
    setAutoScroll(false);
    const container = speechDisplayRef.current;
    const findRow = () => container && Array.from(
      container.querySelectorAll(".message[data-message-id]")
    ).find((element) =>
      element.dataset.messageId === quoteJump.message &&
      element.dataset.messageState === quoteJump.state &&
      element.dataset.messageMeeting === quoteJump.meeting
    );
    let frame;
    const deadline = performance.now() + 1500;
    // Delivered rows outside the virtual window are not missing history. Ask
    // the transcript to materialize the exact source, as reply references do.
    if (windowed && container && !findRow()) {
      container.dispatchEvent(new CustomEvent("transcript-jump", {
        detail: {
          messageId: quoteJump.message,
          state: quoteJump.state,
          meeting: quoteJump.meeting,
        },
      }));
    }
    const finish = () => {
      const row = findRow();
      if (!row && windowed && container && performance.now() < deadline) {
        frame = requestAnimationFrame(finish);
        return;
      }
      if (row) {
        row.scrollIntoView({ block: "center", behavior: "auto" });
        row.classList.remove("reply-jump-highlight");
        void row.offsetWidth;
        row.classList.add("reply-jump-highlight");
        setTimeout(() => row.classList.remove("reply-jump-highlight"), 1600);
      }
      quoteJumpRef.current = null;
      setQuoteJump(null);
    };
    finish();
    return () => cancelAnimationFrame(frame);
  }, [quoteJump, showingSpectatorChat, singleState, stateViewing, selTab, messages, windowed]);

  // Typing and unrelated game updates must not repeatedly measure the entire
  // transcript. Cancel pending work when the user scrolls away or changes tabs.
  useEffect(() => {
    if (!windowed) doAutoScroll();
    return () => {
      cancelAnimationFrame(autoScrollFrame.current);
      autoScrollFrame.current = null;
    };
  }, [messages, autoScroll, windowed]);

  // Keep the newest message in view when the transcript is resized, e.g. when
  // the on-screen keyboard opens and the game frame shrinks (which grows the
  // scrollable range and would otherwise leave a previously-at-bottom chat above
  // the bottom).
  useEffect(() => {
    const container = speechDisplayRef.current;
    if (windowed || !container || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (autoScrollRef.current) container.scrollTo(0, container.scrollHeight);
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, [autoScroll, windowed]);

  const newMessageCount = useNewMessageCount({
    messageCount: messages.length,
    enabled: !game.review && (singleState || stateViewing === history.currentState),
    autoScroll,
    transcriptKey: JSON.stringify([
      game.gameId,
      singleState,
      singleState ? null : stateViewing,
      singleState ? null : selTab,
      game.speechFilters?.from || "",
      game.speechFilters?.contains || "",
      Boolean(settings.votingLog),
      isSpectator,
    ]),
  });

  function jumpToLatest() {
    setAutoScroll(true);
    const container = speechDisplayRef.current;
    if (container) container.scrollTo(0, container.scrollHeight);
  }

  const filterFrom = (filters?.from || "").trim();
  const filterContains = (filters?.contains || "").trim();
  const filterActive = hasSpeechFilter(filters);
  // Server rows (alerts, obituaries, winners) survive a speech filter, so the
  // transcript is not necessarily empty when no speech matches. Count only
  // speech rows to decide whether to explain the sparse chat.
  const isSpeechRow = (row) => {
    const message = row?.props?.message;
    return (
      message &&
      message.senderId !== "server" &&
      !message.winners &&
      !message.obituaries
    );
  };
  const hasSpeechRows = messages.some(isSpeechRow);

  // Message Search: the speech rows left by the filters, in transcript order.
  // The panel's arrows step through them and scroll each into view the same
  // way a quote jump does.
  const [searchCursor, setSearchCursor] = useState(null);
  const searchMatches = useMemo(() => {
    if (!filterActive) return [];
    return messages
      .filter((row) => isSpeechRow(row) && row.props.message.id != null)
      .map((row) => ({
        message: String(row.props.message.id),
        meeting: String(row.props.message.meetingId),
        state: String(row.props.sourceState ?? row.props.stateViewing),
      }));
  }, [messages, filterActive]);
  const searchPosition =
    searchCursor == null
      ? -1
      : searchMatches.findIndex((match) => match.message === searchCursor);

  function stepSearch(direction) {
    const count = searchMatches.length;
    if (!count) return;
    const next =
      searchPosition < 0
        ? direction > 0
          ? 0
          : count - 1
        : (searchPosition + direction + count) % count;
    const match = searchMatches[next];
    const target = { ...match, tab: selTab };
    setSearchCursor(match.message);
    quoteJumpRef.current = target;
    setQuoteJump(target);
    setAutoScroll(false);
  }

  useEffect(() => {
    setSearchCursor(null);
  }, [filterFrom, filterContains]);

  const { setSpeechSearchStatus, speechSearchStepRef } = game;
  useEffect(() => {
    if (!speechSearchStepRef) return undefined;
    speechSearchStepRef.current = stepSearch;
    return () => {
      speechSearchStepRef.current = null;
    };
  });
  useEffect(() => {
    const count = searchMatches.length;
    setSpeechSearchStatus?.((prev) =>
      prev.count === count && prev.position === searchPosition
        ? prev
        : { count, position: searchPosition }
    );
  }, [searchMatches.length, searchPosition, setSpeechSearchStatus]);
  useEffect(
    () => () => setSpeechSearchStatus?.({ count: 0, position: -1 }),
    [setSpeechSearchStatus]
  );
  const filterEmpty = filterActive && !hasSpeechRows;
  const filterEmptyText =
    filterFrom && filterContains
      ? `No messages from ${filterFrom} containing “${filterContains}”.`
      : filterFrom
        ? `No messages from ${filterFrom}.`
        : `No messages containing “${filterContains}”.`;

  return (
    <>
      <Box
        className="meeting-tabs title-box"
        sx={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          overflow: "hidden",
        }}
      >
        <Tabs
          value={showingSpectatorChat ? false : selTab || false}
          onChange={onTabChange}
          sx={{
            flexGrow: 1,
            minHeight: 36,
            "& .MuiTab-root": {
              textTransform: "none",
              minHeight: 36,
              fontWeight: 500,
              fontSize: "0.9rem",
            },
          }}
        >
          {speechMeetings.map((meeting) => (
            <Tab
              key={meeting.id}
              value={meeting.id}
              label={meeting.name}
              sx={{ paddingX: 1.5 }}
            />
          ))}

          {speechMeetings.length === 0 && (
            <Tab
              value="noMeeting"
              label={stateInfo?.name || "No Meeting"}
              disabled
            />
          )}
        </Tabs>

        {reviewSpectatorMessages.length > 0 && (
          <Button
            size="small"
            aria-pressed={showingSpectatorChat}
            variant={showingSpectatorChat ? "outlined" : "text"}
            onClick={() => {
              setQuoteJump(null);
              quoteJumpRef.current = null;
              setAutoScroll(false);
              setViewSpectatorChat(!showingSpectatorChat);
            }}
            sx={{ flexShrink: 0, textTransform: "none" }}
          >
            Spectator Chat
          </Button>
        )}
        <Box sx={{ flexShrink: 0, ml: 1 }}>
          <Timer />
        </Box>
      </Box>

      <div className="speech-wrapper" data-tutorial="chat-panel">
        {isPhoneDevice && !singleState && (
          <Box
            className="mobile-phase-float"
            sx={{ position: "absolute", top: 8, left: 0, right: 0, zIndex: 2, display: "flex", justifyContent: "center", pointerEvents: "none" }}
          >
            <StateSwitcher />
          </Box>
        )}
        {filterEmpty && (
          <div className="speech-filter-empty-note" role="status">
            {filterEmptyText}
          </div>
        )}
        {windowed ? <WindowedTranscript
          key={JSON.stringify(showingSpectatorChat
            ? ["spectator", settings.messageLayout]
            : [singleState, stateViewing, selTab, settings.messageLayout])}
          rows={messages}
          speechDisplayRef={speechDisplayRef}
          onScroll={onSpeechScroll}
          autoScroll={autoScroll}
          startAtEnd={!game.review && (singleState || stateViewing === history.currentState)}
          paddingStart={isPhoneDevice && !singleState ? 60 : 0}
        /> : <div
          key={showingSpectatorChat ? "spectator" : "game"}
          className="speech-display"
          data-name-animation-viewport
          style={{ paddingTop: isPhoneDevice && !singleState ? 60 : undefined }}
          onScroll={onSpeechScroll}
          ref={speechDisplayRef}
        >
          {messages}
        </div>}
        <div className="speech-footer">
          {newMessageCount > 0 && (
            <button
              type="button"
              className="new-messages-pill"
              onClick={jumpToLatest}
            >
              {newMessageCount} new message{newMessageCount === 1 ? "" : "s"}
            </button>
          )}
          {(seatActions && isPhoneDevice) && <PregameSeatActions />}
          <KudosDock onResize={doAutoScroll} />
          {canSpeak && (
            <SpeechInput
              meetings={meetings}
              selTab={speechTarget.meetingId}
              spectatorChat={speechTarget.spectatorChat}
              isCurrentState={stateViewing === history.currentState}
              players={players}
              options={game.options}
              socket={game.socket}
              setAutoScroll={setAutoScroll}
              speechInput={speechInput}
              setSpeechInput={setSpeechInput}
              whispersEnabled={game.getSetupGameSetting("Whispers")}
            />
          )}
        </div>
      </div>
    </>
  );
}

const stateMessagesCache = new WeakMap();

export function getAllMessagesToDisplay(history) {
  var messages = [];
  var postgameWinnersMessages = [];
  const states = Object.keys(history.states).sort(
    (a, b) => parseInt(a) - parseInt(b)
  );
  // postgame
  if (states[0] === "-2") {
    states.push(states.shift());
  }

  for (let state of states) {
    const stateData = history.states[state];
    const stateMeetings = stateData.meetings;
    if (!stateMeetings) {
      continue;
    }

    const cached = stateMessagesCache.get(stateData);
    if (cached) {
      messages.push(...cached.messages);
      if (cached.postgameWinners) postgameWinnersMessages.push(cached.postgameWinners);
      continue;
    }

    let postgameWinners = null;
    let stateMessages = [];
    for (let meeting in stateMeetings) {
      var meetingData = stateMeetings[meeting];
      for (let m of meetingData.messages) {
        if (!m.isQuote) {
          m.fromState = state;
        }
      }

      if (isSpectatorChatMeeting(meetingData))
        stateMessages.push(...mergeSpectatorChat([], meetingData, null));
      else stateMessages.push(...meetingData.messages);
    }
    const stateAlerts = stateData.alerts;
    stateMessages.push(...stateAlerts);

    // Add obituaries
    if (stateData.obituaries) {
      for (let source in stateData.obituaries) {
        stateMessages.push(stateData.obituaries[source]);
      }
    }

    // Add winners
    if (stateData.winners) {
      const winnersMessage = {
        winners: stateData.winners,
        time: stateData.time || Date.now(),
        dayCount: stateData.dayCount || 0,
        senderId: "server",
      };
      if (state === "-2") {
        postgameWinners = winnersMessage;
        postgameWinnersMessages.push(winnersMessage);
      } else {
        stateMessages.push(winnersMessage);
      }
    }

    stateMessages.sort((a, b) => a.time - b.time);
    stateMessagesCache.set(stateData, {
      messages: stateMessages,
      postgameWinners,
    });
    messages.push(...stateMessages);
  }

  if (postgameWinnersMessages.length > 0) {
    messages = [...postgameWinnersMessages, ...messages];
  }

  return messages;
}

function getMessagesToDisplay(
  meetings,
  alerts,
  obituaries,
  winners,
  stateViewing,
  history,
  selTab,
  players,
  settings,
  filters,
  spectators,
  spectatorChatMeeting
) {
  var messages;

  if (selTab && meetings[selTab]) messages = [...meetings[selTab].messages];
  else messages = [];

  messages = mergeSpectatorChat(messages, spectatorChatMeeting, selTab);

  messages = filterTranscriptMessages(
    messages,
    players,
    spectators,
    filters,
    history
  );

  for (let alert of alerts) {
    for (let i = 0; i <= messages.length; i++) {
      if (i === messages.length) {
        messages.push(alert);
        break;
      } else if (alert.time < messages[i].time) {
        messages.splice(i, 0, alert);
        break;
      }
    }
  }

  for (let source in obituaries) {
    const obituariesMessage = obituaries[source];
    for (let i = 0; i <= messages.length; i++) {
      if (i === messages.length) {
        messages.push(obituariesMessage);
        break;
      } else if (obituariesMessage.time < messages[i].time) {
        messages.splice(i, 0, obituariesMessage);
        break;
      }
    }
  }

  // Add winners message to the message stream if winners exist
  if (winners) {
    const stateInfo = history.states[stateViewing];
    const winnersMessage = {
      winners: winners,
      time: stateInfo ? stateInfo.time || Date.now() : Date.now(),
      dayCount: stateInfo ? stateInfo.dayCount || 0 : 0,
      senderId: "server",
    };

    if (stateViewing === -2) {
      messages.unshift(winnersMessage);
    } else {
      for (let i = 0; i <= messages.length; i++) {
        if (i === messages.length) {
          messages.push(winnersMessage);
          break;
        } else if (winnersMessage.time < messages[i].time) {
          messages.splice(i, 0, winnersMessage);
          break;
        }
      }
    }
  }

  if (!settings.votingLog) return messages;

  var voteRecord;

  if (selTab && meetings[selTab]) voteRecord = meetings[selTab].voteRecord;
  else voteRecord = [];

  for (let meetingId in meetings)
    if (!meetings[meetingId].speech)
      voteRecord = voteRecord.concat(meetings[meetingId].voteRecord);

  for (let vote of voteRecord) {
    let isUnvote = vote.type === "unvote";
    let voter = players[vote.voterId];
    let voterName = voter ? voter.name : "Anonymous";
    let target = vote.target;

    if (!isUnvote) {
      if (target !== "*" && players[target]) target = players[target].name;
      else if (target === "*") target = NO_ONE_NAME;
      else if (typeof target === "string" && target.indexOf(":") > 0) {
        const sepIdx = target.indexOf(":");
        const left = target.slice(0, sepIdx);
        const right = target.slice(sepIdx + 1);
        if (players[left]) target = `${players[left].name} → ${right}`;
      }
    }

    let voteMsg = {
      senderId: "vote",
      content: `${voterName} ${isUnvote ? "unvotes" : "votes"} ${
        isUnvote ? "" : target
      }`,
      time: vote.time,
    };

    for (let i = 0; i <= messages.length; i++) {
      if (i === messages.length) {
        messages.push(voteMsg);
        break;
      } else if (vote.time < messages[i].time) {
        messages.splice(i, 0, voteMsg);
        break;
      }
    }
  }

  return messages;
}

function getContentClasses(message) {
  const contentClasses = ["content"];

  const tags = message.tags || [];

  const isVoteMessage = message.senderId === "vote";
  const isServerMessage = message.senderId === "server";
  const isAnonymousMessage = message.senderId === "anonymous";
  const isPlayerMessage =
    !isVoteMessage && !isServerMessage && !isAnonymousMessage;

  // First: get class for importance of message
  if (tags.includes("important")) contentClasses.push("important");
  else if (tags.includes("info")) contentClasses.push("info");
  else contentClasses.push("important");

  // Second: get class for kind of message
  if (message.isQuote) contentClasses.push("quote");
  else if (isServerMessage) contentClasses.push("server");
  else if (isVoteMessage) contentClasses.push("vote-record");

  // Make content clickable if it's quotable
  if ((isPlayerMessage || isAnonymousMessage) && !message.isQuote) {
    contentClasses.push("clickable");
  }

  return contentClasses;
}

/* CAUTION: This is rendered with useMemo in TextMeetingLayout, if you want to add something new to messages
    then you may need to update the memo dependencies!
*/
/**
 * Phone-vs-desktop for the message list.
 *
 * Message must not call useIsPhoneDevice() itself -- MUI's useMediaQuery
 * registers a matchMedia listener per call, and Message renders once per
 * message. Threading it as a prop was the first attempt and it silently broke
 * PinnedMessages, because nothing makes a render site supply it. A context is
 * read the same way from anywhere, so a new render site cannot forget.
 */
export const IsPhoneDeviceContext = createContext(false);

export function rowStateClass(stateViewing) {
  return stateViewing > 0 ? 1 : stateViewing;
}

function Message(props) {
  const game = useContext(GameContext);
  const {
    history,
    isMessagePinned,
    meetingState,
    replyQuote,
    replyMerged,
    isSpectator,
    ...rowProps
  } = props;
  const { message, stateViewing } = props;

  let iWasPinged = false;
  if (message.content && props.settings.highlightMentions) {
    const pings = parsePings(message.content);
    iWasPinged =
      pings.indexOf("@" + props.players?.[props.self]?.name) !== -1 ||
      pings.some((p) => p.startsWith(EVERYONE_PING)) ||
      isSpectatorPing(message.content, isSpectator);
  }

  // The quoted line shown inside a reply row (see pairReplies).
  const replyQuoteState = replyQuote
    ? history.states[replyQuote.fromState]
    : undefined;
  const replyPreview = useMemo(
    () =>
      replyQuote
        ? describeQuotedMessage(
            replyQuote,
            replyQuoteState,
            props.players,
            props.spectators
          )
        : null,
    [replyQuote, replyQuoteState, props.players, props.spectators]
  );
  // A reply addresses the original sender, not the player who posted its
  // quote. Reuse the visible preview: anonymous or unavailable sources do
  // not identify anyone, and mention highlighting keeps its existing switch.
  if (
    props.settings.highlightMentions &&
    props.self != null &&
    message.senderId !== props.self &&
    replyPreview?.sender?.id === props.self
  ) {
    iWasPinged = true;
  }
  if (message.obituaries && props.settings.legacyObituaries) {
    return legacyObituaryMessages(message).map((alert) => (
      <Message
        {...props}
        key={alert.id}
        message={alert}
        chainToPrevious={false}
        unfocusedMessage={false}
      />
    ));
  }
  const nameState = meetingState ?? stateViewing;
  const reportContext = game?.onMessageReport
    ? messageReportContext(history, message, props.sourceState)
    : null;
  // History changes on every append. Only quotes and summary rows need it;
  // ordinary rows depend on the meeting's name, not its growing message array.
  return (
    <MessageRow
      {...rowProps}
      iWasPinged={iWasPinged}
      onMessageReport={game?.onMessageReport}
      reportPhaseName={reportContext?.phaseName}
      reportMeetingName={reportContext?.meetingName}
      pinned={isMessagePinned(message)}
      replyPreview={replyPreview || undefined}
      replyReferenceQuote={replyPreview ? replyQuote : undefined}
      replyMerged={!!replyPreview && !!replyMerged}
      meetingName={history.states[nameState]?.meetings?.[message.meetingId]?.name}
      quoteState={message.isQuote ? history.states[message.fromState] : undefined}
      history={message.obituaries || message.winners ? history : undefined}
    />
  );
}

// Delay pointer navigation so selecting text and double-click quoting retain
// their existing behavior. The header button also supplies keyboard activation.
function QuoteJumpTarget({ message, onJump, children }) {
  const timer = useRef(null);
  const pointerDown = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);
  function onPointerDown(event) {
    clearTimeout(timer.current);
    pointerDown.current = {
      x: event.clientX,
      y: event.clientY,
      button: event.button,
    };
  }
  function onClick(event) {
    const down = event.detail === 0 ? null : pointerDown.current;
    pointerDown.current = null;
    clearTimeout(timer.current);
    // CSS can prevent a selection even when the user drags. A keyboard click
    // has no pointer press, so it must still activate the header button.
    if (
      event.button !== 0 ||
      (down && down.button !== 0) ||
      (down && Math.hypot(event.clientX - down.x, event.clientY - down.y) >
        REPLY_CLICK_MOVE_PX)
    ) return;
    if (!onJump || event.target.closest("a, input, textarea, select")) return;
    if (String(window.getSelection() || "").trim()) return;
    event.stopPropagation();
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      if (!String(window.getSelection() || "").trim()) onJump(message);
    }, REPLY_CLICK_DELAY_MS);
  }
  return (
    <span
      onPointerDown={onPointerDown}
      onPointerCancel={() => {
        pointerDown.current = null;
        clearTimeout(timer.current);
      }}
      onClick={onClick}
      onDoubleClick={() => clearTimeout(timer.current)}
    >
      {children}
    </span>
  );
}

// The line above a reply, as in Discord: a curved line from the replier's
// avatar column to a tiny avatar, the original sender's name and one line of
// what they said. It never carries a timestamp, so the reply's own header
// (and its timestamp) is drawn exactly like any other message's. Clicking it
// jumps to the original line when that is in the same chat.
function ReplyReference(props) {
  const { reply, layout, dense, timestamps, players, spectators } = props;
  const user = useContext(UserContext);
  const theme = useTheme();
  const accessibleNameColors = user.settings?.accessibleNameColors;
  const sender = reply.sender;
  const senderAnonymous = sender?.anonId !== undefined;

  let nameColor = sender && !senderAnonymous ? reply.nameColor : "";
  if (Object.keys(nameColor ?? {}).length === 2)
    nameColor = nameColor["darkTheme"];
  const rawNameColor = nameColor && nameColor !== "" ? nameColor : null;
  const color = resolveDisplayNameColor({
    accessibleNameColors,
    ignoreTextColor: user.settings?.ignoreTextColor,
    rawNameColor,
    autoContrastColor: user.autoContrastColor.bind(user),
    theme,
  });
  // The original line in its sender's text colour, resolved the same way its
  // own row does (accessible colours, "ignore text colours", auto contrast).
  let textColor = sender ? reply.textColor : undefined;
  if (Object.keys(textColor ?? {}).length === 2)
    textColor = textColor["darkTheme"];
  const resolvedTextColor = resolveDisplayTextColor({
    accessibleNameColors,
    ignoreTextColor: user.settings?.ignoreTextColor,
    rawTextColor: textColor && textColor !== "" ? textColor : null,
    autoContrastColor: user.autoContrastColor.bind(user),
    theme,
  });

  function jumpToOriginal(e) {
    e.stopPropagation();
    const row = findMessageRow(e.currentTarget.closest(".message"), reply.messageId);
    if (!row) {
      if (props.onJump) props.onJump();
      else e.currentTarget.closest(".speech-display")?.dispatchEvent(
        new CustomEvent("transcript-jump", { detail: { messageId: reply.messageId } })
      );
      return;
    }
    row.scrollIntoView({ block: "center", behavior: "smooth" });
    row.classList.remove("reply-jump-highlight");
    // Restart the highlight animation on repeated clicks.
    void row.offsetWidth;
    row.classList.add("reply-jump-highlight");
    setTimeout(() => row.classList.remove("reply-jump-highlight"), 1600);
  }

  const className = `reply-reference reply-reference-${dense ? "dense" : layout === "defaultLarge" ? "large" : "default"}`;
  const reference = (
    <div
      className={className}
      title={`Replying to ${reply.senderName}`}
      role="button"
      tabIndex={-1}
      onClick={jumpToOriginal}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      <span className="reply-spine" aria-hidden="true" />
      <span className="reply-reference-sender">
        {sender ? (
          <NameWithAvatar
            id={senderAnonymous ? undefined : sender.userId}
            avatarId={senderAnonymous ? sender.anonId : sender.userId}
            name={sender.name}
            guest={!senderAnonymous && !!sender.guest}
            avatar={sender.avatar}
            isSquare={!senderAnonymous && sender.avatarShape === "square"}
            color={color}
            nameColorSwatch={
              accessibleNameColors && rawNameColor ? rawNameColor : undefined
            }
            nameFont={senderAnonymous ? undefined : sender.nameFont}
            animatedNameColor={
              senderAnonymous ? undefined : sender.animatedNameColor
            }
            nameGradientColorA={
              senderAnonymous ? undefined : sender.nameGradientColorA
            }
            nameGradientColorB={
              senderAnonymous ? undefined : sender.nameGradientColorB
            }
            nameGradientColorC={
              senderAnonymous ? undefined : sender.nameGradientColorC
            }
            noLink
            small
          />
        ) : (
          <NameWithAvatar name="Anonymous" noLink small />
        )}
      </span>
      <span
        className="reply-reference-text"
        style={resolvedTextColor ? { color: resolvedTextColor } : undefined}
      >
        <UserText
          text={reply.content}
          gameFormatting
          settings={user.settings}
          players={players}
          spectators={spectators}
          customEmotes={reply.customEmotes}
          customStickers={reply.customStickers}
          collapseStickers={true}
          compactAvatars={true}
          filterProfanity
          linkify={false}
          emotify
          slangifySeed={String(reply.time)}
          iconUsername
          roleify={props.roleMentions}
        />
      </span>
    </div>
  );

  return dense && timestamps ? (
    <div className="reply-reference-timestamps">{reference}</div>
  ) : reference;
}

const MessageRow = React.memo(function MessageRow(props) {
  const isPhoneDevice = useContext(IsPhoneDeviceContext);
  const user = useContext(UserContext);
  const theme = useTheme();
  const [isHovering, setIsHovering] = useState(false);
  const [actionMenuOpen, setActionMenuOpen] = useState(false);
  const accessibleNameColors = user.settings?.accessibleNameColors;
  // Click to reply: the pending single click, cleared by a double-click, by
  // another click and on unmount.
  const replyClickTimer = useRef(null);
  // Where the last left press on the row started (a drag is not a reply).
  const pointerDownAt = useRef(null);
  const cancelReplyClick = useCallback(() => {
    clearTimeout(replyClickTimer.current);
    replyClickTimer.current = null;
  }, []);
  useEffect(() => cancelReplyClick, [cancelReplyClick]);

  const messageObj = props.message;
  const rowRef = useRef(null);
  const touchCallbacks = useRef(null);
  touchCallbacks.current = {
    onReply: startReply,
    onPin: () => {
      if (reportable) setActionMenuOpen(true);
      else props.onPinMessage(messageObj);
    },
  };
  // Chat text effect (/wave etc.), attached by the server for item owners.
  // Plays once when the message first appears; pinned and review rows stay plain.
  const textEffect = useTextEffect(
    messageObj,
    props.forceDefaultStyling || props.review
  );

  const history = props.history;
  const players = props.players;
  const spectators = props.spectators;
  const chainToPrevious = props.chainToPrevious;
  var message = props.message;

  // message type flags
  const isVoteMessage = message.senderId === "vote";
  const isServerMessage = message.senderId === "server";
  const isAnonymousMessage = message.senderId === "anonymous";
  const isPlayerMessage =
    !isVoteMessage && !isServerMessage && !isAnonymousMessage;

  const hasNameplate = isPlayerMessage || isAnonymousMessage;
  const isRightAligned = isVoteMessage;

  // layout flags
  const messageLayout = props.forceDefaultStyling
    ? "default"
    : props?.settings?.messageLayout || "default";
  const denseMessages =
    messageLayout === "compactInline" || messageLayout === "compactAligned";
  const alignedNameplate = hasNameplate && messageLayout === "compactAligned";

  // nameplate styling
  const absoluteLeftAvatarPx = denseMessages ? undefined : "8px";
  const smallAvatar = messageLayout === "defaultLarge" ? false : true;

  const extraStyle = message.extraStyle;
  var player, quotedMessage;
  var contentClass = getContentClasses(message).join(" ") + " ";

  const useAbsoluteTimestamp =
    (chainToPrevious || isServerMessage) && !isRightAligned && !denseMessages;
  const showThumbtack = showPinButton({
    review: props.review,
    isQuote: message.isQuote,
    isHovering,
    stateViewing: props.stateViewing,
  });
  // Whether clicking this row starts a reply (the rows that used to show the
  // reply button).
  const replyable =
    !!props.onMessageReply &&
    !isRightAligned &&
    canReplyTo(message, {
      review: props.review,
      stateViewing: props.stateViewing,
    });
  const clickToReply = replyable && !isPhoneDevice;
  const swipeToReply = replyable && isPhoneDevice;
  // Named, ordinary rows only. Quote/reply preview targets keep their own
  // identity and must not be mistaken for the row's sender.
  const reportable = !!props.onMessageReport && !message.isQuote &&
    isPlayerMessage && typeof message.content === "string" &&
    (players[message.senderId] || spectators?.[message.senderId])?.userId &&
    (players[message.senderId] || spectators?.[message.senderId])?.anonId == null;

  useEffect(() => {
    if (!isPhoneDevice || !rowRef.current) return;
    return bindMessageTouch(rowRef.current, {
      canReply: swipeToReply,
      cancelOnContextMenu: reportable,
      onReply: () => touchCallbacks.current.onReply(),
      onPin: () => touchCallbacks.current.onPin(),
    });
  }, [isPhoneDevice, swipeToReply, reportable, messageObj, props.stateViewing]);
  // Preserve the existing device-specific pin policy: phone holds can pin,
  // while desktop pinning excludes review and pregame transcript rows.
  const canMenuPin = isPhoneDevice || showPinButton({
    review: props.review,
    isQuote: message.isQuote,
    isHovering: true,
    stateViewing: props.stateViewing,
  });
  const thumbtackFaClass = props.pinned
    ? "fas fa-thumbtack"
    : "fas fa-thumbtack fa-rotate-270";

  // If message is obituary, then short circuit and render that instead
  if (message.obituaries) {
    return (
      <ObituariesMessage
        message={message}
        stateViewing={props.stateViewing}
        settings={props.settings}
        history={history}
      />
    );
  }

  // If message is winners, render the WinnersMessage instead
  if (message.winners) {
    return (
      <WinnersMessage
        message={message}
        stateViewing={props.stateViewing}
        settings={props.settings}
        history={history}
      />
    );
  }

  if (isPlayerMessage) {
    player = players[message.senderId];
    if(!player && spectators){
      player = spectators[message.senderId];
    }
  }
  var customEmotes =
    message.customEmotes || (player && player.customEmotes) || null;
  var customStickers =
    message.customStickers || (player && player.customStickers) || null;

  if (message.isQuote) {
    quotedMessage = describeQuotedMessage(message, props.quoteState, players, spectators);
    customEmotes = quotedMessage?.customEmotes;
    customStickers = quotedMessage?.customStickers;
  }

  if (!message.isQuote && message.content?.indexOf("/me ") === 0) {
    message = { ...message };
    message.content = message.content.replace("/me ", "");
    contentClass += "me ";
  }

  const messageStyle = {};
  if (props.unfocusedMessage) {
    messageStyle.opacity = "0.2";
  }

  // Make room for floated avatar if not using compact messages by padding the left side of the message
  if (!denseMessages) {
    if (smallAvatar || !hasNameplate) {
      messageStyle.paddingLeft = "32px"; // 24px avatar + 8px margin
    } else {
      messageStyle.paddingLeft = "56px"; // 40px avatar + 8px margin + 8px margin
    }
  }

  if (!denseMessages && !chainToPrevious) {
    messageStyle.marginTop = "8px";
  }

  if (isRightAligned) {
    messageStyle.justifyContent = "flex-end";
  }

  const isGraveyardMessage = props.meetingName === "Graveyard";

  const playerDead =
    props.stateViewing >= 0 &&
    message.alive !== undefined &&
    message.alive !== true;

  var canHaveGreenText = false;
  if (player !== undefined) {
    const playerFiddled =
      message.content?.includes(
        player.name + " says something, but you cannot hear them!"
      ) || false;
    if (playerDead) {
      contentClass += "dead ";
    } else if (
      props.meetingName === "Party!"
    ) {
      contentClass += "party ";
    } else if (
      player.anonId == undefined &&
      (player.isBirthday === true || player.name === "Rainbow")
    ) {
      contentClass += " party ";
    } else if (playerFiddled) {
      contentClass += "fiddled ";
    } else {
      canHaveGreenText = true;
    }
  }

  if (canHaveGreenText && message.content?.startsWith(">")) {
    contentClass += "greentext ";
  }

  if (denseMessages && isPlayerMessage) {
    contentClass += "dense ";
  }

  let avatarId;
  let nameColor = message.nameColor;
  let textColor = message.textColor;
  const playerAnonymous = player?.anonId !== undefined;

  if (player !== undefined) {
    if (Object.keys(textColor ?? {}).length === 2) {
      textColor = textColor["darkTheme"];
    }

    avatarId = playerAnonymous ? player.anonId : player.userId;
    if (playerAnonymous) {
      nameColor = "";
    }

    if (Object.keys(nameColor ?? {}).length === 2) {
      nameColor = nameColor["darkTheme"];
    }
  }

  const rawNameColor =
    nameColor && nameColor !== "" ? nameColor : null;
  const rawTextColor =
    textColor && textColor !== "" ? textColor : null;

  let contentStyle = {};
  const resolvedTextColor = resolveDisplayTextColor({
    accessibleNameColors,
    ignoreTextColor: user.settings?.ignoreTextColor,
    rawTextColor,
    autoContrastColor: user.autoContrastColor.bind(user),
    theme,
  });
  if (resolvedTextColor) {
    contentStyle.color = resolvedTextColor;
  } else if (contentClass.includes("content") && extraStyle) {
    if (extraStyle.color) {
      contentStyle = {
        ...extraStyle,
        color: user.autoContrastColor(extraStyle.color),
      };
    } else {
      contentStyle = extraStyle;
    }
  }

  function messageOnMouseEnter() {
    setIsHovering(true);
  }

  function messageOnMouseLeave() {
    setIsHovering(false);
  }

  // if right aligned, use flex direction row-reverse to put timestamp on right hand side
  // otherwise, use flex direction column when in non-compact mode so that nameplate can appear above content
  // otherwise if there is no nameplate, use row to always keep everything on the same line
  const innerClassName = isRightAligned
    ? "message-inner-rightaligned"
    : alignedNameplate
    ? "message-inner-aligned"
    : hasNameplate && denseMessages
    ? "message-inner-inline"
    : hasNameplate
    ? "message-inner-nameplated"
    : "message-inner-onelined";

  const nameplateClassName = alignedNameplate
    ? "nameplate-aligned"
    : "nameplate";

  let className = "message";
  if (message.spectatorChat) className += " spectator-chat";
  if (props.iWasPinged) className += " mention";
  // A reply shows what it answers above its header (see ReplyReference). One
  // whose quote cannot be found keeps the indented look.
  if (message.replyTo && !message.isQuote && !props.replyPreview)
    className += " reply-message";
  if (props.replyPreview)
    className += props.replyMerged
      ? " reply-merged with-reply-reference"
      : " with-reply-reference";
  if (clickToReply) className += " click-to-reply";
  if (swipeToReply) className += " swipe-to-reply";

  function startReply() {
    props.onMessageReply(message);
    // Focusing the chat box would drop a text selection; leave it alone then.
    const selection = window.getSelection();
    if (selection && !selection.isCollapsed && String(selection).trim()) return;
    document.getElementById("speechInput")?.focus();
  }

  function onRowPointerDown(e) {
    pointerDownAt.current =
      e.button === 0 ? { x: e.clientX, y: e.clientY } : null;
  }

  // One click starts a reply after REPLY_CLICK_DELAY_MS, so that a
  // double-click can still quote without starting one.
  function onRowClick(e) {
    cancelReplyClick();
    if (!clickToReply) return;
    const row = e.currentTarget;
    const env = {
      selection: window.getSelection(),
      getComputedStyle: (el) => window.getComputedStyle(el),
      pointerDown: pointerDownAt.current,
    };
    pointerDownAt.current = null;
    if (!isReplyClick(e, row, env)) return;
    replyClickTimer.current = setTimeout(() => {
      replyClickTimer.current = null;
      if (hasSelectionIn(row, window.getSelection())) return;
      startReply();
    }, REPLY_CLICK_DELAY_MS);
  }

  function onRowKeyDown(e) {
    if (e.key !== "Enter" || e.target !== e.currentTarget) return;
    e.preventDefault();
    startReply();
  }

  return (
    <div
      ref={rowRef}
      className={className}
      data-message-id={message.id ?? undefined}
      data-message-state={props.sourceState ?? props.stateViewing}
      data-message-meeting={message.meetingId ?? undefined}
      onContextMenuCapture={
        reportable
          ? (e) => {
              if (!isMessageMenuTarget(e.target, e.currentTarget)) return;
              e.preventDefault();
              cancelReplyClick();
              setActionMenuOpen(true);
            }
          : undefined
      }
      onPointerDown={clickToReply ? onRowPointerDown : undefined}
      onClick={clickToReply ? onRowClick : undefined}
      onKeyDown={clickToReply ? onRowKeyDown : undefined}
      tabIndex={clickToReply || reportable ? 0 : undefined}
      aria-keyshortcuts={clickToReply ? "Enter" : undefined}
      onDoubleClick={() => {
        cancelReplyClick();
        props.onMessageQuote?.(message);
      }}
      style={messageStyle}
      onMouseEnter={messageOnMouseEnter}
      onMouseLeave={messageOnMouseLeave}
    >
      <div className={innerClassName}>
        {props.replyPreview && !message.isQuote && (
          <ReplyReference
            reply={props.replyPreview}
            layout={messageLayout}
            dense={denseMessages}
            timestamps={!!props.settings.timestamps}
            players={players}
            spectators={spectators}
            roleMentions={props.settings.roleMentions}
            onJump={props.onQuoteJump && (() => props.onQuoteJump(props.replyReferenceQuote))}
          />
        )}
        {(!chainToPrevious || denseMessages || isRightAligned) && (
          <div
            className={nameplateClassName}
            style={{
              flexDirection: denseMessages ? "row" : undefined,
            }}
          >
            &#8203;
            {props.settings.timestamps && (
              <div
                style={{
                  position: useAbsoluteTimestamp ? "absolute" : undefined,
                  left: useAbsoluteTimestamp ? "4px" : undefined,
                }}
              >
                <Timestamp time={message.time} />
              </div>
            )}
            {player && (
              <NameWithAvatar
                dead={playerDead && props.stateViewing > 0}
                ripAvatar={isGraveyardMessage}
                id={playerAnonymous ? undefined : player.userId}
                avatarId={avatarId}
                name={player.name}
                guest={!playerAnonymous && !!player.guest}
                avatar={player.avatar}
                isSquare={!playerAnonymous && player.avatarShape === "square"}
                color={resolveDisplayNameColor({
                  accessibleNameColors,
                  ignoreTextColor: user.settings?.ignoreTextColor,
                  rawNameColor,
                  autoContrastColor: user.autoContrastColor.bind(user),
                  theme,
                })}
                nameColorSwatch={
                  accessibleNameColors && rawNameColor ? rawNameColor : undefined
                }
                nameFont={playerAnonymous ? undefined : player.nameFont}
                animatedNameColor={
                  playerAnonymous ? undefined : player.animatedNameColor
                }
                nameGradientColorA={
                  playerAnonymous ? undefined : player.nameGradientColorA
                }
                nameGradientColorB={
                  playerAnonymous ? undefined : player.nameGradientColorB
                }
                nameGradientColorC={
                  playerAnonymous ? undefined : player.nameGradientColorC
                }
                noLink
                small={smallAvatar}
                absoluteLeftAvatarPx={absoluteLeftAvatarPx}
              />
            )}
            {isAnonymousMessage && (
              <NameWithAvatar
                name="Anonymous"
                noLink
                small={smallAvatar}
                absoluteLeftAvatarPx={absoluteLeftAvatarPx}
              />
            )}
          </div>
        )}
        <div
          className={contentClass}
          style={contentStyle}
        >
          {!message.isQuote && (
            <>
              {message.replyTo && !props.replyPreview && (
                <i
                  className="fas fa-reply fa-rotate-180 reply-marker"
                  title="The original message is not available in your history."
                />
              )}
              {message.spectatorChat && (
                <span
                  className="spectator-chat-tag"
                  title={props.review ? "Spectator chat" : "Spectator chat: only spectators can see this"}
                >
                  <i className="fas fa-eye" /> Spectator
                </span>
              )}
              {message.prefix && (
                <div className="prefix" style={{ display: "inline" }}>
                  ({message.prefix})
                </div>
              )}
              <TextEffect effect={textEffect}>
                {(message.obituaryLines || [message.content]).map((line, index) => (
                  <React.Fragment key={index}>
                    {index > 0 && <br />}
                    <UserText
                      text={line}
                      gameFormatting={!isServerMessage && !isVoteMessage}
                      settings={user.settings}
                      players={players}
                      spectators={spectators}
                      customEmotes={customEmotes}
                      customStickers={customStickers}
                      systemMessage={isServerMessage}
                      filterProfanity
                      linkify
                      emotify
                      slangify
                      slangifySeed={message.time.toString()}
                      terminologyEmoticons={props.settings.terminologyEmoticons}
                      iconUsername
                      roleify={props.settings.roleMentions}
                      splitLetters={isPerLetterEffect(textEffect)}
                    />
                  </React.Fragment>
                ))}
              </TextEffect>
              {message.setupSuggestion && (
                <SetupSuggestionAction suggestion={message.setupSuggestion} />
              )}
            </>
          )}
          {message.isQuote && !quotedMessage && (
            <span className="quote-info">The original message is not available in your history.</span>
          )}
          {message.isQuote && quotedMessage && (
            <QuoteJumpTarget message={message} onJump={props.onQuoteJump}>
              {message.spectatorChat && (
                <span
                  className="spectator-chat-tag"
                  title={props.review ? "Spectator chat" : "Spectator chat: only spectators can see this"}
                >
                  <i className="fas fa-eye" /> Spectator
                </span>
              )}
              <i className="fas fa-quote-left" />
              <button
                type="button"
                disabled={!props.onQuoteJump}
                aria-label="Jump to the original quoted message"
                className="quote-jump-header"
              >
                <Timestamp time={quotedMessage.time} />
                <span className="quote-info">
                  {`${quotedMessage.senderName} on ${quotedMessage.fromStateName}: `}
                </span>
              </button>
              <span className="quote-content">
                <UserText
                  text={quotedMessage.content}
                  gameFormatting
                  settings={user.settings}
                  players={players}
                  spectators={spectators}
                  customEmotes={customEmotes}
                  customStickers={customStickers}
                  filterProfanity
                  linkify
                  emotify
                  slangifySeed={quotedMessage.time.toString()}
                  iconUsername
                  roleify={props.settings.roleMentions}
                />
              </span>
              <i className="fas fa-quote-right" />
            </QuoteJumpTarget>
          )}
        </div>
      </div>
      {actionMenuOpen && (
        <Menu
          anchorEl={rowRef.current}
          open={Boolean(reportable)}
          onClose={() => setActionMenuOpen(false)}
          onClick={(e) => e.stopPropagation()}
          onDoubleClick={(e) => e.stopPropagation()}
          onKeyDown={(e) => e.stopPropagation()}
        >
          {canMenuPin && (
            <MenuItem onClick={() => {
              setActionMenuOpen(false);
              if (canMenuPin) props.onPinMessage(messageObj);
            }}>
              {props.pinned ? "Unpin message" : "Pin message"}
            </MenuItem>
          )}
          <MenuItem onClick={() => {
            setActionMenuOpen(false);
            props.onMessageReport(messageObj, player, {
              phaseName: props.reportPhaseName,
              meetingName: props.reportMeetingName,
            });
          }}>
            Report message
          </MenuItem>
        </Menu>
      )}
      {swipeToReply && <span className="reply-swipe-cue fas fa-reply" aria-hidden="true" />}
      {!isPhoneDevice && !isRightAligned && (
        <div
          className="pin-button-wrapper"
          onClick={() => props.onPinMessage(message)}
        >
          {showThumbtack && (
            <i
              className={thumbtackFaClass}
              style={{ cursor: "pointer", textAlign: "center" }}
            />
          )}
        </div>
      )}
    </div>
  );
});

function WinnersMessage(props) {
  const game = useContext(GameContext);
  const message = props.message;
  const history = props.history;
  const stateViewing = props.stateViewing;

  const winnersInfo = message.winners || {};
  const winnerGroups = winnersInfo.groups || [];
  const winnerPlayersByGroup =
    winnersInfo.playersByGroup || winnersInfo.players || {};
  const winnerMessages = winnersInfo.messages || [];
  const isMafiaGame = game.gameType === "Mafia";

  const stateInfo = history?.states?.[stateViewing];
  const stateName = stateInfo?.name || "Postgame";

  var newspaperTitle = "The Miller Times"; // Default for Postgame
  if (stateName === "Day") {
    newspaperTitle = "Evening News";
  } else if (stateName === "Night") {
    newspaperTitle = "Obituaries";
  } else if (stateName === "Postgame") {
    newspaperTitle = "The Miller Times";
  } else {
    newspaperTitle = "Breaking News";
  }

  // For Mafia games, use the win newspaper format
  if (isMafiaGame && winnerMessages.length > 0) {
    const wins = winnerGroups.map((group, index) => {
      const playerIds = Array.isArray(winnerPlayersByGroup[group])
        ? winnerPlayersByGroup[group]
        : [];
      const groupMessage = winnerMessages[index] || `${group} has won.`;

      // Expand player IDs to full player objects
      const players = playerIds
        .map((playerId) => {
          // Handle both string IDs and player objects
          if (typeof playerId === "string") {
            return game.players[playerId];
          } else {
            // If it's already an object, check if we need to look it up
            const id = playerId.userId || playerId.id;
            return game.players[id] || playerId;
          }
        })
        .filter(Boolean) // Remove undefined/null players
        .map(newspaperPlayer);

      return {
        group: group,
        message: groupMessage,
        players: players,
      };
    });

    return (
      <Newspaper
        title={newspaperTitle}
        timestamp={message.time}
        dayCount={message.dayCount || 0}
        isWin={true}
        wins={wins}
      />
    );
  }

  // For non-Mafia games, use the old format (death message style)
  const wins = winnerGroups.map((group, index) => {
    const groupPlayers = winnerPlayersByGroup[group] || [];
    const groupMessage = winnerMessages[index] || `${group} has won.`;

    return groupPlayers.length > 0
      ? groupPlayers.map((player) => ({
          ...newspaperPlayer(player),
          deathMessage: groupMessage,
          revealMessage: `${player.name} was a member of the ${group}.`,
          lastWill: "",
        }))
      : [
          {
            id: group,
            name: group,
            deathMessage: groupMessage,
            revealMessage: "",
            lastWill: "",
          },
        ];
  });

  const flattenedWins = wins.flat();

  return (
    <Newspaper
      title={newspaperTitle}
      timestamp={message.time}
      dayCount={message.dayCount || 0}
      deaths={flattenedWins}
      isAlignmentReveal={false}
    />
  );
}

export function Timestamp(props) {
  return <span className="time">{formatChatTimestamp(props.time)}</span>;
}

function SpeechInput(props) {
  const game = useContext(GameContext);
  const siteInfo = useContext(SiteInfoContext);
  const socket = props.socket;
  const meetings = props.meetings;
  const selTab = props.selTab;
  const isCurrentState = props.isCurrentState;
  const players = props.players;
  const spectatorChat = !!props.spectatorChat;

  const speechInput = props.speechInput;
  const updateSpeechInput = props.setSpeechInput;
  const draftRevision = useRef(0);
  const setSpeechInput = useCallback((value) => {
    draftRevision.current++;
    updateSpeechInput(value);
  }, [updateSpeechInput]);
  const pendingSpeechRef = useRef(null);
  const completionRef = useRef(null);
  const speechInputRef = useRef(null);

  useLayoutEffect(() => {
    const completion = completionRef.current;
    if (completion?.value === speechInput) {
      speechInputRef.current?.setSelectionRange(completion.caret, completion.caret);
    } else {
      completionRef.current = null;
    }
  }, [speechInput]);

  useEffect(() => {
    completionRef.current = null;
  }, [selTab, game.history?.currentState, game.isSpectator]);
  const [speechDropdownOptions, setSpeechDropdownOptions] = useState([]);
  const [speechDropdownValue, setSpeechDropdownValue] = useState("Say");
  const [lastTyped, setLastTyped] = useState(0);
  const [checkboxOptions, setCheckboxOptions] = useState({});
  const [isDisconnected, setIsDisconnected] = useState(false);
  const [speakCooldown, setSpeakCooldown] = useState({
    until: 0,
    durationMs: 0,
  });
  const [speakCooldownRemainingMs, setSpeakCooldownRemainingMs] = useState(0);
  const lastSpeakCooldownEventAtRef = useRef(0);

  var placeholder = "";

  for (let option of speechDropdownOptions) {
    if (speechDropdownValue === option.id) {
      placeholder = option.placeholder || "";
      break;
    }
  }

  useEffect(() => {
    if (!selTab || !meetings[selTab]) return;

    const speechAbilities = meetings[selTab].speechAbilities || [];
    const newDropdownOptions = [
      {
        label: "Say",
        id: "Say",
        placeholder: spectatorChat ? "to spectators" : "to everyone",
      },
    ];

    for (let ability of speechAbilities) {
      newDropdownOptions.push("divider");

      for (let target of ability.targets) {
        let targetDisplay = target;

        if (ability.targetType === "player")
          targetDisplay = players[target]?.name || target;

        newDropdownOptions.push({
          label: ability.name,
          placeholder: `${ability.verb} ${targetDisplay}`,
          id: `${ability.name}:${target}`,
        });
      }
    }
    if (props.whispersEnabled) {
      newDropdownOptions.push("divider");
      newDropdownOptions.push({
        id: "forceLeak",
        label: "Leak Whispers",
        type: "checkbox",
        value: false,
      });
    }

    setSpeechDropdownOptions(newDropdownOptions);
  }, [selTab, spectatorChat]);

  useEffect(() => {
    if (!lastTyped) return;
    const timeout = setTimeout(() => setLastTyped(0), 1000);
    return () => clearTimeout(timeout);
  }, [lastTyped]);

  const isTyping = Boolean(lastTyped && isCurrentState && selTab &&
    !meetings[selTab]?.anonymous && speechDropdownValue === "Say");
  useEffect(() => {
    if (!isTyping) return;
    socket.send("typing", { meetingId: selTab, isTyping: true });
    return () => socket.send("typing", { meetingId: selTab, isTyping: false });
  }, [isTyping, selTab, socket]);

  useEffect(() => {
    if (
      pendingSpeechRef.current == null ||
      !game.self ||
      !selTab ||
      !isCurrentState
    ) {
      return;
    }

    const meeting = meetings[selTab];
    if (!meeting?.messages?.length) return;

    const pending = pendingSpeechRef.current;
    const lastMessage = meeting.messages[meeting.messages.length - 1];
    const matchesSender =
      lastMessage.senderId === game.self ||
      (pending.anonymous && lastMessage.senderId === "anonymous");

    if (
      pending.meetingId === selTab &&
      !lastMessage.isQuote &&
      lastMessage.id !== pending.previousMessageId &&
      lastMessage.content === pending.content &&
      (!pending.replyTarget || lastMessage.replyTo) &&
      matchesSender
    ) {
      if (pending.draftRevision === draftRevision.current) setSpeechInput("");
      if (pending.replyTarget) {
        game.setReplyTarget((target) => target === pending.replyTarget ? null : target);
      }
      pendingSpeechRef.current = null;
    }
  }, [game.history, game.self, game.setReplyTarget, selTab, isCurrentState, meetings, setSpeechInput]);

  useEffect(() => {
    if (!socket.on) return;

    socket.on("speakCooldown", (info) => {
      if (typeof info !== "object" || info == null) return;
      if (!isCurrentState) return;
      if (info.meetingId && info.meetingId !== selTab) return;

      const sentAt = Number(info.sentAt) || 0;
      if (sentAt > 0) {
        if (sentAt < lastSpeakCooldownEventAtRef.current) return;
        lastSpeakCooldownEventAtRef.current = sentAt;
      }

      const cooldownMs = Math.max(Number(info.cooldownMs) || 0, 0);
      if (!cooldownMs) return;

      const now = Date.now();
      setSpeakCooldown((prev) => {
        const prevRemaining = Math.max(prev.until - now, 0);
        const nextDurationMs = Math.max(prevRemaining, cooldownMs);

        return {
          until: now + nextDurationMs,
          durationMs: nextDurationMs,
        };
      });
    });
  }, [socket, selTab, isCurrentState]);

  useEffect(() => {
    // Cooldown should only apply to the currently selected live meeting.
    setSpeakCooldown({ until: 0, durationMs: 0 });
    setSpeakCooldownRemainingMs(0);
    lastSpeakCooldownEventAtRef.current = 0;
  }, [selTab, isCurrentState]);

  useEffect(() => {
    if (!speakCooldown.until) {
      setSpeakCooldownRemainingMs(0);
      return;
    }

    const updateRemaining = () => {
      const remaining = Math.max(0, speakCooldown.until - Date.now());
      setSpeakCooldownRemainingMs(remaining);
    };

    updateRemaining();
    const interval = setInterval(updateRemaining, 100);

    return () => clearInterval(interval);
  }, [speakCooldown.until]);

  const isSpeakCooldownActive = speakCooldownRemainingMs > 0;
  const speakCooldownSeconds = (speakCooldownRemainingMs / 1000).toFixed(1);
  const speakCooldownProgressPercent = speakCooldown.durationMs
    ? Math.min(
        100,
        Math.max(
          0,
          ((speakCooldown.durationMs - speakCooldownRemainingMs) /
            speakCooldown.durationMs) *
            100
        )
      )
    : 0;
  const speechPlaceholder = isSpeakCooldownActive
    ? `You're typing too fast. Try again in: ${speakCooldownSeconds}s`
    : placeholder;

  const timeoutRef = useRef(null);
  useEffect(() => {
    if (socket.on) {
      socket.on("p", () => {
        setIsDisconnected(false);

        if (timeoutRef.current) {
          clearTimeout(timeoutRef.current);
        }
        timeoutRef.current = setTimeout(() => {
          setIsDisconnected(true);
        }, 15000);

        return () => clearTimeout(timeoutRef.current);
      });
    }
  }, [socket]);

  function onSpeechDropdownChange(value) {
    setSpeechDropdownValue(value);
  }

  function onCheckboxChange(id, value) {
    const tempOptions = { ...checkboxOptions, [id]: value };
    setCheckboxOptions(tempOptions);
  }

  function onSpeechType(e) {
    completionRef.current = null;
    if (isSpeakCooldownActive) return;
    setSpeechInput(e.target.value);

    if (
      e.target.value.length > 0 &&
      (e.target.value[0] !== "/" ||
        e.target.value.slice(0, 4) === "/me " ||
        parseTextEffect(e.target.value)) &&
      meetings[selTab] &&
      !meetings[selTab].anonymous &&
      speechDropdownValue === "Say"
    ) {
      setLastTyped(Date.now());
    } else {
      setLastTyped(0);
    }
  }

  const replyTarget = game.replyTarget;
  const setReplyTarget = game.setReplyTarget;
  useEffect(() => {
    if (!isDisconnected && replyTarget) {
      document.getElementById("speechInput")?.focus();
    }
  }, [isDisconnected, replyTarget]);

  if (isDisconnected) {
    return (
      <Alert severity="error" sx={{ m: 1 }}>
        Disconnected from server. Attempting to reconnect...
      </Alert>
    );
  }

  function onSpeechSubmit(e) {
    if (e.key !== "Tab" || e.shiftKey) completionRef.current = null;
    if (isSpeakCooldownActive) return;

    const bounceLive =
      game.gameType === "Bounce" && !game.finished && game.history.currentState >= 0;
    const returnFocusToBounce = (target) => {
      if (!bounceLive) return;
      target?.blur?.();
      document.querySelector(".bounce-canvas")?.focus?.({ preventScroll: true });
    };

    if (e.key === "Enter" && !e.shiftKey && bounceLive && !speechInput.length) {
      e.preventDefault();
      returnFocusToBounce(e.target);
      return;
    }

    if (e.key === "Enter" && selTab && speechInput.length) {
      setLastTyped(0);
      if (replyTarget?.deliveryMeetingId != null &&
          (replyTarget.deliveryMeetingId !== selTab ||
            replyTarget.currentState !== game.history.currentState)) {
        setReplyTarget(null);
        return;
      }
      // Holding Enter, or pressing it again before the first send comes back,
      // would send the same line twice. Allow it again after a few seconds in
      // case the first was never delivered.
      const pending = pendingSpeechRef.current;
      if (
        e.repeat ||
        (pending &&
          pending.content === speechInput &&
          pending.meetingId === selTab &&
          Date.now() - pending.sentAt < PENDING_SPEECH_RESEND_MS)
      ) {
        e.preventDefault();
        return;
      }

      const abilityInfo = speechDropdownValue.split(":");
      var abilityName = abilityInfo[0];
      var abilityTarget = abilityInfo[1];

      if (abilityName === "Say") abilityName = null;

      const isCommand =
        speechInput[0] === "/" && speechInput.slice(0, 4) !== "/me ";

      if (textIncludesSlurs(speechInput)) {
        socket.send("slurDetected");
        pendingSpeechRef.current = null;
        setSpeechInput("");
      } else {
        if (isCommand) {
          pendingSpeechRef.current = null;
        } else {
          pendingSpeechRef.current = {
            content: speechInput,
            draftRevision: draftRevision.current,
            meetingId: selTab,
            previousMessageId: meetings[selTab]?.messages?.at(-1)?.id,
            sentAt: Date.now(),
            anonymous:
              Boolean(abilityName) || Boolean(meetings[selTab]?.anonymous),
          };
        }

        const reply = buildReplyPayload(replyTarget, {
          meetingId: selTab,
          content: speechInput,
          abilityName,
        });
        if (replyTarget && !reply) {
          pendingSpeechRef.current = null;
          siteInfo.showAlert("Cancel your reply before sending a command or using a speech ability.", "warning");
          return;
        }
        if (reply) {
          pendingSpeechRef.current.replyTarget = replyTarget;
          socket.send("reply", reply);
        } else {
          socket.send("speak", {
            content: speechInput,
            meetingId: selTab,
            abilityName,
            abilityTarget,
            ...checkboxOptions,
          });
        }
        props.setAutoScroll(true);

        if (isCommand) {
          setSpeechInput("");
        }
      }
      if (!e.shiftKey && bounceLive) {
        e.preventDefault();
        returnFocusToBounce(e.target);
      }
    } else if (e.key === "Tab" && !e.shiftKey) {
      // Tab completes a name; Shift+Tab leaves the chat box as usual (back
      // to the messages, which can be replied to with Enter).
      e.preventDefault();
      const input = e.target;
      const caret = input.selectionStart;
      if (caret !== input.selectionEnd) {
        completionRef.current = null;
        return;
      }
      // Do not splice a completion into the middle of an existing word.
      if (caret < speechInput.length && !/\s/.test(speechInput[caret])) {
        completionRef.current = null;
        return;
      }
      const previous = completionRef.current;
      const continuing =
        previous?.value === speechInput && previous.caret === caret;
      const start = continuing
        ? previous.start
        : speechInput.slice(0, caret).search(/\S*$/);
      const word = continuing ? previous.word : speechInput.slice(start, caret);
      const completed = cyclePlayerName(
        word,
        tabCompleteNames({
          players,
          spectators: game.spectators,
          isPregame: game.history?.currentState == -1,
          isSpectator: game.isSpectator,
        }),
        continuing ? previous.completed : undefined
      );
      completionRef.current = null;
      if (completed === undefined) return;
      const replacement =
        completed ||
        (word.toLowerCase() === "@everyone".substring(0, word.length)
          ? "@everyone"
          : null);
      if (!replacement) return;
      const value =
        speechInput.slice(0, start) + replacement + speechInput.slice(caret);
      completionRef.current = {
        word,
        start,
        completed: replacement,
        value,
        caret: start + replacement.length,
      };
      setSpeechInput(value);
    }
  }

  function onEmoteSelected(emote) {
    setSpeechInput(
      speechInput ? `${speechInput.trimRight()} ${emote} ` : `${emote} `
    );
  }

  const replyMessage = replyTarget?.message;
  const replySender =
    replyMessage &&
    (replyMessage.senderId === "anonymous"
      ? "Anonymous"
      : players[replyMessage.senderId]?.name ||
        game.spectators?.[replyMessage.senderId]?.name ||
        "Anonymous");

  return (
    <div className="speech-input-area" data-tutorial="chat-input">
      {replyMessage && (
        <div className="reply-preview">
          <i className="fas fa-reply" />
          <span className="reply-preview-text">
            Replying to <b>{replySender}</b>: {replyMessage.content}
          </span>
          <IconButton
            size="small"
            aria-label="Cancel reply"
            title="Cancel reply (Esc)"
            onClick={() => setReplyTarget(null)}
          >
            <i className="fas fa-times" />
          </IconButton>
        </div>
      )}
      <div className="speech-input-wrapper">
        <Dropdown
          className="speech-dropdown"
          options={speechDropdownOptions}
          onChange={onSpeechDropdownChange}
          onCheckboxChange={onCheckboxChange}
          value={speechDropdownValue}
          anchorOrigin={{ vertical: "top", horizontal: "left" }}
          transformOrigin={{ vertical: "bottom", horizontal: "left" }}
        />
        <div className="speech-input-field-group">
          <TextField
            id="speechInput"
            className="speech-input"
            fullWidth
            aria-autocomplete="none"
            name="MafiaSpeech"
            inputProps={{
              inputMode: "text",
              title: "Formatting: **bold**, *italic*, __underline__, ~~strikethrough~~. Escape markers with a backslash.",
              autoCorrect: "on",
              autoCapitalize: "on",
              autoComplete: "off",
              maxLength: MaxGameMessageLength,
            }}
            value={speechInput}
            placeholder={speechPlaceholder}
            onChange={onSpeechType}
            onKeyDown={onSpeechSubmit}
            inputRef={speechInputRef}
            onBlur={() => {
              completionRef.current = null;
            }}
            onSelect={(e) => {
              const completion = completionRef.current;
              if (
                completion &&
                (e.target.selectionStart !== completion.caret ||
                  e.target.selectionEnd !== completion.caret)
              ) {
                completionRef.current = null;
              }
            }}
            enterKeyHint="done"
            disabled={isSpeakCooldownActive}
            sx={{
              "& .MuiOutlinedInput-root": isSpeakCooldownActive
                ? {
                    animation: "speak-cooldown-pulse 1.2s ease-in-out infinite",
                    "& fieldset": {
                      border: "1px solid rgba(244, 67, 54, 0.75) !important",
                    },
                    "&:hover fieldset": {
                      border: "1px solid rgba(244, 67, 54, 0.9) !important",
                    },
                    "&.Mui-focused fieldset": {
                      border: "1px solid rgba(244, 67, 54, 0.95) !important",
                    },
                  }
                : {
                    "& fieldset": { border: "none" },
                  },
              "& .MuiFormHelperText-root": isSpeakCooldownActive
                ? { color: "rgba(244, 67, 54, 0.9)", marginTop: "4px" }
                : {},
              input: { color: "var(--scheme-color-text)" },
            }}
          />
          {isSpeakCooldownActive && (
            <div className="speech-cooldown-progress">
              <div
                className="speech-cooldown-progress-fill"
                style={{ width: `${speakCooldownProgressPercent}%` }}
              />
            </div>
          )}
        </div>
        <EmotePicker
          className="speech-dropdown"
          players={players}
          onEmoteSelected={onEmoteSelected}
        />
      </div>
    </div>
  );
}

export function SideMenu({
  title,
  lockIcon,
  content,
  scrollable,
  expanded,
  onChange,
  isAccordionMenu = false,
  mountOnEnter = false,
  defaultExpanded = false,
  disabled = false,
  contentPadding = "8px 16px",
  flex = undefined,
}) {
  const handleToggle = () => {
    if (!disabled && onChange) {
      onChange();
    }
  };

  if (!isAccordionMenu) {
    return (
      <div
        className={`side-menu ${scrollable ? "scrollable" : ""}`}
        style={{ flex: flex }}
      >
        <Stack
          direction="row"
          spacing={1}
          className="title-box"
          sx={{
            alignItems: "center",
            p: 1,
            bgcolor: "var(--scheme-color-background)",
          }}
        >
          {lockIcon}
          {title}
        </Stack>
        <div className="side-menu-content">{content}</div>
      </div>
    );
  }

  return (
    <Accordion
      className={`side-menu ${scrollable ? "scrollable" : ""}`}
      defaultExpanded={defaultExpanded}
      expanded={expanded}
      slotProps={{ transition: { mountOnEnter } }}
      disableGutters
      onChange={handleToggle}
      disabled={disabled}
      sx={{
        flex: flex,
        backgroundColor: "var(--scheme-color)",
      }}
    >
      <AccordionSummary
        sx={{
          backgroundColor: "var(--scheme-color-background)",
        }}
      >
        <Typography>
          {lockIcon}&nbsp;{title}
        </Typography>
      </AccordionSummary>
      <AccordionDetails
        className="side-menu-content"
        sx={{
          padding: contentPadding, // Adjust padding inside the expanded section
        }}
      >
        {content}
      </AccordionDetails>
    </Accordion>
  );
}

export function PlayerRows({ players, className = "", renderMarker, renderRowEnd }) {
  const game = useContext(GameContext);
  const user = useContext(UserContext);
  const theme = useTheme();
  const accessibleNameColors = user.settings?.accessibleNameColors;

  const {
    gameType,
    history,
    setup,
    stateViewing,
    rolePredictions,
    toggleRolePrediction,
    isolationEnabled,
    togglePlayerIsolation,
    isolatedPlayers,
    readyCheckInfo,
    kudos,
    hostId,
  } = game;
  const kudosIds = kudosAwardedIds(kudos);

  const stateViewingInfo = history.states[stateViewing];

  const isPlayerIsolated = (playerId) => isolatedPlayers.has(playerId);

  const rows = players.map((player) => {
    const isolationCheckbox = isolationEnabled && (
      <input
        type="checkbox"
        checked={isPlayerIsolated(player.id)}
        onChange={() => togglePlayerIsolation(player.id)}
      />
    );

    const rolePrediction = rolePredictions[player.id];
    const roleToShow = rolePrediction
      ? rolePrediction
      : stateViewingInfo.roles[player.id];

    const readyCheck = readyCheckInfo?.active;
    const isReady = readyCheck && readyCheckInfo.readyPlayers[player.id];

    return (
      <RosterRow
        className={className}
        key={player.id}
        participant={player}
        hasRoleColumn={stateViewing !== -1}
        style={readyCheck ? {
          boxShadow: isReady ? "inset 4px 0 0 #4caf50" : "inset 4px 0 0 #e02626",
          backgroundColor: isReady ? "#4caf500c" : "#e026260c",
          transition: "background-color 0.2s, box-shadow 0.2s",
          display: "flex", 
          alignItems: "center",
          width: "100%",
          paddingLeft: "10px",
          paddingRight: "8px"
        } : {}}
      >
        {isolationCheckbox}
        {stateViewing !== -1 && renderMarker ? (
          renderMarker(player)
        ) : (
          stateViewing !== -1 && (
            <>
              <RoleMarkerToggle
                playerId={player.id}
                setup={setup}
                toggleRolePrediction={toggleRolePrediction}
              />
              <RoleCount
                role={roleToShow}
                key={roleToShow}
                gameType={gameType}
                showPopover
                otherRoles={setup?.roles}
              />
            </>
          )
        )}
        {(() => {
          const nameWithAvatar = (
            <NameWithAvatar
              {...playerNameWithAvatarProps(player, {
                user,
                theme,
                square: true,
              })}
              dead={className === "dead"}
              noLink={stateViewing >= 0 && game.options.anonymousGame}
              includeMiniprofile
            />
          );
          if (!player.kudos && !kudosIds.includes(player.id))
            return nameWithAvatar;
          // Kudos badge on the avatar's bottom-right corner.
          return (
            <Box
              sx={{
                position: "relative",
                display: "flex",
                alignItems: "center",
                flexGrow: 1,
                minWidth: 0,
              }}
            >
              {nameWithAvatar}
              <KudosIcon
                size={18}
                sx={{
                  position: "absolute",
                  left: 26,
                  bottom: -2,
                  borderRadius: "50%",
                  backgroundColor: "background.paper",
                }}
              />
            </Box>
          );
        })()}
        {hostId && player.userId === hostId && (
          <Tooltip title="Host" arrow>
            <i
              className="fas fa-crown"
              aria-label="Host"
              style={{ color: "#FFD700", fontSize: "16px", marginLeft: "6px", flexShrink: 0 }}
            />
          </Tooltip>
        )}
        {readyCheck && (
          <Box sx={{ marginLeft: "auto", display: "flex", alignItems: "center" }}>
            {isReady ?
              (<Tooltip title="Ready" arrow>
                <i className="fas fa-check-circle" style={{ color: "#4caf50", fontSize: "1.2rem" }} />
              </Tooltip>)
            : (<Tooltip title="Not Ready" arrow>
                <i className="fas fa-times-circle" style={{ color: "#e02626", fontSize: "1.2rem" }} />
              </Tooltip>)
            }
          </Box>
        )}
        {!readyCheck && renderRowEnd && (
          <Box sx={{ marginLeft: "auto", display: "flex", alignItems: "center" }}>
            {renderRowEnd(player)}
          </Box>
        )}
      </RosterRow>
    );
  });

  return rows;
}

export function PlayerList(props) {
  const isPhoneDevice = useIsPhoneDevice();
  const { renderMarker, renderRowEnd } = props;
  const game = useContext(GameContext);

  const history = game.history;
  const stateViewingInfo = history.states[game.stateViewing];
  const orderedPlayers = getOrderedPlayers(game.players);
  const alivePlayers = orderedPlayers.filter(
    (p) => !stateViewingInfo.dead[p.id] && !stateViewingInfo.exorcised[p.id] && !p.left
  );
  const deadPlayers = orderedPlayers.filter(
    (p) =>
      stateViewingInfo.dead[p.id] &&
      !p.left &&
      !stateViewingInfo.exorcised[p.id]
  );
  const exorcisedPlayers = orderedPlayers.filter(
    (p) => stateViewingInfo.exorcised[p.id] && !p.left
  );

  const title = (
    <Stack
      direction="row"
      spacing={1}
      useFlexGap
      sx={{
        width: "100%",
        flexWrap: "wrap",
        alignItems: "center",
      }}
    >
      <Typography>Players</Typography>
      {game.isOmniscientSpectator && (
        <Tooltip title="Developer view: you can see every meeting, vote, whisper, private message and true role in this Testing lobby game. Players cannot see this.">
          <Chip
            className="omniscient-spectator-chip"
            size="small"
            color="warning"
            icon={<i className="fas fa-eye" style={{ marginLeft: 8 }} />}
            label="Dev view"
          />
        </Tooltip>
      )}
      {!isPhoneDevice && <PregameSeatActions />}
      <Box sx={{ marginLeft: "auto !important" }}>
        <PlayerCount
          game={game}
          gameId={game.gameId}
          anonymousGame={game.options.anonymousGame}
          status={"In Progress"}
          numSlotsTaken={
            Object.values(game.players).filter((p) => !p.left).length
          }
          spectatingAllowed={game.options.spectating}
          spectatorCount={game.spectatorCount}
        />
      </Box>
    </Stack>
  );

  return (
    <SideMenu
      title={title}
      scrollable
      content={
        <div className="player-list" data-tutorial="player-list">
          <PlayerRows
            players={alivePlayers}
            renderMarker={renderMarker}
            renderRowEnd={renderRowEnd}
          />
          {deadPlayers.length > 0 && (
            <div className="section-title">
              <i className="fas fa-skull" />
              Graveyard
            </div>
          )}
          <PlayerRows
            players={deadPlayers}
            className="dead"
            renderMarker={renderMarker}
            renderRowEnd={renderRowEnd}
          />
          {exorcisedPlayers.length > 0 && (
            <div className="section-title">
              <i className="fas fa-skull" />
              Underworld
            </div>
          )}
          <PlayerRows
            players={exorcisedPlayers}
            className="dead"
            renderMarker={renderMarker}
            renderRowEnd={renderRowEnd}
          />
          <SpectatorRows />
          <RehostInvite priority={2} />
        </div>
      }
    />
  );
}

export function SpectatorRows() {
  const game = useContext(GameContext);
  const user = useContext(UserContext);
  const theme = useTheme();
  const watching = visibleSpectatorList(game.spectators, {
    currentState: game.history?.currentState,
    stateViewing: game.stateViewing,
    review: game.review,
    isSpectator: game.isSpectator,
  });
  if (watching.length === 0) return null;

  return (
    <div className="pregame-spectators">
      <div className="section-title">
        <i className="fas fa-eye" />
        Spectators
      </div>
      {watching.map((spectator) => (
        <RosterRow participant={spectator} className="pregame-spectator" key={spectator.id}>
          <NameWithAvatar
            {...playerNameWithAvatarProps(spectator, {
              user,
              theme,
              square: true,
            })}
            includeMiniprofile
          />
        </RosterRow>
      ))}
    </div>
  );
}

export function OptionsList() {
  const game = useContext(GameContext);
  const gameOptions = game.options.gameTypeOptions;

  if (game.history.currentState !== -1) {
    return <></>;
  }

  const formatOptionName = (optionName) => {
    const words = optionName.split(/(?=[A-Z])/);
    const formattedWords = words.map((word, index) => {
      if (index === 0) {
        return word.charAt(0).toUpperCase() + word.slice(1);
      } else {
        return ` ${word.charAt(0).toUpperCase() + word.slice(1)}`;
      }
    });
    return formattedWords.join("");
  };

  const formatOptionValue = (optionValue) => {
    if (typeof optionValue === "boolean") {
      return optionValue ? "Enabled" : "Disabled";
    }
    return optionValue;
  };

  return (
    <SideMenu
      title="Options"
      scrollable
      content={
        <table className="options-table">
          <tbody>
            {Object.entries(gameOptions).map(([optionName, optionValue]) => (
              <tr key={optionName}>
                <td className="option-name">{formatOptionName(optionName)}:</td>
                <td className="option-value">
                  {formatOptionValue(optionValue)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      }
    />
  );
}

function createActionDescriptor(meeting, baseProps, style) {
  if (!meeting) return null;

  const props = { ...baseProps, meeting };

  if (style && Object.keys(style).length > 0) props.style = style;

  switch (meeting.inputType) {
    case "player":
    case "boolean":
    case "role":
    case "alignment":
    case "custom":
    case "customBoolean":
    case "AllRoles":
    case "select":
      return {
        key: meeting.id,
        Component: ActionSelect,
        props,
      };
    case "button":
      return {
        key: meeting.id,
        Component: ActionButton,
        props,
      };
    case "profileAssignment":
      return {
        key: meeting.id,
        Component: ActionProfileAssignment,
        props,
      };
    case "text":
      return {
        key: meeting.id,
        Component: ActionText,
        props,
      };
    case "imageButtons":
      return {
        key: meeting.id,
        Component: ActionImageButtons,
        props,
      };
    case "playingCardButtons":
      return {
        key: meeting.id,
        Component: PlayingCardButtons,
        props,
      };
    case "actionSeparatingText":
      return {
        key: meeting.id,
        Component: ActionSeparatingText,
        props,
      };
    case "showAllOptions":
      return {
        key: meeting.id,
        Component: ActionSelectShowAllOptions,
        props,
      };
    default:
      return {
        key: meeting.id,
        Component: ActionSelect,
        props,
      };
  }
}

export function buildActionDescriptors({
  meetings = {},
  baseActionProps,
  actionStyle = {},
  inventoryActionStyle = {},
}) {
  const regularActionDescriptors = [];
  const inventoryActionDescriptors = {};

  Object.values(meetings).forEach((meeting) => {
    if (!meeting.voting || meeting.finished) return;

    const descriptor = createActionDescriptor(
      meeting,
      baseActionProps,
      meeting.itemId ? inventoryActionStyle : actionStyle
    );

    if (!descriptor) return;

    if (meeting.itemId && meeting.itemIsTrueItem) {
      if (!inventoryActionDescriptors[meeting.itemId]) {
        inventoryActionDescriptors[meeting.itemId] = [];
      }
      inventoryActionDescriptors[meeting.itemId].push(descriptor);
    } else {
      regularActionDescriptors.push(descriptor);
    }
  });

  return {
    regularActionDescriptors,
    inventoryActionDescriptors,
  };
}

export function ActionList({
  title = "Actions",
  actionStyle = {},
  descriptors,
  meetingFilter,
  hideIfEmpty = false,
  scrollable = true,
  bare = false,
  className,
}) {
  const game = useContext(GameContext);

  const currentlyViewedState = game.history.states[game.stateViewing];
  const meetings = currentlyViewedState ? currentlyViewedState.meetings : {};

  const baseActionProps = useMemo(
    () => ({
      socket: game.socket,
      players: game.players,
      self: game.self,
      history: game.history,
      stateViewing: game.stateViewing,
    }),
    [game.socket, game.players, game.self, game.history, game.stateViewing]
  );

  let regularActionDescriptors = descriptors;

  if (!regularActionDescriptors) {
    const filteredMeetings = meetingFilter
      ? Object.fromEntries(
          Object.entries(meetings || {}).filter(([, m]) => meetingFilter(m))
        )
      : meetings;

    const descriptorResult = buildActionDescriptors({
      meetings: filteredMeetings,
      baseActionProps,
      actionStyle,
      inventoryActionStyle: actionStyle,
    });

    regularActionDescriptors = descriptorResult.regularActionDescriptors;
    const inventoryDescriptors = Object.values(
      descriptorResult.inventoryActionDescriptors || {}
    );
    if (inventoryDescriptors.length > 0) {
      regularActionDescriptors = regularActionDescriptors.concat(
        inventoryDescriptors.flat()
      );
    }
  }

  // "Kudos Awarded:" list at the top of the (main) Actions panel, shown only
  // once someone has been awarded kudos.
  const showKudos = !bare && kudosAwardedIds(game.kudos).length > 0;

  if (
    hideIfEmpty &&
    !showKudos &&
    (!regularActionDescriptors || regularActionDescriptors.length === 0)
  ) {
    // Kick-only lists still host the rehost invite in games without a main list
    return bare ? null : <RehostInvite priority={1} />;
  }

  const actionElements = (regularActionDescriptors || []).map(
    ({ Component, props, key }) => <Component key={key} {...props} />
  );

  if (bare) {
    return (
      <div className={`action-list ${className || ""}`.trim()}>
        {actionElements}
      </div>
    );
  }

  return (
    <SideMenu
      scrollable={scrollable}
      title={
        <UnresolvedActionCount>{title || "Actions"}</UnresolvedActionCount>
      }
      content={
        <div className="action-list">
          {showKudos && <KudosPanel />}
          {actionElements}
          <RehostInvite priority={meetingFilter ? 1 : 0} />
        </div>
      }
    />
  );
}

function Inventory({ items, actionsByItemId, gameType, metadataByName }) {
  const columns = 5;
  const minimumRows = 2;
  const safeItems = Array.isArray(items) ? items : [];
  const itemCount = safeItems.length;
  const rowsNeeded = itemCount > 0 ? Math.ceil(itemCount / columns) : 0;
  const totalRows = Math.max(minimumRows, rowsNeeded);
  const slotsCount = totalRows * columns;

  const slots = [];

  for (let i = 0; i < slotsCount; i++) {
    const item = safeItems[i];
    const itemId = item?.id;
    const metadata = item ? metadataByName?.[item.name] : null;
    slots.push(
      <InventorySlot
        key={item ? itemId : `inventory-slot-${i}`}
        item={item}
        metadata={metadata}
        gameType={gameType}
        actionDescriptors={itemId ? actionsByItemId[itemId] || [] : []}
      />
    );
  }

  return <div className="inventory-grid">{slots}</div>;
}

export function InventoryPanel({
  show,
  items,
  actionsByItemId,
  gameType,
  accordion = true,
}) {
  const siteInfo = useContext(SiteInfoContext);
  const itemCount = Array.isArray(items) ? items.length : 0;
  const [expanded, setExpanded] = useState(itemCount > 0);
  const prevItemCount = useRef(itemCount);

  useEffect(() => {
    if (prevItemCount.current === 0 && itemCount > 0) {
      setExpanded(true);
    }
    prevItemCount.current = itemCount;
  }, [itemCount]);

  const metadataByName = useMemo(() => {
    const map = {};
    const gameItems = siteInfo?.items?.[gameType] || [];

    for (const entry of gameItems) {
      const value = {
        name: entry.name,
        description: entry.description,
        tags: entry.tags,
        internal: entry.internal,
        icon: entry.icon,
      };

      map[entry.name] = value;

      if (Array.isArray(entry.internal)) {
        for (const alias of entry.internal) {
          map[alias] = value;
        }
      }
    }

    return map;
  }, [siteInfo?.items, gameType]);

  if (!show) return null;

  const title = (
    <span data-tutorial="inventory-header">
      <InventoryCountBadge count={itemCount}>Inventory</InventoryCountBadge>
    </span>
  );

  return (
    <SideMenu
      title={title}
      isAccordionMenu={accordion}
      expanded={expanded}
      onChange={() => setExpanded((e) => !e)}
      content={
        <div className="inventory-section">
          <Inventory
            items={items}
            actionsByItemId={actionsByItemId}
            gameType={gameType}
            metadataByName={metadataByName}
          />
        </div>
      }
    />
  );
}

function InventorySlot({ item, metadata, actionDescriptors, gameType }) {
  const active = useViewActive();
  const [anchorEl, setAnchorEl] = useState(null);
  const [tooltipOpen, setTooltipOpen] = useState(false);
  const hasActions = actionDescriptors && actionDescriptors.length > 0;

  useEffect(() => {
    if (!hasActions) {
      setAnchorEl(null);
    }
    setTooltipOpen(false);
  }, [hasActions, item?.id]);

  const handleClick = (event) => {
    if (!hasActions) return;
    setTooltipOpen(false);
    setAnchorEl(event.currentTarget);
  };

  const handleClose = () => setAnchorEl(null);
  const handleTooltipOpen = () => {
    if (item) setTooltipOpen(true);
  };
  const handleTooltipClose = () => setTooltipOpen(false);

  const open = active && Boolean(anchorEl);
  useEffect(() => {
    if (!active) setAnchorEl(null);
  }, [active]);
  const iconTargetName = metadata?.icon || metadata?.name || item?.name;
  const iconClass =
    iconTargetName && gameType
      ? `inventory-icon item ${getInventoryItemClass(gameType, iconTargetName)}`
      : "inventory-icon";

  const tooltipName = metadata?.name || item?.name;
  const tooltipDescription = metadata?.description;

  const tooltipTitle =
    item != null ? (
      <InventoryTooltipContent
        name={tooltipName}
        description={tooltipDescription}
      />
    ) : (
      ""
    );

  // The meetings this item opens, so the tutorial can point at the item.
  const itemMeetings = hasActions
    ? actionDescriptors
        .map((d) => d.props && d.props.meeting && d.props.meeting.name)
        .filter(Boolean)
        .join("|")
    : undefined;

  const cell = (
    <div
      data-item-meetings={itemMeetings}
      className={`inventory-cell ${
        item ? "inventory-cell--filled" : "inventory-cell--empty"
      } ${hasActions ? "inventory-cell--interactive" : ""}`}
    >
      <button
        type="button"
        className="inventory-cell-button"
        onClick={handleClick}
        disabled={!hasActions}
        title={tooltipName || item?.name || undefined}
      >
        {item && <div className={iconClass} />}
      </button>
    </div>
  );

  return (
    <>
      {item ? (
        <Tooltip
          arrow
          placement="top"
          title={tooltipTitle}
          open={tooltipOpen}
          onOpen={handleTooltipOpen}
          onClose={handleTooltipClose}
          disableFocusListener
          disableTouchListener
          enterDelay={150}
        >
          <span style={{ display: "inline-flex" }}>{cell}</span>
        </Tooltip>
      ) : (
        cell
      )}
      {hasActions && (
        <Popover
          open={open}
          anchorEl={anchorEl}
          onClose={handleClose}
          anchorOrigin={{
            vertical: "bottom",
            horizontal: "left",
          }}
          transformOrigin={{
            vertical: "top",
            horizontal: "left",
          }}
          disableRestoreFocus
          slotProps={{
            paper: {
              sx: {
                p: 1,
                maxWidth: 320,
                backgroundColor: "background.paper",
                boxShadow: 3,
              },
            },
          }}
        >
          <Stack spacing={1}>
            {actionDescriptors.map(({ Component, props, key }) => (
              <Component key={key} {...props} />
            ))}
          </Stack>
        </Popover>
      )}
    </>
  );
}

function getInventoryItemClass(gameType, itemName) {
  if (!itemName) return "";

  const sanitizedName = itemName
    .replace(/[^a-zA-Z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

  return `item-${gameType}-${sanitizedName}`;
}

function InventoryCountBadge({ count, children }) {
  const hideBadge = count === 0;

  return (
    <Badge
      badgeContent={count}
      color="primary"
      invisible={hideBadge}
      sx={{
        "& .MuiBadge-badge": {
          transform: "scale(1) translate(100%, -50%)",
        },
      }}
    >
      {children}
    </Badge>
  );
}

function InventoryTooltipContent({ name, description }) {
  if (!name) return <></>;

  return (
    <Stack spacing={0.5}>
      <Typography variant="subtitle2" fontWeight="bold">
        {name}
      </Typography>
      {description ? (
        <Typography variant="body2" sx={{ whiteSpace: "normal" }}>
          {description}
        </Typography>
      ) : null}
    </Stack>
  );
}

function ActionSelect(props) {
  const [meeting, history, stateViewing, isCurrentState, notClickable, onVote] =
    useAction(props);
  const [selectVisible, setSelectVisible] = useState(true);
  const game = useContext(GameContext);
  const user = useContext(UserContext);

  const currentGameType = game?.gameType || meeting?.gameType || "Mafia";
  const hyphenatedGameType = useMemo(
    () => hyphenDelimit(currentGameType),
    [currentGameType]
  );

  const showRoleIcons =
    meeting.inputType === "role" || meeting.inputType === "AllRoles";
  const meetingRoleSkin =
    meeting?.displayOptions?.roleSkin || meeting?.roleSkin || null;

  const roleSkinByRole = useMemo(() => {
    if (!showRoleIcons) return {};
    const rawSkins = user?.settings?.roleSkins;

    if (typeof rawSkins !== "string") return {};

    return rawSkins.split(",").reduce((acc, entry) => {
      const [roleName, skin] = entry.split(":");

      if (roleName && skin) {
        acc[roleName] = skin;
      }

      return acc;
    }, {});
  }, [showRoleIcons, user?.settings?.roleSkins]);

  const buildRoleOptionLabel = useCallback(
    (displayValue, rawTarget) => {
      if (!showRoleIcons) {
        return displayValue;
      }

      const labelText = Array.isArray(displayValue)
        ? displayValue.join(", ")
        : displayValue;

      const candidateRole =
        typeof rawTarget === "string" && rawTarget.length > 0
          ? rawTarget
          : Array.isArray(displayValue)
          ? displayValue[0]
          : displayValue;

      if (
        typeof candidateRole !== "string" ||
        candidateRole.trim().length === 0
      ) {
        return labelText;
      }

      const trimmedRoleName = candidateRole.trim();

      if (
        trimmedRoleName === "*" ||
        trimmedRoleName === "*magus" ||
        trimmedRoleName.toLowerCase() === "none"
      ) {
        return labelText;
      }

      const iconRoleName = trimmedRoleName.split(":")[0];

      if (!iconRoleName) {
        return labelText;
      }

      const skin = roleSkinByRole[iconRoleName] || meetingRoleSkin || "vivid";

      const roleClass = `${hyphenatedGameType}-${hyphenDelimit(iconRoleName)}`;

      return (
        <Stack
          direction="row"
          spacing={1}
          alignItems="center"
          className="action-select-role-option"
        >
          <span
            className={`role role-icon-${skin}-${roleClass}`}
            style={{ flexShrink: 0 }}
          />
          <span>{labelText}</span>
        </Stack>
      );
    },
    [showRoleIcons, roleSkinByRole, hyphenatedGameType, meetingRoleSkin]
  );

  const targetOptions = randomizeMeetingTargetsWithSeed({
    targets: meeting.targets,
    seed: meeting.id,
    playerIds: Object.values(props?.players).map((player) => player.id),
  }).map((target) => {
    const displayValue = getTargetDisplay(target, meeting, props.players);

    return {
      id: target,
      label: buildRoleOptionLabel(displayValue, target),
    };
  });

  function onSelectVote(sel) {
    onVote(sel);
  }

  // A hidden target is still a vote. Unvoting a single-target meeting does
  // not require revealing or reselecting that target in the dropdown.
  // This per-player flag is computed before anonymous vote IDs are serialized.
  const hasOwnVote = meeting.playerHasVoted;
  const showUnvote = !meeting.multi && hasOwnVote;
  const canUnvote =
    showUnvote &&
    !notClickable &&
    meeting.canUnvote &&
    !meeting.noUnvote &&
    !(meeting.instant && !meeting.instantButChangeable) &&
    !game.isTutorial;

  function onUnvote() {
    if (!canUnvote) return;
    props.socket.send("unvote", { meetingId: meeting.id });
  }

  useEffect(() => {
    if (notClickable && meeting.hideAfterVote) {
      setSelectVisible(false);
    }
  }, [notClickable]);

  if (!selectVisible) return null;

  // Client side vote counting logic
  const shouldDisplayCounters = meeting.displayVoteCounter;
  const noOneDisplayName = meeting.noOneDisplayName
    ? meeting.noOneDisplayName
    : NO_ONE_NAME;
  const canVoteNoOne =
    meeting.targets &&
    Array.isArray(meeting.targets) &&
    meeting.targets.includes("*");
  const canVoteMagus =
    meeting.targets &&
    Array.isArray(meeting.targets) &&
    meeting.targets.includes("*magus");
  const voteCounts = new Map();
  var highestVoteCount = 0;
  var noOneHasMostVotes = false;

  if (shouldDisplayCounters) {
    // Tally the votes per player
    for (const member of Object.values(meeting.members)) {
      var selections = getTargetDisplay(
        meeting.votes[member.id],
        meeting,
        props.players
      );
      for (let selection of selections) {
        if (!voteCounts.has(selection)) {
          voteCounts.set(selection, 0);
        }
        voteCounts.set(selection, voteCounts.get(selection) + 1);
      }
    }

    // Determine the highest number of votes - these counters will appear red
    for (const value of voteCounts.values()) {
      if (value > highestVoteCount) {
        highestVoteCount = value;
      }
    }

    if (
      voteCounts.has(noOneDisplayName) &&
      voteCounts.get(noOneDisplayName) === highestVoteCount
    ) {
      noOneHasMostVotes = true;
    }
  }

  // Create a mapping from member IDs to "User X" format for consistent display
  // when votes are hidden (VoteBlind scenario)
  const memberIdToUserNumber = new Map();
  const membersArray = Object.values(meeting.members);
  membersArray.forEach((member, index) => {
    memberIdToUserNumber.set(member.id, index + 1);
  });

  const rowItems = Object.values(meeting.members).map((member) => {
    const player = props.players[member.id];
    const voteValue = meeting.votes[member.id];

    // Check if vote exists but target is hidden (null means hidden target)
    // undefined means no vote, null means vote exists but target is hidden
    const hasVoted = voteValue !== undefined;
    const isVoteHidden = voteValue === null;

    let selection = [];
    if (!isVoteHidden && voteValue !== undefined && voteValue !== null) {
      selection = getTargetDisplay(voteValue, meeting, props.players);
    }

    // Determine display name
    // When vote target is hidden (VoteBlind scenario), show "User X" instead of real name
    let name = null;
    if (isVoteHidden) {
      // When vote is hidden, show "User X" format
      name = `User ${memberIdToUserNumber.get(member.id)}`;
    } else if (player) {
      // Normal case: show player's real name
      name = player.name;
    } else {
      // Fallback for anonymous members without hidden votes
      name = "Anonymous";
    }

    return {
      id: member.id,
      name: name,
      canVote: member.canVote,
      selection: selection,
      isVoteHidden: isVoteHidden,
      hasVoted: hasVoted,
    };
  });

  // In a meeting where players are targets, a "special" target is anything that's not a player
  // includes "Condemn No One", "Declare Magus Game"
  var displayingSpecialTarget = false;

  var displayingNoOneTarget = false;
  var displayingMagusTarget = false;

  // Also show how many people are voting noOneDisplayName if applicable
  if (shouldDisplayCounters && canVoteNoOne) {
    displayingSpecialTarget = true;
    displayingNoOneTarget = true;
  }

  // Also show how many people are voting MAGUS_NAME if applicable
  if (shouldDisplayCounters && canVoteMagus) {
    displayingSpecialTarget = true;
    displayingMagusTarget = true;
  }

  // Start displaying the special targets after the divider to keep them visually separate
  if (displayingSpecialTarget) {
    rowItems.push("divider");
  }

  if (displayingNoOneTarget) {
    rowItems.push({
      id: "*",
      name: noOneDisplayName,
      canVote: false,
      selection: [],
    });
  }

  if (displayingMagusTarget) {
    rowItems.push({
      id: "*magus",
      name: MAGUS_NAME,
      canVote: false,
      selection: [],
    });
  }

  return (
    <Box
      className="action" data-meeting-name={props.meeting && props.meeting.name}
      sx={{
        display: "flex",
        flexDirection: "column",
        alignItems: "flex-start",
        gap: 2,
        p: 2,
        borderRadius: 2,
        bgcolor: "background.paper",
        boxShadow: 3,
        ...props.style,
      }}
    >
      <Box sx={{ display: "flex", justifyContent: "center", width: "100%" }}>
        <Dropdown
          className={`action-dropdown ${notClickable ? "not-clickable" : ""}`}
          options={targetOptions}
          value={null}
          onChange={onSelectVote}
          icon={
            <>
              <Typography>{meeting.actionName}</Typography>{" "}
              <i className="fas fa-angle-down dropdown-arrow" />
            </>
          }
          anchorOrigin={{ vertical: "bottom", horizontal: "left" }}
          transformOrigin={{ vertical: "top", horizontal: "left" }}
        />
        {showUnvote && (
          <Button
            type="button"
            size="small"
            disabled={!canUnvote}
            onClick={onUnvote}
            aria-label={`Unvote ${meeting.actionName}`}
            sx={{ ml: 1, flexShrink: 0 }}
          >
            Unvote
          </Button>
        )}
      </Box>

      <Box className="votes" sx={{ width: "100%" }}>
        {rowItems.map((rowItem) => {
          if (rowItem === "divider") {
            // if the row item is just the string "divider" then short circuit and render a divider
            return (
              <Divider
                key={"divider"}
                direction="horizontal"
                sx={{
                  marginBottom: 1,
                }}
              />
            );
          }

          const rowIsNoOne = rowItem.name === noOneDisplayName;
          const rowIsSpecial = rowItem.id.startsWith("*");

          var voteCount = 0;
          if (rowItem.name && voteCounts.has(rowItem.name)) {
            voteCount = voteCounts.get(rowItem.name);
          }
          const hasHighestVoteCount =
            voteCount != 0 &&
            voteCount == highestVoteCount &&
            (!noOneHasMostVotes || rowIsNoOne);

          if (
            !rowItem.canVote &&
            meeting.displayOptions.disableShowDoesNotVote
          ) {
            return null;
          }

          var voteCountStyle = null;
          if (hasHighestVoteCount) {
            if (rowIsSpecial) {
              voteCountStyle = { backgroundColor: "#487a28" };
            } else {
              voteCountStyle = { backgroundColor: "#bd4c4c" };
            }
          } else {
            voteCountStyle = { backgroundColor: "#4c7dbd" };
          }

          const nameColor = rowIsSpecial ? "text.disabled" : "primary.main";

          return (
            <Box
              key={rowItem.id}
              className={`vote ${meeting.multi ? "multi" : ""}`}
              sx={{ display: "flex", flexDirection: "column", gap: 1 }}
            >
              {shouldDisplayCounters && (
                <div className="vote-count" style={voteCountStyle}>
                  {voteCount}
                </div>
              )}
              <Typography
                component="button"
                type="button"
                className="voter voter-btn"
                disabled={notClickable}
                onClick={() => onSelectVote(rowItem.id)}
                sx={{
                  cursor: notClickable ? "default" : "pointer",
                  fontWeight: "bold",
                  color: nameColor,
                  background: "none",
                  border: "none",
                  font: "inherit",
                  textAlign: "left",
                  padding: 0,
                  "&.Mui-disabled": {
                    color: nameColor,
                    opacity: 1,
                  },
                }}
              >
                {rowItem.name}
              </Typography>
              {!rowItem.canVote && !rowIsSpecial && (
                <Typography className="selection" sx={{ color: "primary.main" }}>
                  does not vote
                </Typography>
              )}
              {rowItem.canVote && rowItem.hasVoted && (
                <Typography sx={{ color: "primary.main" }}>votes</Typography>
              )}
              {rowItem.canVote && rowItem.selection.length > 0 && (
                <Typography className="selection" sx={{ color: "primary.main" }}>
                  {rowItem.selection.join(", ")}
                </Typography>
              )}
              {rowItem.canVote &&
                rowItem.isVoteHidden &&
                rowItem.selection.length === 0 && (
                  <Typography
                    className="selection"
                    sx={{ fontStyle: "italic", opacity: 0.7 }}
                  >
                    (target hidden)
                  </Typography>
                )}
            </Box>
          );
        })}
      </Box>
    </Box>
  );
}

function ActionProfileAssignment(props) {
  const [meeting, history, stateViewing, isCurrentState, notClickable, onVote] =
    useAction(props);

  const contestants = meeting?.displayOptions?.contestants || [];
  const profileNames = meeting?.displayOptions?.profileNames || [];

  // Reconstruct the current selections from meeting.votes (single host voter).
  const voteValue = meeting.votes?.[props.self];
  const latestPick =
    typeof voteValue === "string"
      ? voteValue
      : Array.isArray(voteValue)
      ? voteValue[voteValue.length - 1]
      : null;

  // Track all selections locally since the server only keeps the last vote target.
  const [selections, setSelections] = useState({});

  useEffect(() => {
    if (!latestPick || typeof latestPick !== "string") return;
    const sepIdx = latestPick.indexOf(":");
    if (sepIdx < 0) return;
    const contestantId = latestPick.slice(0, sepIdx);
    const profileName = latestPick.slice(sepIdx + 1);
    setSelections((prev) =>
      prev[contestantId] === profileName
        ? prev
        : { ...prev, [contestantId]: profileName }
    );
  }, [latestPick]);

  function handlePick(contestantId, profileName) {
    if (notClickable) return;
    // Clear duplicates locally: if another contestant had this profile, remove it.
    setSelections((prev) => {
      const next = { ...prev };
      for (const cid in next) {
        if (cid !== contestantId && next[cid] === profileName) delete next[cid];
      }
      next[contestantId] = profileName;
      return next;
    });
    onVote(contestantId + ":" + profileName);
  }

  return (
    <Box
      className="action" data-meeting-name={props.meeting && props.meeting.name}
      sx={{
        display: "flex",
        flexDirection: "column",
        gap: 1,
        p: 1.5,
        borderRadius: 2,
        bgcolor: "background.paper",
        boxShadow: 3,
        ...props.style,
      }}
    >
      <Typography sx={{ fontWeight: 600, fontSize: "0.9rem" }}>
        {meeting.actionName || "Profile Selection"}
      </Typography>
      <Stack spacing={0.5}>
        {contestants.map((c) => {
          const picked = selections[c.id] || "";
          return (
            <Stack
              key={c.id}
              direction="row"
              spacing={1}
              alignItems="center"
              sx={{ fontSize: "0.85rem" }}
            >
              <Box
                sx={{
                  flex: "0 0 40%",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                }}
                title={c.name}
              >
                {c.name}
              </Box>
              <Box sx={{ opacity: 0.6 }}>→</Box>
              <Box sx={{ flex: "1 1 auto" }}>
                <Select
                  value={picked}
                  displayEmpty
                  disabled={notClickable}
                  onChange={(e) => handlePick(c.id, e.target.value)}
                  size="small"
                  fullWidth
                  sx={{
                    fontSize: "0.8rem",
                    ".MuiSelect-select": { py: 0.5 },
                  }}
                  renderValue={(val) => (val ? val : "?")}
                >
                  {profileNames.map((name) => (
                    <MenuItem key={name} value={name} sx={{ fontSize: "0.85rem" }}>
                      {name}
                    </MenuItem>
                  ))}
                </Select>
              </Box>
            </Stack>
          );
        })}
      </Stack>
    </Box>
  );
}

function ActionSelectShowAllOptions(props) {
  const [meeting, history, stateViewing, isCurrentState, notClickable, onVote] =
    useAction(props);

  const myVote = meeting.votes[props.self];
  const myVoteDisplay = getTargetDisplay(myVote, meeting, props.players);

  const targetOptions = meeting.targets.map((target) => ({
    id: target,
    label: getTargetDisplay(target, meeting, props.players)[0],
  }));

  function handleOptionClick(target) {
    if (!notClickable) {
      onVote(target);
    }
  }

  return (
    <Box
      className="action" data-meeting-name={props.meeting && props.meeting.name}
      sx={{
        display: "flex",
        flexDirection: "column",
        alignItems: "flex-start",
        gap: 1,
        p: 2,
        borderRadius: 2,
        bgcolor: "background.paper",
        boxShadow: 3,
        ...props.style,
      }}
    >
      <Typography variant="subtitle1" sx={{ mb: 1, fontWeight: "bold" }}>
        {meeting.actionName}
      </Typography>

      <Box
        sx={{
          width: "100%",
          display: "flex",
          flexDirection: "column",
          gap: 0.5,
        }}
      >
        {targetOptions.map((option) => {
          const isSelected = myVoteDisplay.includes(option.label);

          return (
            <Box
              component="button"
              type="button"
              key={option.id}
              className="action-option-btn"
              disabled={notClickable}
              aria-pressed={isSelected}
              onClick={() => handleOptionClick(option.id)}
              sx={{
                cursor: notClickable ? "default" : "pointer",
                padding: "8px 12px",
                borderRadius: 1,
                backgroundColor: "background.default",
                border: "none",
                font: "inherit",
                color: "inherit",
                textAlign: "left",
                width: "100%",
                "&:hover": notClickable
                  ? {}
                  : {
                      backgroundColor: "action.hover",
                    },
                transition: "background-color 0.2s",
              }}
            >
              <Typography
                sx={{
                  fontWeight: isSelected ? "bold" : "normal",
                  color: "primary.main",
                }}
              >
                {option.label}
              </Typography>
            </Box>
          );
        })}
      </Box>
    </Box>
  );
}

function ActionButton(props) {
  const [meeting, history, stateViewing, isCurrentState, notClickable, onVote] =
    useAction(props);

  if (notClickable) return null;

  const votes = { ...(meeting.votes || {}) };
  for (let playerId in votes) {
    votes[playerId] = getTargetDisplay(votes[playerId], meeting, props.players);
  }

  const myVoteDisplay = votes[props.self];

  return (
    <Box className="action" data-meeting-name={props.meeting && props.meeting.name} sx={{ ...props.style }}>
      <Typography variant="subtitle1" sx={{ mb: 1 }}>
        {meeting.actionName}
      </Typography>

      <Stack direction="row" spacing={1} flexWrap="wrap">
        {(meeting.targets || []).map((target) => {
          const targetDisplay = getTargetDisplay(
            target,
            meeting,
            props.players
          );

          const isSelected = myVoteDisplay === targetDisplay;
          const disabled = !!myVoteDisplay && !meeting.canUnvote;

          return (
            <Button
              key={target}
              color="primary"
              disabled={disabled}
              onClick={() => onVote(target)}
              size="small"
              sx={{ textTransform: "none" }}
              aria-pressed={isSelected}
            >
              {targetDisplay}
            </Button>
          );
        })}
      </Stack>
    </Box>
  );
}

function ActionImageButtons(props) {
  const [meeting, history, stateViewing, isCurrentState, notClickable, onVote] =
    useAction(props);
  const [selectedTarget, setSelectedTarget] = useState(null);

  if (notClickable) {
    return null;
  }

  const votes = { ...meeting.votes };
  for (let playerId in votes)
    votes[playerId] = getTargetDisplay(votes[playerId], meeting, props.players);

  const imgContainerStyle = {
    width: "30px",
    height: "30px",
    display: "flex",
    justifyContent: "center",
    alignItems: "center",
    overflow: "hidden",
  };

  const handleClick = (target) => {
    setSelectedTarget(target);
    onVote(target);
  };

  const buttons = meeting.targets.map((target) => {
    var targetDisplay = getTargetDisplay(target, meeting, props.players);
    const isSelected = selectedTarget === target;
    return (
      <Button
        variant="contained"
        color="primary"
        key={target}
        onClick={() => handleClick(target)}
        aria-pressed={isSelected}
        sx={{
          mt: "10px",
          p: "5px",
          minWidth: 0,
          border: "2px solid",
          borderColor: isSelected ? "#999" : "transparent",
          backgroundColor: isSelected ? "#f0f0f0" : undefined,
          "&:hover": isSelected
            ? { backgroundColor: "#f0f0f0" }
            : undefined,
        }}
      >
        <div style={imgContainerStyle}>
          <img
            src={emoteMap[targetDisplay]}
            alt={targetDisplay}
            className="action-icon pixel-art"
          />
        </div>
      </Button>
    );
  });

  return (
    <div className="action" data-meeting-name={props.meeting && props.meeting.name} style={{ ...props.style }}>
      <div className="action-name">{meeting.actionName}</div>
      <div style={{ display: "flex", flexWrap: "wrap" }}>{buttons}</div>
    </div>
  );
}

function PlayingCardButtons(props) {
  const [meeting, history, stateViewing, isCurrentState, notClickable, onVote] =
    useAction(props);
  const [selectedTarget, setSelectedTarget] = useState(null);

  if (notClickable) {
    return null;
  }

  const votes = { ...meeting.votes };
  for (let playerId in votes)
    votes[playerId] = getTargetDisplay(votes[playerId], meeting, props.players);

  const imgContainerStyle = {
    width: "43px",
    height: "59px",
    display: "flex",
    justifyContent: "center",
    alignItems: "center",
    overflow: "hidden",
  };

  const handleClick = (target) => {
    setSelectedTarget(target);
    onVote(target);
  };
  //|| (selectedTarget && selectedTarget.includes(target))
  const buttons = meeting.targets.map((target) => {
    var targetDisplay = getTargetDisplay(target, meeting, props.players);
    const isSelected =
      votes[meeting.members[0].id] === target ||
      (votes[meeting.members[0].id] &&
        votes[meeting.members[0].id].includes(target));
    return (
      <Button
        variant="contained"
        color="primary"
        key={target}
        onClick={() => handleClick(target)}
        aria-pressed={isSelected}
        sx={{
          mt: "10px",
          p: "5px",
          minWidth: 0,
          border: "2px solid",
          borderColor: isSelected ? "#999" : "transparent",
          backgroundColor: isSelected ? "#f0f0f0" : undefined,
          "&:hover": isSelected
            ? { backgroundColor: "#f0f0f0" }
            : undefined,
        }}
      >
        <div style={imgContainerStyle}>
          <div className={`card ${`c${targetDisplay}`}`}></div>
        </div>
      </Button>
    );
  });

  return (
    <div className="action" data-meeting-name={props.meeting && props.meeting.name} style={{ ...props.style }}>
      <div className="action-name">{meeting.actionName}</div>
      <div style={{ display: "flex", flexWrap: "wrap" }}>{buttons}</div>
    </div>
  );
}

function ActionText(props) {
  const meeting = props.meeting;
  const self = props.self;

  const disabled = meeting.finished;

  // text settings
  const textOptions = meeting.textOptions || {};

  const minNumber = textOptions.minNumber;
  const maxNumber = textOptions.maxNumber;

  const minLength = textOptions.minLength || 0;
  const maxLength = textOptions.maxLength || MaxTextInputLength;

  const [textData, setTextData] = useState("");

  useEffect(() => {
    // Only act when meeting finishes and user hasn't already voted
    if (meeting.finished && !meeting.votes[self]) {
      if (textData.length >= minLength) {
        // Valid content: auto-submit
        meeting.votes[self] = textData;
        props.socket.send("vote", {
          meetingId: meeting.id,
          selection: textData,
        });
      } else {
        // Invalid content: clear to prevent exploits
        setTextData("");
      }
    }
  }, [
    meeting.finished,
    meeting.id,
    self,
    textData,
    minLength,
    props.socket,
    meeting.votes,
  ]);

  function handleOnChange(e) {
    var textInput = e.target.value;
    // disable new lines by default
    textInput = textInput.replace(/\n/g, " ");

    if (textOptions.numericOnly) {
      textInput = textInput.replace(/[^0-9]/g, "");
      if (textInput !== "" && textInput !== "0") {
        textInput = parseInt(textInput).toString();
      }
    }

    if (textOptions.minNumber) {
      if (textInput !== "") {
        textInput = Math.max(minNumber, parseInt(textInput)).toString();
      }
    }

    if (textOptions.maxNumber) {
      textInput = Math.min(maxNumber, parseInt(textInput)).toString();
    }

    if (textOptions.alphaOnly) {
      textInput = textInput.replace(/[^a-z]/gi, "");
    }

    if (textOptions.alphaOnlyWithSpaces) {
      textInput = textInput.replace(/\s\s+/g, " ");
      textInput = textInput.replace(/[^a-z ]/gi, "");
    }

    if (textOptions.toLowerCase) {
      textInput = textInput.toLowerCase();
    }

    if (textOptions.enforceAcronym) {
      let words = textInput.split(" ");
      let acceptedWords = [];
      for (let i in textOptions.enforceAcronym) {
        if (words.length <= i) {
          break;
        }

        if (
          words[i].charAt(0).toLowerCase() ===
          textOptions.enforceAcronym.charAt(i).toLowerCase()
        ) {
          acceptedWords.push(words[i]);
          continue;
        }

        break;
      }

      let addSpace =
        words.length <= textOptions.enforceAcronym.length &&
        words[words.length - 1] === "";
      if (addSpace) {
        acceptedWords.push("");
      }

      textInput = acceptedWords.join(" ");
    }

    textInput = textInput.substring(0, maxLength);
    setTextData(textInput);
  }

  function handleOnSubmit(e) {
    if (textData.length < minLength) {
      return;
    }

    meeting.votes[self] = textData;
    props.socket.send("vote", {
      meetingId: meeting.id,
      selection: textData,
    });
  }

  function handleKeyDown(e) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleOnSubmit();
    }
  }

  return (
    <Box className="action" data-meeting-name={props.meeting && props.meeting.name}>
      <Typography variant="subtitle1" gutterBottom>
        {meeting.actionName}
      </Typography>

      {!disabled && (() => {
        const isLongText = !textOptions.numericOnly && maxLength >= 100;
        const textFieldProps = isLongText
          ? { multiline: true, minRows: 2, maxRows: 6 }
          : { size: "small" };
        const count = textData.length;
        return (
          <Stack
            direction={isLongText ? "column" : "row"}
            spacing={1}
            alignItems={isLongText ? "stretch" : "center"}
          >
            <TextField
              value={textData}
              onChange={handleOnChange}
              onKeyDown={handleKeyDown}
              fullWidth
              placeholder={textOptions.placeholder || "Type here"}
              {...textFieldProps}
            />
            {isLongText && (
              <Typography
                variant="caption"
                sx={{
                  alignSelf: "flex-end",
                  fontVariantNumeric: "tabular-nums",
                  color: count > maxLength - 20 ? "#bd4c4c" : "text.secondary",
                  mt: 0.25,
                }}
              >
                {count} / {maxLength}
              </Typography>
            )}
            <Button
              variant="contained"
              onClick={handleOnSubmit}
              disabled={textData.length < minLength}
              fullWidth={isLongText}
            >
              {textOptions.submit || "Submit"}
            </Button>
          </Stack>
        );
      })()}

      {meeting.votes[self] && (
        <Typography variant="body2" sx={{ mt: 1 }}>
          Your vote: {meeting.votes[self]}
        </Typography>
      )}
    </Box>
  );
}

function ActionSeparatingText(props) {
  const meeting = props.meeting;
  const text = meeting.actionName;

  return (
    <div className="action" data-meeting-name={props.meeting && props.meeting.name} style={{ ...props.style }}>
      <br />
      <div className="action-name">{text}</div>
      <br />
    </div>
  );
}

function useAction(props) {
  const meeting = props.meeting;
  const history = props.history;
  const stateViewing = props.stateViewing;
  const isCurrentState = stateViewing === history.currentState;

  const notClickable =
    !isCurrentState ||
    !meeting.amMember ||
    !meeting.canVote ||
    (((meeting.instant && !meeting.instantButChangeable) || meeting.noUnvote) &&
      meeting.votes[props.self]);

  function onVote(sel) {
    var isUnvote;

    if (!Array.isArray(meeting.votes[props.self]))
      isUnvote = sel === meeting.votes[props.self];
    else isUnvote = meeting.votes[props.self].indexOf(sel) !== -1;

    if (!isUnvote) {
      props.socket.send("vote", {
        meetingId: meeting.id,
        selection: sel,
      });
    } else {
      props.socket.send("unvote", {
        meetingId: meeting.id,
        selection: sel,
      });
    }
  }

  return [meeting, history, stateViewing, isCurrentState, notClickable, onVote];
}

function getTargetDisplay(targets, meeting, players) {
  if (!Array.isArray(targets) && targets) targets = [targets];
  else if (!targets) targets = [];
  else targets = [...targets];

  const noOneDisplayName = meeting.noOneDisplayName
    ? meeting.noOneDisplayName
    : NO_ONE_NAME;

  for (let i in targets) {
    let target = targets[i];

    switch (meeting.inputType) {
      case "player":
        if (target === "*") target = noOneDisplayName;
        else if (target === "*magus") target = MAGUS_NAME;
        else if (target === "*unknown") target = UNKNOWN_NAME;
        else if (target) target = players[target].name;
        else target = "";
        break;
      case "boolean":
        if (target === "*") target = "No";
        else if (target === "*unknown") target = UNKNOWN_NAME;
        else if (!target) target = "";
        break;
      default:
        if (target === "*") target = "None";
        else if (target === "*unknown") target = UNKNOWN_NAME;
        else if (!target) target = "";
    }

    targets[i] = target;
  }

  return targets;
}

export function LastWillEntry() {
  const game = useContext(GameContext);

  const [lastWill, setLastWill] = useState(game.lastWill);

  const currentState = game.history.states[game.history.currentState];
  const cannotModifyLastWill =
    !currentState || currentState.name.startsWith("Day");

  if (
    !game.isParticipant ||
    game.history.currentState < 0 ||
    !game.getSetupGameSetting("Last Wills")
  ) {
    return <></>;
  }

  function onWillChange(e) {
    var newWill = e.target.value.slice(0, MaxWillLength);
    setLastWill(newWill);
    game.socket.send("lastWill", newWill);
  }

  return (
    <SideMenu
      title="Last Will"
      isAccordionMenu
      lockIcon={
        <i
          className={`fas ${
            cannotModifyLastWill ? "fa-lock" : "fa-lock-open"
          } fa-fw`}
        />
      }
      content={
        <div className="last-will-wrapper">
          <textarea
            readOnly={cannotModifyLastWill}
            className="last-will-entry"
            value={lastWill}
            onChange={onWillChange}
          />
        </div>
      }
    />
  );
}

function SettingsForm({ handleClose = null, onLeave = null }) {
  const game = useContext(GameContext);
  const { settings, updateSettings } = game;

  const [formFields, updateFormFields] = useForm([
    {
      label: "Message Layout",
      ref: "messageLayout",
      type: "select",
      options: [
        {
          label: "Default",
          value: "default",
        },
        {
          label: "Default (large nameplate)",
          value: "defaultLarge",
        },
        {
          label: "Compact (inline)",
          value: "compactInline",
        },
        {
          label: "Compact (vertically aligned)",
          value: "compactAligned",
        },
      ],
      value: settings.messageLayout,
    },
    {
      label: "Compact Obituaries",
      ref: "legacyObituaries",
      type: "boolean",
      value: settings.legacyObituaries,
    },
    {
      label: "Highlight Mentions",
      ref: "highlightMentions",
      type: "boolean",
      value: settings.highlightMentions,
    },
    {
      label: "Voting Log",
      ref: "votingLog",
      type: "boolean",
      value: settings.votingLog,
    },
    {
      label: "Timestamps",
      ref: "timestamps",
      type: "boolean",
      value: settings.timestamps,
    },
    {
      label: "Display Terminology Emoticons",
      ref: "terminologyEmoticons",
      type: "boolean",
      value: settings.terminologyEmoticons,
    },
    {
      label: "Highlight role names",
      ref: "roleMentions",
      type: "boolean",
      value: settings.roleMentions,
    },
    {
      label: "SFX Volume",
      ref: "sfxVolume",
      type: "range",
      min: 0,
      max: 1,
      step: 0.1,
      value: settings.sfxVolume,
    },
    {
      label: "Death Sound Volume",
      ref: "deathSoundVolume",
      type: "range",
      min: 0,
      max: 1,
      step: 0.1,
      value: settings.deathSoundVolume,
    },
    {
      label: "Music Volume",
      ref: "musicVolume",
      type: "range",
      min: 0,
      max: 1,
      step: 0.1,
      value: settings.musicVolume,
    },
    {
      label: "Pregame Music Volume",
      ref: "pregameMusicVolume",
      type: "range",
      min: 0,
      max: 1,
      step: 0.1,
      value: settings.pregameMusicVolume,
    },
    {
      label: "Alert Volume",
      ref: "importantVolume",
      type: "range",
      min: 0,
      max: 1,
      step: 0.1,
      value: settings.importantVolume,
    },
    {
      label: "Virtualize transcript",
      ref: "virtualizeTranscript",
      type: "boolean",
      value: settings.virtualizeTranscript,
    },
  ]);

  // Settings may load after this form mounts; reflect the persisted preference.
  useEffect(() => {
    updateFormFields({
      ref: "virtualizeTranscript",
      prop: "value",
      value: settings.virtualizeTranscript,
    });
  }, [settings.virtualizeTranscript, updateFormFields]);

  function handleFieldChange(action) {
    if (
      action?.ref === "importantVolume" &&
      action?.prop === "value" &&
      Number(action.value) === 0
    ) {
      const prev = formFields.find((f) => f.ref === "importantVolume");
      if (prev && Number(prev.value) !== 0) {
        const confirmed = window.confirm(
          "Disable alert sounds? You won't be pinged when a game starts or when you're about to be kicked for inactivity."
        );
        updateFormFields({ ...action, value: confirmed ? 0 : 0.1 });
        return;
      }
    }
    updateFormFields(action);
  }

  function cancel() {
    formFields.forEach((field) => {
      updateFormFields({
        ref: field.ref,
        prop: "value",
        value: settings[field.ref],
      });
    });

    if (handleClose) {
      handleClose();
    }
  }

  function saveSettings() {
    const newSettings = {};
    formFields.forEach((field) => {
      newSettings[field.ref] = field.value;
    });

    updateSettings({
      type: "set",
      settings: newSettings,
    });

    if (handleClose) {
      handleClose();
    }
  }

  const menuContent = (
    <Stack direction="column" spacing={1}>
      <Form compact fields={formFields.slice(0, 1)} onChange={handleFieldChange} />
      <Form compact fields={formFields.slice(1)} onChange={handleFieldChange} />
      <Typography variant="caption" color="text.secondary">
        Virtualization keeps long chats responsive by rendering only nearby messages.
        To use browser Find (Ctrl/Cmd+F) or select the full history, turn off
        Virtualize transcript and click Save. Loading the full history may be slower.
      </Typography>
    </Stack>
  );

  const menuFooter = (
    <Stack direction="row" spacing={1}>
      {handleClose && (
        <Button
          variant="outlined"
          onClick={cancel}
          sx={{
            flex: "1",
          }}
        >
          Cancel
        </Button>
      )}
      {!handleClose && !onLeave && <div style={{ flex: 1 }} />}
      <Button
        color="primary"
        onClick={saveSettings}
        sx={{
          flex: "1",
        }}
      >
        Save
      </Button>
      {onLeave && (
        <Button
          onClick={onLeave}
          startIcon={<UiIcon name="logout" size={20} />}
          sx={{
            flex: "1",
          }}
        >
          Leave
        </Button>
      )}
    </Stack>
  );

  return (
    <Stack direction="column" spacing={1}>
      {menuContent}
      {menuFooter}
    </Stack>
  );
}

export function SettingsMenu() {
  const [expanded, setExpanded] = useState(false);

  const handleClose = () => {
    setExpanded(false);
  };

  const handleToggle = () => {
    setExpanded((prev) => !prev);
  };

  return (
    <SideMenu
      title="Settings"
      isAccordionMenu
      mountOnEnter
      scrollable
      content={<SettingsForm handleClose={handleClose} />}
      expanded={expanded}
      onChange={handleToggle}
    />
  );
}

function FirstGameModal(props) {
  const showModal = props.showModal;
  const setShowModal = props.setShowModal;

  const modalHeader = "Welcome to UltiMafia!";

  const modalContent = (
    <>
      <div className="paragraph">
        We hope you enjoy your first game! Here's a few helpful resources for
        navigating the site:
      </div>

      <div className="paragraph">
        <div>
          - You can learn roles, items, mechanics, and slang{" "}
          <Link to="/learn" onClick={cancel}>
            here
          </Link>
          !
        </div>
        <div>
          - You can familiarize yourself with the site rules{" "}
          <Link to="/policy/rules" onClick={cancel}>
            here
          </Link>
          .
        </div>
        <div>
          - Embedded{" "}
          <a
            href="https://discord.gg/C5WMFpYRHQ"
            target="_blank"
            rel="noopener noreferrer nofollow"
          >
            here
          </a>{" "}
          is a link to the site's Discord server.
        </div>
        <div>
          - Want to learn how to be a better player? Sign up to be a mentee{" "}
          <Link
            to="/community/forums/thread/iU8EPBj9Z?reply=cpSlmcz-q"
            onClick={cancel}
          >
            here
          </Link>
          !
        </div>
        <div>
          - If you have suggestions, feedback, or notice any bugs, you can make
          a thread{" "}
          <Link to="/community/forums/board/SiJGWYr6O" onClick={cancel}>
            here
          </Link>
          .
        </div>
        <div>
          - Our website is open-source! You can contribute code on our{" "}
          <Link to="/community/forums/board/SiJGWYr6O" onClick={cancel}>
            GitHub repository
          </Link>
          .
        </div>
        <div>
          - Want to help us keep the lights on? You can support us on{" "}
          <a
            href="https://ko-fi.com/ultimafia"
            target="_blank"
            rel="noopener noreferrer nofollow"
          >
            Ko-fi
          </a>
          .
        </div>
      </div>

      <div className="paragraph">
        Thanks for playing on the Ultimate Mafia Gaming Experience! Go hogwild,
        my friend 🐗
      </div>
    </>
  );

  const modalFooter = (
    <Button type="button" variant="contained" onClick={cancel}>
      Close
    </Button>
  );

  function cancel() {
    setShowModal(false);
  }

  return (
    <Modal
      className="first-game"
      show={showModal}
      header={modalHeader}
      content={modalContent}
      footer={modalFooter}
      onBgClick={cancel}
    />
  );
}

export function SpeechFilter() {
  const game = useContext(GameContext);
  const {
    active,
    isolationEnabled,
    setIsolationEnabled,
    speechFilters: filters,
    setSpeechFilters: setFilters,
    speechFilterOpen,
    setSpeechFilterOpen,
    speechSearchStatus,
    speechSearchStepRef,
    players,
    spectators,
  } = game;
  const searchCount = speechSearchStatus?.count || 0;
  const searchPosition = speechSearchStatus?.position ?? -1;
  const stepSearch = (direction) => speechSearchStepRef?.current?.(direction);

  const containsRef = useRef(null);
  const focusOnOpen = useRef(false);

  const focusContains = useCallback(() => {
    const input = containsRef.current;
    // A collapsed mobile info sheet keeps the content mounted but hidden;
    // never pull focus into an off-screen field.
    if (!input || !input.getClientRects().length) return;
    input.focus();
    input.select();
  }, []);

  const openForTyping = useCallback(() => {
    if (speechFilterOpen) {
      focusContains();
      return;
    }
    focusOnOpen.current = true;
    setSpeechFilterOpen(true);
  }, [focusContains, speechFilterOpen, setSpeechFilterOpen]);

  useSpeechFilterShortcut(active !== false, openForTyping);

  useEffect(() => {
    if (!speechFilterOpen || !focusOnOpen.current) return undefined;
    focusOnOpen.current = false;
    // Let the accordion paint its expanded content before moving the caret.
    const frame = requestAnimationFrame(focusContains);
    return () => cancelAnimationFrame(frame);
  }, [focusContains, speechFilterOpen]);

  // The roster is the authoritative list: the filter is a pick, not a name
  // guess, and it can target spectators the roster does not list.
  const playerNames = useMemo(() => {
    const names = new Set();
    for (const player of Object.values(players || {})) {
      if (player?.name) names.add(player.name);
    }
    for (const spectator of Object.values(spectators || {})) {
      if (spectator?.name) names.add(spectator.name);
    }
    return [...names].sort((a, b) => a.localeCompare(b));
  }, [players, spectators]);

  const toggleIsolationEnabled = () => setIsolationEnabled(!isolationEnabled);

  // A selected name can outlive the roster entry (a player leaves while the
  // filter is set). Keep it as an option so the field keeps showing the value
  // instead of warning that it is not in the list.
  const fromValue = filters?.from || "";
  const fromOptions =
    fromValue && !playerNames.includes(fromValue)
      ? [fromValue, ...playerNames]
      : playerNames;

  const filterActive = hasSpeechFilter(filters);

  function clearFilters() {
    setFilters({ from: "", contains: "" });
  }

  function onFilter(type, value) {
    setFilters(
      update(filters || { from: "", contains: "" }, {
        [type]: {
          $set: value,
        },
      })
    );
  }

  return (
    <SideMenu
      title={
        <span>
          Message Search
          {filterActive && (
            <span className="speech-filter-status">Filtered</span>
          )}
        </span>
      }
      isAccordionMenu
      mountOnEnter
      expanded={Boolean(speechFilterOpen)}
      onChange={() => setSpeechFilterOpen(!speechFilterOpen)}
      content={
        <div className="speech-filters">
          <div className="speech-search-row">
            <input
              ref={containsRef}
              type="text"
              placeholder="Contains"
              value={filters?.contains || ""}
              onChange={(e) => onFilter("contains", e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== "Enter") return;
                e.preventDefault();
                stepSearch(e.shiftKey ? -1 : 1);
              }}
            />
            <IconButton
              size="small"
              aria-label="Previous match"
              title="Previous match (Shift+Enter)"
              disabled={!searchCount}
              onClick={() => stepSearch(-1)}
            >
              <i className="fas fa-chevron-up" />
            </IconButton>
            <IconButton
              size="small"
              aria-label="Next match"
              title="Next match (Enter)"
              disabled={!searchCount}
              onClick={() => stepSearch(1)}
            >
              <i className="fas fa-chevron-down" />
            </IconButton>
          </div>
          {searchCount > 0 && (
            <div className="speech-search-count" role="status">
              {searchPosition < 0
                ? `${searchCount} ${searchCount === 1 ? "match" : "matches"}`
                : `${searchPosition + 1} of ${searchCount}`}
            </div>
          )}
          <Autocomplete
            size="small"
            options={fromOptions}
            value={filters?.from || null}
            onChange={(event, value) => onFilter("from", value || "")}
            autoHighlight
            renderInput={(params) => (
              <TextField
                {...params}
                variant="standard"
                placeholder="From player"
                InputProps={{
                  ...params.InputProps,
                  disableUnderline: true,
                  sx: {
                    backgroundColor: "var(--side-pane-control-background)",
                    color: "var(--scheme-color-text)",
                    px: 1,
                    borderRadius: "4px",
                  },
                }}
                inputProps={{
                  ...params.inputProps,
                  "aria-label": "From player",
                }}
              />
            )}
          />
          <div className="speech-filter-isolate">
            <input
              id="isolateMessagesCheckbox"
              type="checkbox"
              checked={Boolean(isolationEnabled)}
              onChange={toggleIsolationEnabled}
            />
            <label htmlFor="isolateMessagesCheckbox"> Isolate messages</label>
          </div>
          {filterActive && (
            <Button
              variant="text"
              color="inherit"
              size="small"
              onClick={clearFilters}
              sx={{
                alignSelf: "flex-start",
                px: 0,
                minWidth: 0,
                textTransform: "none",
                color: "var(--scheme-color-text)",
                opacity: 0.7,
                "&:hover": {
                  opacity: 1,
                  backgroundColor: "transparent",
                },
              }}
            >
              Clear filters
            </Button>
          )}
        </div>
      }
    />
  );
}

export function PinnedMessages() {
  const game = useContext(GameContext);

  if (game.stateViewing < 0) return <></>;

  function sortMessagesByTimestamp(a, b) {
    if (a.time < b.time) {
      return -1;
    }
    if (a.time > b.time) {
      return 1;
    } else {
      return 0;
    }
  }

  const sortedPinnedMessages = Object.values(game.pinnedMessages).sort(
    sortMessagesByTimestamp
  );
  const referenceDestination = getCurrentSpeechTarget(game.history, game.isSpectator).meetingId;

  const pinnedMessages = sortedPinnedMessages.map((message, i) => {
    return (
      <Message
        message={message}
        review={game.review}
        history={game.history}
        players={game.players}
        self={game.self}
        isSpectator={game.isSpectator}
        spectators={game.spectators}
        stateViewing={game.stateViewing}
        key={message.id || message.messageId + message.time || i}
        onMessageQuote={referenceDestination && game.onMessageQuote}
        onMessageReply={referenceDestination && game.onMessageReply}
        onPinMessage={game.onPinMessage}
        isMessagePinned={game.isMessagePinned}
        settings={game.settings}
        forceDefaultStyling
      />
    );
  });

  return (
    <SideMenu
      title="Pinned messages"
      isAccordionMenu
      contentPadding="0px 0px"
      content={
        <div
          className="speech-display"
          style={{ minHeight: "40px", maxHeight: "240px" }}
        >
          {pinnedMessages}
        </div>
      }
    />
  );
}

export function Notes() {
  const game = useContext(GameContext);
  const stateViewing = game.stateViewing;
  const [notes, setNotes] = useState("");
  const gameId = game.gameId;

  useEffect(() => {
    if (game.review) return;
    var notesData = window.localStorage.getItem("notesData");

    if (notesData) {
      notesData = JSON.parse(notesData);

      if (notesData.game !== gameId)
        window.localStorage.removeItem("notesData");
      else setNotes(notesData.notes);
    }
  }, []);

  function onNotesUpdate(_notes) {
    setNotes(_notes);
    if (game.review) return;
    window.localStorage.setItem(
      "notesData",
      JSON.stringify({ game: gameId, notes: _notes })
    );
  }

  if (stateViewing < 0) return <></>;

  return (
    <SideMenu
      title="Notes"
      isAccordionMenu
      content={
        <div className="notes-wrapper">
          <textarea
            className="notes-entry"
            value={notes}
            onChange={(e) => onNotesUpdate(e.target.value)}
          />
        </div>
      }
    />
  );
}

function selTabName(state) {
  if (!state || !state.selTab || !state.meetings) return state?.carrySelTabName;
  return state.meetings[state.selTab]?.name;
}

export function useHistoryReducer() {
  return useReducer(
    (history, action) => {
      switch (action.type) {
        case "set": {
          var stateIds = Object.keys(action.history)
            .map((a) => parseInt(a))
            .sort((a, b) => a - b);
          const newHistory = {
            states: action.history,
            pausedActions: [],
            spectatorHistory: action.spectatorHistory,
          };

          if (stateIds[0] == -2) newHistory.currentState = -2;
          else newHistory.currentState = stateIds[stateIds.length - 1];

          return newHistory;
          break;
        }
        case "addState": {
          if (!history.states[action.state.id]) {
            var prevState;

            if (action.state.id != -2) prevState = action.state.id - 1;
            else
              prevState = Object.keys(history.states).sort((a, b) => b - a)[0];

            return update(history, {
              states: {
                [action.state.id]: {
                  $set: {
                    name: action.state.name,
                    meetings: {},
                    alerts: [],
                    stateEvents: [],
                    obituaries: {},
                    winners: action.state.winners ? action.state.winners : null,
                    roles: { ...history.states[prevState].roles },
                    dead: { ...history.states[prevState].dead },
                    exorcised: { ...history.states[prevState].exorcised },
                    extraInfo: { ...action.state.extraInfo },
                    carrySelTabName: selTabName(history.states[prevState]),
                  },
                },
              },
              currentState: {
                $set: Number.parseInt(action.state.id),
              },
            });
          } else if (
            action.state.extraInfo &&
            !action.state.winners &&
            history.states[action.state.id]
          ) {
            return update(history, {
              states: {
                [action.state.id]: {
                  extraInfo: { $set: { ...action.state.extraInfo } },
                },
              },
            });
          } else if (action.state.winners && history.states[action.state.id]) {
            // Update winners if state already exists (for live games entering Postgame)
            return update(history, {
              states: {
                [action.state.id]: {
                  winners: {
                    $set: action.state.winners,
                  },
                },
              },
              currentState: {
                $set: Number.parseInt(action.state.id),
              },
            });
          }
          break;
        }
        case "addMeeting": {
          let state = history.states[history.currentState];

          if (state) {
            const carryTab =
              !state.selTab &&
              action.meeting.speech &&
              state.carrySelTabName &&
              state.carrySelTabName === action.meeting.name;
            return update(history, {
              states: {
                [history.currentState]: {
                  meetings: {
                    [action.meeting.id]: {
                      $set: action.meeting,
                    },
                  },
                  ...(carryTab ? { selTab: { $set: action.meeting.id } } : {}),
                },
              },
            });
          }
          break;
        }
        case "meetingMembers": {
          if (
            history.states[history.currentState] &&
            history.states[history.currentState].meetings[action.meetingId]
          ) {
            return update(history, {
              states: {
                [history.currentState]: {
                  meetings: {
                    [action.meetingId]: {
                      members: {
                        $set: action.members,
                      },
                    },
                  },
                },
              },
            });
          }
          break;
        }
        case "removeMeeting": {
          if (history.states[history.currentState]) {
            const update1 = update(history, {
              states: {
                [history.currentState]: {
                  meetings: {
                    $unset: [action.meetingId],
                  },
                },
              },
            });

            if (
              update1.states[history.currentState].selTab === action.meetingId
            ) {
              return update(update1, {
                states: {
                  [history.currentState]: {
                    $unset: ["selTab"],
                  },
                },
              });
            } else {
              return update1;
            }
          }
          break;
        }
        case "addMessage": {
          const currentStateData = history.states[history.currentState];
          if (currentStateData) {
            const message = action.message;
            const messageId = message.id;

            if (message.meetingId) {
              const meeting = currentStateData.meetings[message.meetingId];
              if (meeting) {
                // Pure duplicate check: a repeated delivery or a replay of
                // history after reconnecting must not add a second row. The
                // reducer must not mutate anything, because React may call it
                // more than once for the same action.
                if (
                  messageId != null &&
                  meeting.messages.some((m) => m.id === messageId)
                ) {
                  break;
                }
                return update(history, {
                  states: {
                    [history.currentState]: {
                      meetings: {
                        [message.meetingId]: {
                          messages: {
                            $push: [message],
                          },
                        },
                      },
                    },
                  },
                });
              }
            } else {
              if (
                messageId != null &&
                (currentStateData.alerts || []).some((m) => m.id === messageId)
              ) {
                break;
              }
              return update(history, {
                states: {
                  [history.currentState]: {
                    alerts: {
                      $push: [message],
                    },
                  },
                },
              });
            }
          }
          break;
        }
        case "addQuote": {
          const quoteMeeting =
            history.states[history.currentState] &&
            history.states[history.currentState].meetings[
              action.quote.toMeetingId
            ];
          if (quoteMeeting) {
            // Same duplicate check as addMessage: a repeated delivery or a
            // replay after reconnecting must not add a second quote row.
            if (
              action.quote.id != null &&
              quoteMeeting.messages.some((m) => m.id === action.quote.id)
            ) {
              break;
            }
            return update(history, {
              states: {
                [history.currentState]: {
                  meetings: {
                    [action.quote.toMeetingId]: {
                      messages: {
                        $push: [action.quote],
                      },
                    },
                  },
                },
              },
            });
          }
          break;
        }
        case "vote": {
          let target = action.vote.target;
          const state = history.states[history.currentState];
          const meeting = state && state.meetings[action.vote.meetingId];

          if (meeting) {
            if (meeting.multi)
              target = [...(meeting.votes[action.vote.voterId] || []), target];

            const update1 = update(history, {
              states: {
                [history.currentState]: {
                  meetings: {
                    [action.vote.meetingId]: {
                      votes: {
                        [action.vote.voterId]: {
                          $set: target,
                        },
                      },
                    },
                  },
                },
              },
            });

            if (!action.vote.noLog) {
              return update(update1, {
                states: {
                  [history.currentState]: {
                    meetings: {
                      [action.vote.meetingId]: {
                        voteRecord: {
                          $push: [
                            {
                              type: "vote",
                              voterId: action.vote.voterId,
                              target: action.vote.target,
                              time: Date.now(),
                            },
                          ],
                        },
                      },
                    },
                  },
                },
              });
            } else {
              return update1;
            }
          }
          break;
        }
        case "unvote": {
          let target = undefined;
          const state = history.states[history.currentState];
          const meeting = state && state.meetings[action.info.meetingId];

          if (meeting) {
            if (meeting.multi)
              target = (meeting.votes[action.info.voterId] || []).filter(
                (t) => t !== action.info.target
              );

            return update(history, {
              states: {
                [history.currentState]: {
                  meetings: {
                    [action.info.meetingId]: {
                      votes: {
                        [action.info.voterId]: {
                          $set: target,
                        },
                      },
                      voteRecord: {
                        $push: [
                          {
                            type: "unvote",
                            voterId: action.info.voterId,
                            time: Date.now(),
                          },
                        ],
                      },
                    },
                  },
                },
              },
            });
          }
          break;
        }
        case "stateEvents": {
          if (history.states[history.currentState]) {
            return update(history, {
              states: {
                [history.currentState]: {
                  stateEvents: {
                    $set: action.stateEvents,
                  },
                },
              },
            });
          }
          break;
        }
        case "selTab": {
          if (history.states[action.state]) {
            return update(history, {
              states: {
                [action.state]: {
                  selTab: {
                    $set: action.meetingId,
                  },
                },
              },
            });
          }
          break;
        }
        case "obituaries": {
          if (history.states[history.currentState]) {
            return update(history, {
              states: {
                [history.currentState]: {
                  obituaries: {
                    [action.obituariesMessage.source]: {
                      $set: action.obituariesMessage,
                    },
                  },
                },
              },
            });
          }
          break;
        }
        case "winners": {
          if (history.states[history.currentState]) {
            return update(history, {
              states: {
                [history.currentState]: {
                  winners: {
                    $set: action.winnersInfo,
                  },
                },
              },
            });
          }
          break;
        }
        case "reveal": {
          if (history.states[history.currentState]) {
            return update(history, {
              states: {
                [history.currentState]: {
                  roles: {
                    [action.playerId]: {
                      $set: action.role,
                    },
                  },
                },
              },
            });
          }
          break;
        }
        case "exorcised": {
          if (history.states[history.currentState]) {
            return update(history, {
              states: {
                [history.currentState]: {
                  exorcised: {
                    [action.playerId]: { $set: action.exorcised },
                  },
                },
              },
            });
          }
          break;
        }
        case "death": {
          if (history.states[history.currentState]) {
            return update(history, {
              states: {
                [history.currentState]: {
                  dead: {
                    [action.playerId]: {
                      $set: true,
                    },
                  },
                },
              },
            });
          }
          break;
        }
        case "revival": {
          if (history.states[history.currentState]) {
            return update(history, {
              states: {
                [history.currentState]: {
                  dead: {
                    [action.playerId]: {
                      $set: false,
                    },
                  },
                },
              },
            });
          }
          break;
        }
        default: {
          throw Error(`Unknown action type: ${action.type}`);
        }
      }

      return history;
    },
    { states: {}, pausedActions: [] }
  );
}

export function useStateViewingReducer(history) {
  return useReducer((state, action) => {
    var newState;

    switch (action.type) {
      case "backward":
        if (state > -2) newState = state - 1;
        else newState = Math.max(...Object.keys(history.states));
        break;
      case "forward":
        if (history.states[state + 1]) newState = state + 1;
        else newState = -2;
        break;
      case "current":
        newState = history.currentState;
        break;
      case "first":
        newState = -1;
        break;
      case "set":
        newState = action.stateNum;
        break;
      default:
        throw Error(`Unknown action type ${action.type}`);
    }

    if (history.states[newState]) return newState;
    else return state;
  }, history.currentState);
}

export function usePlayersReducer() {
  return useReducer((players, action) => {
    var newPlayers;

    switch (action.type) {
      case "set":
        newPlayers = action.players;
        break;
      case "add":
        if (!players[action.player.id]) {
          newPlayers = update(players, {
            [action.player.id]: {
              $set: action.player,
            },
          });
        } else {
          newPlayers = update(players, {
            [action.player.id]: {
              $merge: {
                ...action.player,
                left: undefined,
              },
            },
          });
        }
        break;
      case "remove":
        {
          const removedPosition = players[action.playerId]?.playerListPosition;

          newPlayers = Object.keys(players).reduce((result, playerId) => {
            const player = players[playerId];
            let playerListPosition = player.playerListPosition;

            if (
              playerId !== action.playerId &&
              Number.isFinite(removedPosition) &&
              Number.isFinite(playerListPosition) &&
              playerListPosition > removedPosition
            ) {
              playerListPosition -= 1;
            }

            result[playerId] = {
              ...player,
              playerListPosition,
              left: playerId === action.playerId ? true : player.left,
            };

            return result;
          }, {});
        }
        break;
      case "setProp":
        newPlayers = update(players, {
          [action.playerId]: {
            [action.propName]: {
              $set: action.propVal,
            },
          },
        });
        break;
    }

    return newPlayers || players;
  }, {});
}

export function useSettingsReducer() {
  const defaultSettings = {
    votingLog: true,
    timestamps: true,
    sfxVolume: 1,
    deathSoundVolume: 1,
    musicVolume: 1,
    pregameMusicVolume: 1,
    importantVolume: 1,
    terminologyEmoticons: true,
    roleMentions: true,
    messageLayout: "default",
    legacyObituaries: false,
    highlightMentions: true,
    virtualizeTranscript: true,
  };

  function clampVolume(value, fallback = 1) {
    const parsed = Number(value);

    if (!Number.isFinite(parsed)) return fallback;

    if (parsed < 0) return 0;
    if (parsed > 1) return 1;
    return parsed;
  }

  function normalizeSettings(rawSettings) {
    const normalized = { ...defaultSettings };

    if (rawSettings && typeof rawSettings === "object") {
      const copy = { ...rawSettings };
      const baseSfxVolume = clampVolume(copy.volume, defaultSettings.sfxVolume);
      const baseMusicVolume = clampVolume(
        copy.volume,
        defaultSettings.musicVolume
      );

      const derivedSfx = clampVolume(
        copy.sfxVolume,
        typeof copy.sounds === "boolean"
          ? copy.sounds
            ? baseSfxVolume
            : 0
          : baseSfxVolume
      );

      const derivedMusic = clampVolume(
        copy.musicVolume,
        typeof copy.music === "boolean"
          ? copy.music
            ? baseMusicVolume
            : 0
          : baseMusicVolume
      );
      const derivedPregameMusic = clampVolume(
        copy.pregameMusicVolume,
        derivedMusic
      );
      const derivedUrgent = clampVolume(
        copy.importantVolume,
        defaultSettings.importantVolume
      );
      // Dedicated death-sound channel (defaults to full volume if unset/cleared)
      const derivedDeathSound = clampVolume(
        copy.deathSoundVolume,
        defaultSettings.deathSoundVolume
      );

      for (const key of Object.keys(normalized)) {
        if (
          key === "sfxVolume" ||
          key === "deathSoundVolume" ||
          key === "musicVolume" ||
          key === "pregameMusicVolume" ||
          key === "importantVolume"
        ) {
          continue;
        }
        if (copy[key] !== undefined) {
          normalized[key] = copy[key];
        }
      }

      normalized.sfxVolume = derivedSfx;
      normalized.deathSoundVolume = derivedDeathSound;
      normalized.musicVolume = derivedMusic;
      normalized.pregameMusicVolume = derivedPregameMusic;
      normalized.importantVolume = derivedUrgent;
    }

    return normalized;
  }

  return useReducer((settings, action) => {
    var newSettings;

    switch (action.type) {
      case "load":
        try {
          newSettings = window.localStorage.getItem("gameSettings");
          newSettings = normalizeSettings(JSON.parse(newSettings));
        } catch (e) {
          newSettings = settings;
        }
        break;
      case "set":
        newSettings = normalizeSettings(action.settings);
        window.localStorage.setItem(
          "gameSettings",
          JSON.stringify(newSettings)
        );
        break;
      case "setProp":
        newSettings = normalizeSettings(
          update(settings, {
            [action.propName]: {
              $set: action.propval,
            },
          })
        );

        window.localStorage.setItem(
          "gameSettings",
          JSON.stringify(newSettings)
        );
        break;
      default:
        newSettings = settings;
    }

    return newSettings || settings;
  }, defaultSettings);
}
