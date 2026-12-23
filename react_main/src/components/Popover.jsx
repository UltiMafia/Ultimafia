import React, { useState, useEffect, useLayoutEffect, useContext, useRef, useMemo } from "react";
import axios from "axios";
import { Link as RouterLink } from "react-router-dom";

import { GameStates } from "Constants";
import { SiteInfoContext } from "Contexts";
import { Time } from "components/Basic";
import { ScheduledCountdown } from "components/ScheduledCountdown";
import {
  SmallRoleList,
  GameStateIcon,
  FullRoleList,
  getAlignmentColor,
} from "components/Setup";
import { useErrorAlert } from "components/Alerts";
import { NameWithAvatar } from "pages/User/UserWidgets";

import { Box, Divider, Link, Popover, Stack, Typography } from "@mui/material";
import { usePopoverOpen } from "hooks/usePopoverOpen";
import { useIsPhoneDevice } from "hooks/useIsPhoneDevice";
import { GameSettingCount } from "./Roles";
import { KUDOS_ICON } from "pages/User/profileIcons";
import { useSheet } from "./Sheet";
import { useAppLocation, useViewActive } from "../hooks/useViewActivity";
import { LatestRequest } from "../lib/latestRequest.js";
import { activateOnEnterOrSpace } from "../utils/keyboard";

export function PopoverContent({ title, content, page = null, icon = <></>, subTitle = <></> }) {
  let wrappedTitle = (
    <Stack
      direction="row"
      spacing={1}
      className="mui-popover-title"
      sx={{
        p: 1,
        alignItems: "center",
        cursor: page ? "pointer" : "default",
        color: page ? "var(--mui-palette-primary-main)" : undefined,
        "&:hover": page ? { bgcolor: "rgba(12, 12, 12, 0.15)" } : undefined,
      }}
    >
      {icon}
      <Stack direction="column" sx={{
        justifyContent: "end",
      }}>
        <Typography variant="h2">
          {title}
        </Typography>
        {subTitle}
      </Stack>
    </Stack>
  );

  if (page) {
    wrappedTitle = (
      <Link
        component={RouterLink}
        to={page}
        sx={{ opacity: 1, "&:hover": { opacity: 1 } }}
      >
        {wrappedTitle}
      </Link>
    );
  }

  return (
    <Stack direction="column" bgcolor="var(--scheme-color)">
      {wrappedTitle}
      <Stack direction="column" spacing={1} padding={1}>
        {content}
      </Stack>
    </Stack>
  );
}

export const InfoPopover = function ({
  showPopover,
  popoverOpen,
  openByClick,
  anchorEl,
  closePopover,
  page,
  title,
  content,
  icon,
  subTitle,
  sheetRequestRef,
  anchorOrigin = { vertical: "center", horizontal: "right" },
  transformOrigin = { vertical: "center", horizontal: "left" },
}) {
  // Every hook lives above the early returns.
  //
  // This used to call useMemo *after* the return, which changed the hook count
  // whenever `content` flipped between null and non-null -- React rejects that
  // with "rendered fewer hooks than expected". Its dependency list also left out
  // popoverOpen, anchorEl and content, so it could hand back an element built
  // from stale props. Dropping the memo fixes both; it was not saving anything
  // worth the risk.
  const isPhone = useIsPhoneDevice();

  // On a phone the details open as a sheet instead of a card anchored to the
  // icon: a card pinned to a 20px glyph is a poor target for a thumb. Wider
  // screens keep the anchored card. Content already fetched is reused, so
  // reopening the same thing is instant.
  useEffect(() => {
    if (!isPhone || showPopover === false || !popoverOpen) {
      sheetRequestRef?.current?.close();
      return;
    }
    if (content === null) return;

    const sheetRequest = sheetRequestRef?.current;
    if (!sheetRequest?.isCurrent()) return;
    const render = () => <PopoverContent
        page={page}
        title={title}
        content={content}
        icon={icon}
        subTitle={subTitle}
      />;
    // An update does not open a new sheet or steal another caller's ownership.
    if (!sheetRequest.update(render)) sheetRequest.show(render);
  }, [isPhone, popoverOpen, content, showPopover, page, title, icon, subTitle, sheetRequestRef]);

  if (content === null) {
    return <></>;
  }

  if (isPhone) {
    return <></>;
  }

  return (
      <Popover
        open={showPopover !== false && popoverOpen}
        sx={{ pointerEvents: openByClick ? "auto" : "none" }}
        anchorEl={anchorEl}
        anchorOrigin={anchorOrigin}
        transformOrigin={transformOrigin}
        onClose={closePopover}
        disableScrollLock
        disableRestoreFocus
        slotProps={{
          paper: {
            sx: {
              width: "320px",
            },
          },
        }}
      >
        <PopoverContent page={page} title={title} content={content} icon={icon} subTitle={subTitle} />
      </Popover>
  );
};

export function usePopover({ path, type, postprocessData, onData }) {
  const siteInfo = useContext(SiteInfoContext);
  const [result, setResult] = useState(null);
  const isPhone = useIsPhoneDevice();
  const active = useViewActive();
  const location = useAppLocation();
  const requests = useRef(new LatestRequest());
  const sheetRequestRef = useRef(null);
  const mountedRef = useRef(true);

  const {
    popoverOpen,
    openByClick,
    anchorEl,
    handleClick,
    handleMouseEnter,
    handleMouseLeave,
    closePopover,
  } = usePopoverOpen();

  const { reserveSheet } = useSheet();

  // Closing the popover has to close its sheet too: call sites call this after
  // they act (picking a predicted role), and on a phone the sheet is what is on
  // screen. closeSheet is idempotent, so this cannot loop.
  function closePopoverAndSheet() {
    requests.current.invalidate();
    closePopover();
    sheetRequestRef.current?.close();
    sheetRequestRef.current = null;
  }

  function openWithSheet(event, handler) {
    if (!active) return;
    if (isPhone && !sheetRequestRef.current?.isCurrent()) {
      sheetRequestRef.current = reserveSheet(() => {
        requests.current.invalidate();
        if (mountedRef.current) closePopover();
      });
    }
    handler(event);
  }

  const errorAlert = useErrorAlert();

  const content = useMemo(() => {
    if (!result || result.path !== path || result.type !== type) return null;
    if (result.error) return "Error fetching data";
    const data = { ...result.data };
    if (postprocessData) postprocessData(data);
    switch (type) {
      case "setup":
        return parseSetupPopover(data, siteInfo);
      case "deck":
        return parseDeckPopover(data);
      case "wordDeck":
        return parseWordDeckPopover(data);
      case "rolePrediction":
        return parseRolePredictionPopover(data);
      case "role":
        return parseRolePopover(data.roleName, data.modifiers);
      case "modifier":
        return parseModifierPopover(data.roleName);
      case "roleGroup":
        return parseRoleGroupPopover(data);
      case "game":
        return parseGamePopover(data);
    }
    return null;
  }, [result, path, type, siteInfo, postprocessData]);

  useEffect(
    function () {
      if (active && popoverOpen && content === null) {
        const request = requests.current.begin();
        let promise;

        if (path instanceof Promise) {
          promise = path;
        } else {
          promise = axios.get(path, { signal: request.signal });
        }
        promise
          .then((res) => {
            if (!request.isCurrent()) return;
            setResult({ path, type, data: res.data });
            if (onData) onData(res.data);
          })
          .catch((e) => {
            if (!request.isCurrent()) return;
            console.error(e);
            errorAlert(e);
            setResult({ path, type, error: true });
          });
      }
      return () => requests.current.invalidate();
    },
    [popoverOpen, active, path, type, location.key, location.pathname, location.search, location.hash]
  );

  useLayoutEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      requests.current.invalidate();
      sheetRequestRef.current?.close();
    };
  }, []);

  const clickWithSheet = (event) => openWithSheet(event, handleClick);
  const interactiveProps = {
    role: "button",
    tabIndex: 0,
    onClick: clickWithSheet,
    onKeyDown: (event) => activateOnEnterOrSpace(event, clickWithSheet),
    "aria-haspopup": "true",
    "aria-expanded": popoverOpen,
  };

  return {
    popoverOpen,
    openByClick,
    anchorEl,
    handleClick: clickWithSheet,
    handleMouseEnter: isPhone ? undefined : handleMouseEnter,
    handleMouseLeave: isPhone ? undefined : handleMouseLeave,
    closePopover: closePopoverAndSheet,
    content,
    sheetRequestRef,
    interactiveProps,
  };
}

export function InfoSection({ title, children }) {
  return (
    <Stack
      direction="column"
      divider={<Divider orientation="horizontal" flexItem />}
    >
      <Typography fontWeight="bold">{title}</Typography>
      {children}
    </Stack>
  );
}

export function InfoRow({ title, content, multiRow = false }) {
  if (typeof content === "boolean") {
    content = content ? "☑️" : "❌";
  }

  if (multiRow) {
    return (
      <Stack direction="column">
        <Typography>
          {title}
          {":"}
        </Typography>
        {content}
      </Stack>
    );
  } else {
    return (
      <Stack direction="row" alignItems="center" spacing={1}>
        <Typography>
          {title}
          {":"}
        </Typography>
        <Stack
          direction="row"
          sx={{
            marginLeft: "auto !important",
            minWidth: "1.5rem",
            justifyContent: "center",
          }}
        >
          {content}
        </Stack>
      </Stack>
    );
  }
}

export function SetupInfo({ setup, gameTypeOptions }) {
  const siteInfo = useContext(SiteInfoContext);
  const [content, setContent] = useState([]);

  useEffect(() => {
    setContent(parseSetupPopover(setup, siteInfo, gameTypeOptions));
  }, [setup.id, gameTypeOptions]);

  return <Stack direction="column">{content}</Stack>;
}

export function parseSetupPopover(setup, siteInfo, gameTypeOptions = {}) {
  const result = [];

  //Creator
  if (setup.creator) {
    const name = (
      <NameWithAvatar
        small
        id={setup.creator.id}
        name={setup.creator.name}
        avatar={setup.creator.avatar}
      />
    );
    result.push(<InfoRow title="Created By" content={name} key="createdBy" />);
  }
  result.push(<InfoRow title="ID" content={setup.id} key="setupId" />);

  const IMPORTANT_GAME_SETTINGS = ["Whispers"];
  const gameSettingsList = siteInfo.gamesettings?.[setup.gameType];
  let settings = (gameSettingsList || []).map((gameSetting) => {
    if (!gameSetting) return;
    let setupValue = setup.gameSettings[gameSetting.name];
    if (setupValue === undefined) {
      setupValue = false;
    }

    if (gameSetting.name.includes("x10")) {
      return;
    }
    if (gameSetting.requires) {
      for (const requirement of gameSetting.requires) {
        if (
          !(requirement in setup.gameSettings) ||
          !setup.gameSettings[requirement]
        ) {
          return;
        }
      }
    }
    if (
      setupValue === false &&
      !IMPORTANT_GAME_SETTINGS.includes(gameSetting.name)
    ) {
      return;
    }

    // Remain as false if setting is disabled otherwise display the icon for the game setting
    const gameSettingCount =
      setupValue === false ? (
        false
      ) : (
        <GameSettingCount
          iconLength={"1.5em"}
          role={gameSetting.name}
          count={typeof setupValue === "number" ? setupValue : 1}
          gameType={setup.gameType}
        />
      );

    return (
      <InfoRow
        title={gameSetting.name}
        content={gameSettingCount}
        key={gameSetting.name}
      />
    );
  });

  // Common settings (Mafia only — minigames don't surface these)
  if (setup.gameType === "Mafia") {
    result.push(
      <InfoSection title="Common settings">
        <InfoRow title="Players" content={setup.total} key="players" />
        <InfoRow title="Ranked Allowed" content={setup.ranked} key="ranked" />
        <InfoRow
          title="Competitive Allowed"
          content={setup.competitive}
          key="competitive"
        />
      </InfoSection>
    );
  }
  if (settings && setup.gameType === "Mafia") {
    result.push(<InfoSection title="Game Settings">{settings}</InfoSection>);
  }
  /*
      <InfoRow title="Must Act" content={setup.mustAct} key="mustAct" />
      <InfoRow
        title="Must Condemn"
        content={setup.mustCondemn}
        key="mustCondemn"
      />
      <InfoRow
        title="Whispers enabled"
        content={setup.whispers}
        key="whispers"
      />
      {setup.whispers && (
        <InfoRow
          title="Whisper leak rate"
          content={`${setup.leakPercentage}%`}
          key="leakPercentage"
        />
      )}

  */

  // Minigame settings come from the live game instance — skip if unavailable
  // (e.g., when browsing a setup that hasn't been hosted yet)
  const hasGameTypeOptions =
    gameTypeOptions && Object.keys(gameTypeOptions).length > 0;

  if (setup.gameType === "Mafia" && setup.numMissions != null) {
    result.push(
      <InfoSection title="Mission settings">
        <InfoRow
          title="First Team Size"
          content={setup.firstTeamSize}
          key="firstTeamSize"
        />
        <InfoRow
          title="Last Team Size"
          content={setup.lastTeamSize}
          key="lastTeamSize"
        />
        <InfoRow
          title="Number of Missions"
          content={setup.numMissions}
          key="numMissions"
        />
        <InfoRow
          title="Team Formation Attempts"
          content={setup.teamFailLimit}
          key="teamFailLimit"
        />
      </InfoSection>
    );
  }

  switch (setup.gameType) {
    /*
    case "Mafia":
      result.push(
        <InfoSection title="Mafia specific settings">
          <InfoRow
            title="Starting State"
            content={<GameStateIcon state={setup.startState} size="1rem" />}
            key="startState"
          />
          <InfoRow title="Dawn" content={setup.dawn} key="dawn" />
          <InfoRow title="Last Will" content={setup.lastWill} key="lastWill" />
          <InfoRow title="No Reveal" content={setup.noReveal} key="noReveal" />
          <InfoRow
            title="Votes Invisible"
            content={setup.votesInvisible}
            key="votesInvis"
          />
        </InfoSection>
      );
      break;
      */
    case "Jotto":
      if (!hasGameTypeOptions) break;
      result.push(
        <InfoSection title="Jotto settings">
          <InfoRow title="Word Length" content={gameTypeOptions.wordLength} key="wordLength" />
          <InfoRow title="Duplicate Letters" content={gameTypeOptions.duplicateLetters} key="duplicateLetters" />
          <InfoRow title="Competitive Mode" content={gameTypeOptions.competitiveMode} key="competitiveMode" />
          <InfoRow title="Forbidden Mode" content={gameTypeOptions.forbiddenMode} key="forbiddenMode" />
          <InfoRow title="Win With Anagrams" content={gameTypeOptions.winOnAnagrams} key="winOnAnagrams" />
          {gameTypeOptions.winOnAnagrams && (
            <InfoRow title="No. Anagrams Required" content={gameTypeOptions.numAnagramsRequired} key="numAnagramsRequired" />
          )}
        </InfoSection>
      );
      break;
    case "Acrotopia":
      if (!hasGameTypeOptions) break;
      result.push(
        <InfoSection title="Acrotopia settings">
          <InfoRow title="No. Rounds" content={gameTypeOptions.roundAmt} key="roundAmt" />
          <InfoRow title="Acronym Size" content={gameTypeOptions.acronymSize} key="acronymSize" />
          <InfoRow title="Enable Punctuation" content={gameTypeOptions.enablePunctuation} key="enablePunctuation" />
          <InfoRow title="Standardise Capitalisation" content={gameTypeOptions.standardiseCapitalisation} key="standardiseCapitalisation" />
          {gameTypeOptions.standardiseCapitalisation && (
            <InfoRow title="Turn on Caps" content={gameTypeOptions.turnOnCaps} key="turnOnCaps" />
          )}
        </InfoSection>
      );
      break;
    case "Wacky Words":
      if (!hasGameTypeOptions) break;
      result.push(
        <InfoSection title="Wacky Words settings">
          <InfoRow title="No. Rounds" content={gameTypeOptions.roundAmt} key="roundAmt" />
          <InfoRow title="Acronym Size" content={gameTypeOptions.acronymSize} key="acronymSize" />
          <InfoRow title="Enable Punctuation" content={gameTypeOptions.enablePunctuation} key="enablePunctuation" />
          <InfoRow title="Standardise Capitalisation" content={gameTypeOptions.standardiseCapitalisation} key="standardiseCapitalisation" />
          {gameTypeOptions.standardiseCapitalisation && (
            <InfoRow title="Turn on Caps" content={gameTypeOptions.turnOnCaps} key="turnOnCaps" />
          )}
          <InfoRow title="Ranked Choice Voting" content={gameTypeOptions.isRankedChoice} key="isRankedChoice" />
          <InfoRow title="Votes into Points" content={gameTypeOptions.votesToPoints} key="votesToPoints" />
        </InfoSection>
      );
      break;
    case "Draw It":
      if (!hasGameTypeOptions) break;
      result.push(
        <InfoSection title="Draw It settings">
          <InfoRow title="No. Rounds" content={gameTypeOptions.roundAmt} key="roundAmt" />
          <InfoRow title="Word Deck" content={gameTypeOptions.wordDeckId || "(default)"} key="wordDeckId" />
        </InfoSection>
      );
      break;
    case "Bounce":
      if (!hasGameTypeOptions) break;
      result.push(
        <InfoSection title="Bounce settings">
          <InfoRow title="Mode" content={gameTypeOptions.mode} key="mode" />
          <InfoRow title="Rounds to Win" content={gameTypeOptions.roundsToWin} key="roundsToWin" />
          <InfoRow title="Round Time" content={`${gameTypeOptions.roundTime}s`} key="roundTime" />
          <InfoRow title="Map" content={gameTypeOptions.mapName} key="mapName" />
        </InfoSection>
      );
      break;
    case "Liars Dice":
      if (!hasGameTypeOptions) break;
      result.push(
        <InfoSection title="Liars Dice settings">
          <InfoRow title="Wild Ones" content={gameTypeOptions.wildOnes} key="wildOnes" />
          <InfoRow title="Spot On" content={gameTypeOptions.spotOn} key="spotOn" />
          <InfoRow title="Starting Dice" content={gameTypeOptions.startingDice} key="startingDice" />
        </InfoSection>
      );
      break;
    case "Texas Hold Em":
      if (!hasGameTypeOptions) break;
      result.push(
        <InfoSection title="Texas Hold Em settings">
          <InfoRow title="Minimum Bet" content={gameTypeOptions.minimumBet} key="minimumBet" />
          <InfoRow title="Starting Chips" content={gameTypeOptions.startingChips} key="startingChips" />
          <InfoRow title="Max Rounds" content={gameTypeOptions.MaxRounds} key="MaxRounds" />
        </InfoSection>
      );
      break;
    case "Cheat":
      if (!hasGameTypeOptions) break;
      result.push(
        <InfoSection title="Cheat settings">
          <InfoRow title="Max Rounds" content={gameTypeOptions.MaxRounds} key="MaxRounds" />
        </InfoSection>
      );
      break;
    case "Ratscrew":
      if (!hasGameTypeOptions) break;
      result.push(
        <InfoSection title="Ratscrew settings">
          <InfoRow title="Max Rounds" content={gameTypeOptions.MaxRounds} key="MaxRounds" />
          <InfoRow title="Sum to 10" content={!!gameTypeOptions.sumToTen} key="sumToTen" />
          <InfoRow title="Marriage (K+Q)" content={!!gameTypeOptions.marriageRule} key="marriageRule" />
        </InfoSection>
      );
      break;
    case "Connect Four":
      if (!hasGameTypeOptions) break;
      result.push(
        <InfoSection title="Connect Four settings">
          <InfoRow title="Board Horizontal Size" content={gameTypeOptions.boardX} key="boardX" />
          <InfoRow title="Board Vertical Size" content={gameTypeOptions.boardY} key="boardY" />
        </InfoSection>
      );
      break;
    case "Dice Wars":
      if (!hasGameTypeOptions) break;
      result.push(
        <InfoSection title="Dice Wars settings">
          <InfoRow title="Number of Hexes" content={gameTypeOptions.mapSize} key="mapSize" />
          <InfoRow title="Max Dice Per Territory" content={gameTypeOptions.maxDice} key="maxDice" />
        </InfoSection>
      );
      break;
    case "Battlesnakes":
      if (!hasGameTypeOptions) break;
      result.push(
        <InfoSection title="Battlesnakes settings">
          <InfoRow title="Board Size" content={gameTypeOptions.boardSize} key="boardSize" />
          <InfoRow title="Dead Snakes Block" content={gameTypeOptions.deadSnakeObstacles} key="deadSnakeObstacles" />
          <InfoRow title="Walls Wrap Around" content={gameTypeOptions.ifWallsAreTransparent} key="ifWallsAreTransparent" />
        </InfoSection>
      );
      break;
  }

  // Roles section + FullRoleList (Mafia only — minigames don't have role sets)
  if (setup.gameType === "Mafia") {
    let rolesetSettings = [];

    if (setup.closed) {
      rolesetSettings.push(
        <InfoRow title="Unique Roles" content={setup.unique} key="uniqueRoles" />
      );

      if (setup.unique) {
        rolesetSettings.push(
          <InfoRow
            title="Unique Without Modifier"
            content={setup.uniqueWithoutModifier}
            key="uniqueRolesWithoutModifier"
          />
        );
      }

      rolesetSettings.push(
        <InfoRow
          title="Role Groups"
          content={setup.useRoleGroups}
          key="useRoleGroups"
        />
      );
    }

    let multiName = setup.useRoleGroups ? "Role Groups" : "Role Sets";
    const sectionName =
      !setup.closed && setup.roles.length > 1 ? multiName : "Roles";
    result.push(
      <InfoSection title={sectionName} key="roles">
        <InfoRow title="Closed roles" content={setup.closed} />
        <InfoRow
          title="Separate Conversion Phases"
          content={setup.separateConversionPhases === true}
        />
        {rolesetSettings}
      </InfoSection>
    );

    result.push(<FullRoleList setup={setup} key="fullRoleList" compact />);
  }

  return result;
}

export function parseDeckPopover(deck) {
  const result = [];

  // ID
  result.push(<InfoRow title="ID" content={deck.id} key="id" />);

  //Creator
  if (deck.creator) {
    const name = (
      <NameWithAvatar
        small
        id={deck.creator.id}
        name={deck.creator.name}
        avatar={deck.creator.avatar}
      />
    );
    result.push(<InfoRow title="Created By" content={name} key="createdBy" />);
  }

  // Disabled
  if (deck.disabled) {
    result.push(
      <InfoRow
        title="Disabled"
        content="The deck has been disabled by a moderator and cannot be used."
        key="disabled"
      />
    );
  }

  // Profiles
  result.push(
    <InfoSection
      title={`Profiles (${deck.profiles?.length || 0})`}
      key="profiles"
    >
      <Box
        sx={{
          display: "flex",
          flexDirection: "column",
          gap: 0.75,
          maxHeight: 240,
          overflowY: "auto",
        }}
      >
        {(deck.profiles || []).map((profile) => {
          return (
            <NameWithAvatar
              noLink={true}
              deckProfile={true}
              small
              id={profile.id}
              name={profile.name}
              avatar={profile.avatar !== undefined}
              avatarId={profile.id}
              key={profile.id}
            />
          );
        })}
      </Box>
    </InfoSection>
  );

  return result;
}

export function parseWordDeckPopover(deck) {
  const result = [];

  result.push(<InfoRow title="ID" content={deck.id} key="id" />);

  if (deck.creator) {
    const name = (
      <NameWithAvatar
        small
        id={deck.creator.id}
        name={deck.creator.name}
        avatar={deck.creator.avatar}
      />
    );
    result.push(<InfoRow title="Created By" content={name} key="createdBy" />);
  }

  if (deck.disabled) {
    result.push(
      <InfoRow
        title="Disabled"
        content="The deck has been disabled by a moderator and cannot be used."
        key="disabled"
      />
    );
  }

  if (deck.description) {
    result.push(
      <InfoRow title="Description" content={deck.description} key="description" />
    );
  }

  const words = Array.isArray(deck.words) ? deck.words : [];
  result.push(
    <InfoSection title={`Words (${words.length})`} key="words">
      <Box sx={{ maxHeight: 240, overflowY: "auto" }}>
        <Typography variant="body2" sx={{ lineHeight: 1.5 }}>
          {words.length ? words.join(", ") : "(no words)"}
        </Typography>
      </Box>
    </InfoSection>
  );

  return result;
}

export function parseRolePredictionPopover(data) {
  let roleset = Object.keys(data.roles);
  roleset.unshift(undefined);

  return (
    <SmallRoleList
      roles={roleset}
      makeRolePrediction={data.makeRolePrediction}
      gameType={data.gameType}
      setup={data.setup}
      otherRoles={data.otherRoles}
      includeSearchBar
    />
  );
}

export function parseRoleGroupPopover(data) {
  let roleset = Object.keys(data.roles);

  return (
    <SmallRoleList
      roles={roleset}
      gameType={data.gameType}
      setup={data.setup}
      otherRoles={data.otherRoles}
    />
  );
}

export function parseGamePopover(game) {
  const result = [];

  //Scheduled
  if (game.settings.scheduled)
    result.push(
      <InfoRow
        title="Scheduled For"
        content={
          <>
            {new Date(game.settings.scheduled).toLocaleString()} (
            <ScheduledCountdown scheduled={game.settings.scheduled} prefix="in " />
            )
          </>
        }
        key="scheduledFor"
      />
    );

  //Players
  const playerList = [];
  const playerAlignmentMap = JSON.parse(game.playerAlignmentMap || "{}");
  let playerIdMap = JSON.parse(game.playerIdMap || "{}");
  const displayWinners = Object.keys(playerIdMap).length > 0;
  let winnerCount = game.winners ? game.winners.length : 0;

  const totalPlayers = game.totalPlayers
    ? game.totalPlayers
    : game.players.length;
  for (let i = 0; i < totalPlayers; i++) {
    let key = i;
    let userId = null;
    let avatarProps = {};
    let isWinner = false;
    if (i < game.players.length) {
      // Real player
      const player = game.players[i];
      userId = player.id;

      key = userId;
      avatarProps = {
        id: player.id,
        name: player.name,
        avatar: player.avatar,
      };
    } else {
      // Guest
      const idKeys = Object.keys(playerIdMap);
      if (idKeys.length > 0) {
        userId = idKeys[0];
        key = userId;
      } else {
        if (winnerCount > 0) {
          winnerCount--;
          isWinner = true;
        }
      }
      avatarProps = {
        name: "[Guest]",
      };
    }

    if (userId && userId in playerIdMap) {
      if (game.winners && game.winners.includes(playerIdMap[userId])) {
        isWinner = true;
        winnerCount--;
      }
      delete playerIdMap[userId];
    }
    const isKudos =
      (game.kudosReceiver && game.kudosReceiver === userId) ||
      (game.kudosReceivers || []).includes(userId);
    const alignmentColor = getAlignmentColor(playerAlignmentMap[userId]);

    let trophies = [];
    if (isKudos) {
      trophies.push(
        <img
          className="pixel-art"
          src={KUDOS_ICON}
          alt="Kudos"
          width="20px"
          height="20px"
          key="kudos"
        />
      );
    }
    if (displayWinners) {
      if (isWinner) {
        trophies.push(
          <i
            className="fas fa-trophy"
            key="winner"
            style={{ color: "yellow" }}
          />
        );
      }
    }

    trophies = trophies.map((trophy) => (
      <Stack
        direction="row"
        style={{ minWidth: "1.5rem", justifyContent: "center" }}
        key={trophy.key}
      >
        {trophy}
      </Stack>
    ));

    const userRatingChange = game.skillRatingChanges?.find(c => c.userId === userId);
    if (userRatingChange) {
      const rankDelta = userRatingChange.muDelta - 3 * userRatingChange.sigmaDelta;
      const isPositive = rankDelta >= 0;
      const formattedDelta = (isPositive ? "+" : "") + rankDelta.toFixed(2);
      trophies.push(
        <Box
          sx={{
            px: 0.75,
            py: 0.15,
            fontSize: "0.7rem",
            fontWeight: "bold",
            backgroundColor: isPositive ? "success.dark" : "error.dark",
            color: "white",
            borderRadius: 1,
            display: "inline-flex",
            alignItems: "center",
            marginLeft: 0.5
          }}
          key="ratingDelta"
        >
          {formattedDelta}
        </Box>
      );
    }

    playerList.push(
      <Stack
        direction="row"
        spacing={1}
        sx={{
          alignItems: "center",
          position: "relative",
          zIndex: 1,
          "&::before": {
            content: '""',
            position: "absolute",
            top: 0,
            left: 0,
            width: "100%",
            height: "100%",
            backgroundColor: alignmentColor,
            borderTopLeftRadius: "var(--mui-shape-borderRadius)",
            borderBottomLeftRadius: "var(--mui-shape-borderRadius)",
            opacity: 0.05,
            zIndex: -1,
          },
        }}
      >
        <Box
          sx={{
            backgroundColor: alignmentColor,
            borderTopLeftRadius: "var(--mui-shape-borderRadius)",
            borderBottomLeftRadius: "var(--mui-shape-borderRadius)",
            alignSelf: "stretch",
            minWidth: "8px",
          }}
        />
        <NameWithAvatar small {...avatarProps} />
        <Stack
          direction="row"
          spacing={0.5}
          sx={{
            minHeight: "1.5rem",
            alignItems: "center",
            marginLeft: "auto !important",
          }}
        >
          {trophies}
        </Stack>
      </Stack>
    );
  }

  result.push(
    <InfoSection title="Players" key="players">
      <Stack direction="column" spacing={0.5} paddingTop={0.5}>
        {playerList}
      </Stack>
    </InfoSection>
  );

  result.push(
    <InfoSection title="Time" key="timestamps">
      {game.createTime && (
        <InfoRow
          title="Created"
          content={new Date(game.createTime).toLocaleString()}
          key="createdAt"
        />
      )}
      {game.startTime && (
        <InfoRow
          title="Started"
          content={new Date(game.startTime).toLocaleString()}
          key="startedAt"
        />
      )}
      {game.endTime && (
        <InfoRow
          title="Ended"
          content={new Date(game.endTime).toLocaleString()}
          key="endedAt"
        />
      )}
    </InfoSection>
  );

  //State lengths
  const stateLengths = [];

  for (let stateName of GameStates[game.type] || []) {
    stateLengths.push(
      <InfoRow
        title={stateName}
        content={<Time millisec={game.settings.stateLengths[stateName]} />}
        key={stateName}
      />
    );
  }

  result.push(
    <InfoSection title="State Lengths" key="stateLengths">
      {stateLengths}
    </InfoSection>
  );

  // Common settings
  result.push(
    <InfoSection title="Common settings">
      <InfoRow title="Ranked" content={game.settings.ranked} key="ranked" />
      <InfoRow
        title="Competitive"
        content={game.settings.competitive}
        key="competitive"
      />
      <InfoRow
        title="Spectating"
        content={game.settings.spectating}
        key="spectating"
      />
      <InfoRow
        title="Guests Allowed"
        content={game.settings.guests}
        key="guests"
      />
      <InfoRow
        title="Ready Check"
        content={game.settings.readyCheck}
        key="readyCheck"
      />
      <InfoRow title="No Vegging" content={game.settings.noVeg} key="noVeg" />
      <InfoRow
        title="Anonymous"
        content={game.settings.anonymousGame}
        key="anonymous"
      />
      {game.settings.anonymousGame && (
        <InfoRow
          title="Anonymous Deck"
          content={`${game.settings.anonymousDeck
            .map((d) => d.name)
            .join(", ")} (${game.settings.anonymousDeck
            .map((d) => d.id)
            .join(", ")})`}
          key="anonymousDeck"
        />
      )}
    </InfoSection>
  );

  switch (game.type) {
    case "Mafia":
      var extendLength = game.settings.gameTypeOptions.extendLength || 3;
      var pregameWaitLength =
        game.settings.gameTypeOptions.pregameWaitLength || 1;
      var advancedHosting = game.settings.gameTypeOptions.advancedHosting;
      result.push(
        <InfoSection title="Mafia specific settings">
          <InfoRow
            title="Extension Length"
            content={<Time millisec={extendLength * 60 * 1000} />}
            key="extendLength"
          />
          <InfoRow
            title="Pregame Wait Length"
            content={<Time millisec={pregameWaitLength * 60 * 60 * 1000} />}
            key="pregameWaitLength"
          />
          <InfoRow
            title="Advanced Hosting"
            content={advancedHosting}
            key="advancedHosting"
          />
        </InfoSection>
      );
      break;
    case "Jotto":
      const duplicateLetters = game.settings.gameTypeOptions.duplicateLetters;
      const competitiveMode = game.settings.gameTypeOptions.competitiveMode;
      const winOnAnagrams = game.settings.gameTypeOptions.winOnAnagrams;
      result.push(
        <InfoSection title="Jotto specific settings">
          <InfoRow
            title="Duplicate Letters"
            content={duplicateLetters}
            key="duplicateLetters"
          />
          <InfoRow
            title="Competitive Mode"
            content={competitiveMode}
            key="competitiveMode"
          />
          <InfoRow
            title="Win With Anagrams"
            content={winOnAnagrams}
            key="winOnAnagrams"
          />
          {winOnAnagrams && (
            <InfoRow
              title="No. Anagrams Required"
              content={game.settings.gameTypeOptions.numAnagramsRequired}
              key="numAnagramsRequired"
            />
          )}
        </InfoSection>
      );
      break;
    case "Acrotopia":
      const roundAmt = game.settings.gameTypeOptions.roundAmt;
      const acronymSize = game.settings.gameTypeOptions.acronymSize;
      const enablePunctuation = game.settings.gameTypeOptions.enablePunctuation;
      const standardiseCapitalisation =
        game.settings.gameTypeOptions.standardiseCapitalisation;
      result.push(
        <InfoSection title="Acrotopia specific settings">
          <InfoRow title="No. Rounds" content={roundAmt} key="roundAmt" />
          <InfoRow
            title="Acronym Size"
            content={acronymSize}
            key="acronymSize"
          />
          <InfoRow
            title="Enable Punctuation"
            content={enablePunctuation}
            key="enablePunctuation"
          />
          <InfoRow
            title="Standardise Capitalisation"
            content={standardiseCapitalisation}
            key="standardiseCapitalisation"
          />
          {standardiseCapitalisation && (
            <InfoRow
              title="Turn on Caps"
              content={game.settings.gameTypeOptions.turnOnCaps}
              key="turnOnCaps"
            />
          )}
        </InfoSection>
      );
      break;
    case "Wacky Words":
      const roundAmtWW = game.settings.gameTypeOptions.roundAmt;
      const acronymSizeWW = game.settings.gameTypeOptions.acronymSize;
      const enablePunctuationWW =
        game.settings.gameTypeOptions.enablePunctuation;
      const standardiseCapitalisationWW =
        game.settings.gameTypeOptions.standardiseCapitalisation;
      result.push(
        <InfoSection title="Wacky Words specific settings">
          <InfoRow title="No. Rounds" content={roundAmtWW} key="roundAmt" />
          <InfoRow
            title="Acronym Size"
            content={acronymSizeWW}
            key="acronymSize"
          />
          <InfoRow
            title="Enable Punctuation"
            content={enablePunctuationWW}
            key="enablePunctuation"
          />
          <InfoRow
            title="Standardise Capitalisation"
            content={standardiseCapitalisationWW}
            key="standardiseCapitalisation"
          />
          {standardiseCapitalisationWW && (
            <InfoRow
              title="Turn on Caps"
              content={game.settings.gameTypeOptions.turnOnCaps}
              key="turnOnCaps"
            />
          )}
        </InfoSection>
      );
      break;
    case "Draw It":
      const roundAmtDI = game.settings.gameTypeOptions.roundAmt;
      const wordDeckIdDI = game.settings.gameTypeOptions.wordDeckId;
      result.push(
        <InfoSection title="Draw It specific settings">
          <InfoRow title="No. Rounds" content={roundAmtDI} key="roundAmt" />
          <InfoRow
            title="Word Deck"
            content={wordDeckIdDI || "(default)"}
            key="wordDeckId"
          />
        </InfoSection>
      );
      break;
    case "Bounce":
      const bounceOptions = game.settings.gameTypeOptions || {};
      result.push(
        <InfoSection title="Bounce specific settings">
          <InfoRow title="Mode" content={bounceOptions.mode} key="mode" />
          <InfoRow
            title="Rounds to Win"
            content={bounceOptions.roundsToWin}
            key="roundsToWin"
          />
          <InfoRow
            title="Round Time"
            content={`${bounceOptions.roundTime}s`}
            key="roundTime"
          />
          <InfoRow
            title="Map"
            content={`${bounceOptions.mapName || "Classic"} — ${
              bounceOptions.mapAuthor || "Chaz (bonk.io)"
            }`}
            key="mapName"
          />
        </InfoSection>
      );
      break;
    case "Liars Dice":
      result.push(
        <InfoSection title="Liars Dice specific settings">
          <InfoRow
            title="Wild Ones"
            content={game.settings.gameTypeOptions.wildOnes}
            key="wildOnes"
          />
          <InfoRow
            title="Spot On"
            content={game.settings.gameTypeOptions.spotOn}
            key="spotOn"
          />
          <InfoRow
            title="Starting Dice"
            content={game.settings.gameTypeOptions.startingDice}
            key="startingDice"
          />
        </InfoSection>
      );
      break;
    case "Texas Hold Em":
      result.push(
        <InfoSection title="Texas Hold Em specific settings">
          <InfoRow
            title="Minimum Bet"
            content={game.settings.gameTypeOptions.minimumBet}
            key="minimumBet"
          />
          <InfoRow
            title="Starting Chips"
            content={game.settings.gameTypeOptions.startingChips}
            key="startingChips"
          />
          <InfoRow
            title="Max Rounds"
            content={game.settings.gameTypeOptions.MaxRounds}
            key="MaxRounds"
          />
        </InfoSection>
      );
      break;
    case "Cheat":
      result.push(
        <InfoSection title="Cheat specific settings">
          <InfoRow
            title="Max Rounds"
            content={game.settings.gameTypeOptions.MaxRounds}
            key="MaxRounds"
          />
        </InfoSection>
      );
      break;
    case "Ratscrew":
      result.push(
        <InfoSection title="Ratscrew specific settings">
          <InfoRow
            title="Max Rounds"
            content={game.settings.gameTypeOptions.MaxRounds}
            key="MaxRounds"
          />
          <InfoRow
            title="Sum to 10"
            content={!!game.settings.gameTypeOptions.sumToTen}
            key="sumToTen"
          />
          <InfoRow
            title="Marriage (K+Q)"
            content={!!game.settings.gameTypeOptions.marriageRule}
            key="marriageRule"
          />
        </InfoSection>
      );
      break;
  }

  return result;
}

export function parseRolePopover(role, modifiers) {
  const result = [];

  if (!role) {
    return [];
  }

  //Alignment
  result.push(
    <InfoRow title="Alignment" content={role.alignment} key="alignment" />
  );

  //Description
  const descLines = [];

  for (let i in role.description)
    descLines.push(<li key={i}>{role.description[i]}</li>);

  result.push(
    <InfoRow title="Description" content={<ul>{descLines}</ul>} key="desc" />
  );

  if (modifiers) {
    for (const modifier of modifiers) {
      result.push(
        <InfoRow
          title={`Modifier: ${modifier.name}`}
          content={
            <ul>
              <li key={modifier.name}>
                {role.alignment == "Event" && modifier.eventDescription != null
                  ? modifier.eventDescription
                  : modifier.description}
              </li>
            </ul>
          }
          key={modifier.name}
        />
      );
    }
  }

  return result;
}

export function parseModifierPopover(mod) {
  const result = [];

  if (!mod) {
    return [];
  }

  //Description
  const descLines = [mod.description];

  result.push(
    <InfoRow title="Description" content={<ul>{descLines}</ul>} key="desc" />
  );

  return result;
}
