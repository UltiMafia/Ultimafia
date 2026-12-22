import React, { useContext, useLayoutEffect, useRef, useState } from "react";
import { unstable_batchedUpdates } from "react-dom";

import { UserContext, SiteInfoContext } from "Contexts";
import { RoleCount } from "components/Roles";
import { filterProfanity } from "components/Basic";
import { SearchBar } from "components/Nav";
import { useIsPhoneDevice } from "hooks/useIsPhoneDevice";
import { hyphenDelimit } from "utils";

import {
  Box,
  Card,
  Divider,
  Grid,
  IconButton,
  Stack,
  Typography,
  useMediaQuery,
  Popover,
  Tooltip,
} from "@mui/material";
import { useTheme } from "@mui/material/styles";

import "css/setup.css";
import "css/roles.css";
import { usePopover, InfoPopover } from "components/Popover";
import { usePopoverOpen } from "hooks/usePopoverOpen";
import { PopoverContent } from "./Popover";
import { useNavigate } from "react-router-dom";
import { roleMatchesSearch } from "lib/roleMarkerSetup";

// Every setup on the page measures its icon strip after commit. Reading layout
// in each component's layout effect interleaves reads with the state updates
// that prune oversize rows, so one full lobby does a layout pass per row.
// Collect the reads from a commit into one microtask (still before paint) and
// publish all the answers in a single React update.
const pendingMeasurements = new Set();
let measureScheduled = false;
function scheduleMeasurement(measure) {
  pendingMeasurements.add(measure);
  if (measureScheduled) return;
  measureScheduled = true;
  Promise.resolve().then(() => {
    measureScheduled = false;
    const measurements = [...pendingMeasurements];
    pendingMeasurements.clear();
    unstable_batchedUpdates(() => {
      for (const run of measurements) run();
    });
  });
}

export default function Setup(props) {
  const user = useContext(UserContext);
  const siteInfo = useContext(SiteInfoContext);
  const isPhoneDevice = useIsPhoneDevice();
  const setupRef = useRef();
  const popoverProps = usePopover({
    path: `/api/setup/${props.setup.id}`,
    type: "setup",
    boundingEl: setupRef.current,
    postprocessData: (data) => (data.roles = JSON.parse(data.roles)),
  });
  const { popoverOpen, handleClick } = popoverProps;

  const iconContainerRef = useRef();
  const [maxIconsPerRow, setMaxIconsPerRow] = useState(null);
  const [setupIndex, setSetupIndex] = useState(0);

  // On mobile, always wrap icons onto multiple rows instead of pruning — narrow
  // containers often compute 0 fitting icons, which otherwise hides all roles.
  const wrapIcons = isPhoneDevice || (maxIconsPerRow && maxIconsPerRow <= 2);
  // Mobile shows every icon (no cap); desktop caps at a single row or 3 rows if
  // the container is narrow enough to trigger wrapping.
  const maxIconsTotal =
    maxIconsPerRow === null
      ? null
      : isPhoneDevice
      ? null
      : wrapIcons
      ? maxIconsPerRow * 3
      : maxIconsPerRow;

  if (typeof props.setup.roles == "string")
    props.setup.roles = JSON.parse(props.setup.roles);

  const backgroundColor = props.backgroundColor || undefined;
  const classList = props.classList || "";
  const disablePopover = props.disablePopover;
  const small = props.small ?? true;
  // Lets a parent that has other flexible content beside this setup ask for the
  // width the roles actually need instead of a share of the row.
  const fitContent = props.fitContent;
  const maxWidth = props.maxWidth ?? "100%";
  const useRoleGroups = props.setup.useRoleGroups;
  const multi =
    (!props.setup.closed || useRoleGroups) &&
    !useRoleGroups &&
    props.setup.roles.length > 1;

  // Prevent overflow.
  //
  // The read happens in a microtask before paint, batched with every other
  // Setup in the same commit. offsetLeft / offsetWidth read the same layout
  // information as getBoundingClientRect() without allocating a DOMRect per
  // call, and all reads run before any state is written.
  useLayoutEffect(() => {
    const container = iconContainerRef.current;
    if (!container || !container.lastChild) {
      return;
    }

    const measure = () => {
      if (!container.isConnected || !container.lastChild) return;
      // Offsets are relative to the same offsetParent, so they are directly
      // comparable and no absolute positioning is needed.
      const containerRightOffset = container.offsetLeft + container.offsetWidth;
      const lastChild = container.lastChild;
      const lastChildRightOffset = lastChild.offsetLeft + lastChild.offsetWidth;

      if (lastChildRightOffset <= containerRightOffset) {
        return; // Not overflowing — nothing to prune.
      }

      // Children are laid out left to right, so the first one that overflows ends
      // the run; no need to measure the remainder.
      let numFittingIcons = 0;
      for (const child of container.children) {
        if (child.offsetLeft + child.offsetWidth > containerRightOffset) break;
        numFittingIcons++;
      }

      // Skip the state update when the answer has not changed.
      setMaxIconsPerRow((prev) => (prev === numFittingIcons ? prev : numFittingIcons));
    };
    scheduleMeasurement(measure);

    return () => {
      pendingMeasurements.delete(measure);
    };
  }, [iconContainerRef]);

  // Extract events from all setup types
  const { rolesDividedByAlignment, rolesDividedByRoleset, banishedRoles, events, eventsPerRoleset } =
    getRolesByAlignment(siteInfo, props.setup.gameType, props.setup.roles, multi);

  var roleCounts = [];
  var overSize = false;

  if (props.setup.closed && !useRoleGroups) {
    for (let alignment of Object.keys(rolesDividedByAlignment[0])) {
      const count = props.setup.count[alignment];
      if (count > 0) {
        roleCounts.push(
          <RoleCount
            closed
            alignment={alignment}
            roleGroup={rolesDividedByAlignment[0][alignment]}
            count={props.setup.count[alignment]}
            gameType={props.setup.gameType}
            key={alignment}
            otherRoles={props.setup.roles}
          />
        );
      }
    }
  } else if (useRoleGroups) {
    let roleGroupCounter = 0;
    let i = 0;
    for (let roleGroup in rolesDividedByRoleset) {
      if (maxIconsTotal !== null && roleCounts.length >= maxIconsTotal) {
        overSize = true;
        break;
      }
      const roleGroupData = rolesDividedByRoleset[roleGroup];

      // Filter out events from role group display
      const filteredRoleGroup = {};
      for (let role in roleGroupData) {
        const roleName = role.split(":")[0];
        const roleObj = siteInfo.rolesRaw?.[props.setup.gameType]?.[roleName];
        if (roleObj && roleObj.alignment !== "Event") {
          filteredRoleGroup[role] = roleGroupData[role];
        }
      }

      if (Object.keys(filteredRoleGroup).length === 1) {
        // Don't use the A, B, C, etc. labels if there's only one role in the group
        const roleName = Object.keys(filteredRoleGroup)[0];
        roleCounts.push(
          <RoleCount
            key={i}
            count={props.setup.roleGroupSizes[roleGroup]}
            showPopover
            small={small}
            role={roleName}
            gameType={props.setup.gameType}
            otherRoles={props.setup.roles}
          />
        );
      }
      else {
        roleCounts.push(
          <RoleCount
            key={i}
            count={props.setup.roleGroupSizes[roleGroup]}
            showPopover
            small={small}
            role={INDEXED_ROLE_GROUP_LABELS[roleGroupCounter]}
            roleGroup={filteredRoleGroup}
            gameType={props.setup.gameType}
            otherRoles={props.setup.roles}
          />
        );
        roleGroupCounter++;
      }
      i++;
    }
  } else {
    selectSetup(setupIndex);
  }

  function selectSetup(index) {
    let roleNames = Object.keys(rolesDividedByRoleset[index]);
    // Filter out events from role display
    const filteredRoleNames = roleNames.filter((role) => {
      const roleName = role.split(":")[0];
      const roleObj = siteInfo.rolesRaw?.[props.setup.gameType]?.[roleName];
      return roleObj && roleObj.alignment !== "Event";
    });
    roleCounts = filteredRoleNames.map((role) => (
      <RoleCount
        small={small}
        role={role}
        count={rolesDividedByRoleset[index][role]}
        gameType={props.setup.gameType}
        key={role}
        otherRoles={rolesDividedByRoleset}
      />
    ));
  }

  function cycleSetups() {
    if (setupIndex < props.setup.roles.length - 1) {
      setSetupIndex(setupIndex + 1);
    } else {
      setSetupIndex(0);
    }
  }

  // Determine which events to display
  let eventsToDisplay = {};
  if (multi) {
    // For multi-setup, only show events for the currently selected roleset
    eventsToDisplay = eventsPerRoleset[setupIndex] || {};
  } else {
    // For closed setups or single setups, show all events
    eventsToDisplay = events || {};
  }

  // Add Event Pool icon if there are events
  const eventKeys = Object.keys(eventsToDisplay);
  if (eventKeys.length > 0) {
    roleCounts.push(
      <EventPool
        key="event-pool"
        events={eventsToDisplay}
        gameType={props.setup.gameType}
        otherRoles={props.setup.roles}
        small={small}
      />
    );
  }

  // Add Banished Pool icon if there are banished roles
  const banishedKeys = Object.keys(banishedRoles);
  if (banishedKeys.length > 0) {
    roleCounts.push(
      <BanishedPool
        key="banished-pool"
        roles={banishedRoles}
        gameType={props.setup.gameType}
        otherRoles={props.setup.roles}
        small={small}
      />
    );
  }

  if (multi) {
    roleCounts.unshift(
      <IconButton
        key="multi"
        aria-label="Cycle role sets"
        onClick={cycleSetups}
        size="small"
        sx={{ fontSize: "1.5rem" }}
      >
        <i className="fas fa-list-alt" />
      </IconButton>
    );
  }

  if (maxIconsTotal !== null && roleCounts.length > maxIconsTotal) {
    overSize = true;
    roleCounts = roleCounts.slice(0, maxIconsTotal);
  }

  if (overSize) {
    roleCounts[maxIconsTotal - 1] = (
      <IconButton
        key="ellipses"
        aria-label="Show all roles"
        onClick={handleClick}
        size="small"
        sx={{ fontSize: "1.5rem", marginLeft: "4px" }}
      >
        <i className="fas fa-ellipsis-h" />
      </IconButton>
    );
  }

  const setupName = filterProfanity(props.setup.name, user.settings);

  return (
    <>
      <InfoPopover
        {...popoverProps}
        page={`/learn/setup/${props.setup.id}`}
        title={setupName}
      />
      <Card
        variant="outlined"
        className={"setup " + classList}
        ref={setupRef}
        sx={{
          minWidth: 0,
          width: fitContent ? "fit-content" : "100%",
          maxWidth: maxWidth,
          backgroundColor:
            backgroundColor !== undefined
              ? "background.paper"
              : "var(--scheme-color-sec)",
        }}
      >
        <Stack
          direction="row"
          sx={{
            width: "100%",
            alignItems: "stretch",
            borderRadius: "var(--mui-shape-borderRadius)",
            backgroundColor: backgroundColor,
          }}
        >
          <Stack
            component="button"
            type="button"
            direction="column"
            aria-haspopup="true"
            aria-expanded={popoverOpen}
            aria-label={`View setup: ${setupName}`}
            onClick={handleClick}
            sx={{
              justifyContent: "center",
              cursor: "pointer",
              border: "none",
              background: "none",
              font: "inherit",
              color: "inherit",
              textAlign: "inherit",
              borderTopLeftRadius: "var(--mui-shape-borderRadius)",
              borderBottomLeftRadius: "var(--mui-shape-borderRadius)",
              bgcolor: popoverOpen ? "rgba(12, 12, 12, 0.15)" : undefined,
              "&:hover": { bgcolor: "rgba(12, 12, 12, 0.15)" },
            }}
          >
            <GameIcon
              className="role-count-wrap"
              gameType={props.setup.gameType}
            />
          </Stack>
          <Divider orientation="vertical" flexItem />
          <Stack
            direction="column"
            sx={{
              p: 1,
              flex: "1 1",
              alignItems: "stretch",
              overflowX: "hidden",
            }}
          >
            <Typography variant="body2" className="setup-name">
              {setupName}
            </Typography>
            <Stack
              direction="row"
              ref={iconContainerRef}
              sx={{
                minWidth: "0",
                alignItems: "center",
                flexWrap: wrapIcons ? "wrap" : "nowrap",
              }}
            >
              {roleCounts}
            </Stack>
          </Stack>
        </Stack>
      </Card>
    </>
  );
}

export function determineSetupType(setup) {
  const isMulti = setup.roles.length > 1;
  if (setup.closed) {
    if (setup.useRoleGroups) {
      return "Closed (groups)";
    } else {
      return "Closed (whole)";
    }
  } else {
    if (isMulti) {
      return "Closed (multi-set)";
    } else {
      return "Open";
    }
  }
}

export function getAlignmentColor(alignment) {
  if (alignment === "Village") {
    return "#66adff";
  } else if (alignment === "Mafia") {
    return "#505d66";
  } else if (alignment === "Cult") {
    return "#b161d3";
  } else if (alignment === "Independent") {
    return "#c7ce48";
  } else {
    return "#d3d3d3";
  }
}

export function SmallRoleList(props) {
  const includeSearchBar = props.includeSearchBar || false;

  const [searchVal, setSearchVal] = useState("");

  var roles = props.roles;
  if (!Array.isArray(props.roles)) {
    roles = Object.keys(props.roles);
  }

  const roleList = roles.map((role) => {
    if (searchVal && role && !roleMatchesSearch(role, searchVal)) return null;
    return (
      <RoleCount
        role={role}
        makeRolePrediction={props.makeRolePrediction}
        count={props.roles[role]}
        small={true}
        gameType={props.gameType}
        showSecondaryHover
        key={role ? role : "null"}
        otherRoles={props.otherRoles ? props.otherRoles : props.setup?.roles}
      />
    );
  });

  function onSearchInput(query) {
    setSearchVal(query.toLowerCase());
  }

  return (
    <Stack direction="column" spacing={1}>
      {includeSearchBar && (
        <SearchBar
          value={searchVal}
          placeholder={'🔎 Role Name or "Exact Name"'}
          onInput={onSearchInput}
          key="searchbar"
        />
      )}
      <div className="small-role-list">
        {props.title} {roleList}
      </div>
    </Stack>
  );
}

const ALIGNMENT_ORDER = ["Village", "Independent", "Mafia", "Cult"];

const INDEXED_ROLE_GROUP_LABELS = [
  "A",
  "B",
  "C",
  "D",
  "E",
  "F",
  "G",
  "H",
  "I",
  "J",
  "K",
  "L",
  "M",
  "N",
  "O",
  "P",
  "Q",
  "R",
  "S",
  "T",
  "U",
  "V",
  "W",
  "X",
  "Y",
  "Z",
  "AA",
  "AB",
  "AC",
  "AD",
  "AE",
  "AF",
  "AG",
  "AH",
  "AI",
  "AJ",
  "AK",
  "AL",
  "AM",
  "AN",
  "AO",
  "AP",
  "AQ",
  "AR",
  "AS",
  "AT",
  "AU",
  "AV",
  "AW",
  "AX",
];

function EventPool({ events, gameType, otherRoles, small = false }) {
  const {
    popoverOpen,
    openByClick,
    anchorEl,
    closePopover,
    interactiveProps,
  } = usePopoverOpen();

  const popoverTitle = "Event Pool";
  const popoverContent = (
    <SmallRoleList roles={events} gameType={gameType} otherRoles={otherRoles} />
  );
  const popoverIcon = (
    <div className={`role role-icon-event-pool ${small ? "small" : ""}`} />
  );

  return (
    <>
      <div
        className="role-count-wrap event-pool-wrap"
        {...interactiveProps}
        aria-label="Event pool"
        style={{
          cursor: "pointer",
        }}
      >
        <div className={`role role-icon-event-pool ${small ? "small" : ""}`} />
      </div>
      <Popover
        open={popoverOpen}
        sx={{ pointerEvents: openByClick ? "auto" : "none" }}
        anchorEl={anchorEl}
        anchorOrigin={{
          vertical: "bottom",
          horizontal: "center",
        }}
        transformOrigin={{
          vertical: "top",
          horizontal: "center",
        }}
        onClose={closePopover}
        disableScrollLock
        disableRestoreFocus
      >
        <PopoverContent
          title={popoverTitle}
          content={popoverContent}
          icon={popoverIcon}
        />
      </Popover>
    </>
  );
}

function BanishedPool({ roles, gameType, otherRoles, small = false }) {
  const {
    popoverOpen,
    openByClick,
    anchorEl,
    closePopover,
    interactiveProps,
  } = usePopoverOpen();

  if (Object.keys(roles) === 0) {
    return <></>;
  }

  const popoverTitle = "Banished Pool";
  const popoverContent = (
    <SmallRoleList roles={roles} gameType={gameType} otherRoles={otherRoles} />
  );
  const popoverIcon = (
    <div className={`role role-icon-banished-pool ${small ? "small" : ""}`} />
  );

  return (
    <>
      <div
        className="role-count-wrap event-pool-wrap"
        {...interactiveProps}
        aria-label="Banished pool"
        style={{
          cursor: "pointer",
        }}
      >
        <div className={`role role-icon-banished-pool ${small ? "small" : ""}`} />
      </div>
      <Popover
        open={popoverOpen}
        sx={{ pointerEvents: openByClick ? "auto" : "none" }}
        anchorEl={anchorEl}
        anchorOrigin={{
          vertical: "bottom",
          horizontal: "center",
        }}
        transformOrigin={{
          vertical: "top",
          horizontal: "center",
        }}
        onClose={closePopover}
        disableScrollLock
        disableRestoreFocus
      >
        <PopoverContent
          title={popoverTitle}
          content={popoverContent}
          icon={popoverIcon}
        />
      </Popover>
    </>
  );
}

// Within each alignment, roles that appear in more of the sets come first, so
// the same role lines up across the sets. Ties keep the stored alphabetical order.
function sortByAppearances(rolesDividedByAlignment, rolesDividedByRoleset) {
  const appearances = {};
  for (let i in rolesDividedByRoleset) {
    for (let role in rolesDividedByRoleset[i]) {
      appearances[role] = (appearances[role] || 0) + 1;
    }
  }

  for (let i in rolesDividedByAlignment) {
    const sortedRoleset = {};
    for (let alignment in rolesDividedByAlignment[i]) {
      const sortedAlignment = {};
      Object.keys(rolesDividedByAlignment[i][alignment])
        .map((role, index) => ({ role, index }))
        .sort(
          (a, b) =>
            appearances[b.role] - appearances[a.role] || a.index - b.index
        )
        .forEach(({ role }) => {
          sortedAlignment[role] = rolesDividedByAlignment[i][alignment][role];
          sortedRoleset[role] = sortedAlignment[role];
        });
      rolesDividedByAlignment[i][alignment] = sortedAlignment;
    }
    rolesDividedByRoleset[i] = sortedRoleset;
  }
}

function getRolesByAlignment(siteInfo, gameType, roles, multi = false) {
  let rolesDividedByAlignment = {};
  let rolesDividedByRoleset = {};
  const banishedRoles = {};
  const events = {};
  const eventsPerRoleset = {};

  for (let i in roles) {
    eventsPerRoleset[i] = {};
    rolesDividedByAlignment[i] = {};
    rolesDividedByRoleset[i] = {};
    for (let role in roles[i]) {
      let roleName = role.split(":")[0];
      const modifiers = role.split(":")[1];
      if (modifiers && modifiers.includes("Banished")) {
        if (!banishedRoles[role]) {
          banishedRoles[role] = 0;
        }
        banishedRoles[role] += roles[i][role];
        continue;
      }

      // /roles/all is a projection of /roles/raw. Use the name index rather
      // than scanning the whole catalog for every role in every setup.
      const catalog = siteInfo.rolesRaw?.[gameType];
      const roleObj = catalog
        ? catalog[roleName]
        : siteInfo.roles?.[gameType]?.find((entry) => entry.name === roleName);
      const alignment = roleObj?.alignment;
      if (!alignment) continue;

      if (alignment === "Event") {
        eventsPerRoleset[i][role] = roles[i][role];
        events[role] = (events[role] || 0) + roles[i][role];
        continue;
      }

      if (!rolesDividedByAlignment[i][alignment])
        rolesDividedByAlignment[i][alignment] = {};

      rolesDividedByAlignment[i][alignment][role] = roles[i][role];
      rolesDividedByRoleset[i][role] = roles[i][role];
    }
  }

  if (multi) {
    sortByAppearances(rolesDividedByAlignment, rolesDividedByRoleset);
  }

  return {
    rolesDividedByAlignment: rolesDividedByAlignment,
    rolesDividedByRoleset: rolesDividedByRoleset,
    banishedRoles: banishedRoles,
    events: events,
    eventsPerRoleset: eventsPerRoleset,
  };
}

function RoleBox({ children, color, legend = null }) {
  return (
    <fieldset style={{
      height: "100%",
      border: `4px solid ${color}`,
      borderRadius: "4px",
      minWidth: "0",
    }}>
      {legend && (
        <legend>
          <Typography>
            {legend}
          </Typography>
        </legend>
      )}
      <Stack
        direction="row"
        spacing={0}
        sx={{
          flexWrap: "wrap",
          alignContent: "flex-start",
        }}
      >
        {children}
      </Stack>
    </fieldset>
  );
}

export function FullRoleList({ setup, compact = false }) {
  const roles = setup.roles;
  const gameType = setup.gameType;

  const siteInfo = useContext(SiteInfoContext);

  const multi =
    (!setup.closed || setup.useRoleGroups) &&
    !setup.useRoleGroups &&
    setup.roles.length > 1;

  const { rolesDividedByAlignment, banishedRoles, events, eventsPerRoleset } =
    getRolesByAlignment(siteInfo, gameType, roles, multi);

  // holy fricken FREAK this is a 3-dimensional effort
  const rolesetAlignments = Object.keys(rolesDividedByAlignment).map((i) => {
    const alignmentKeys = Object.keys(rolesDividedByAlignment[i]);
    const gridItemSize = compact ? 12 : 12 / alignmentKeys.length;

    // Determine which events to display
    let eventsToDisplay = {};
    if (multi) {
      // For multi-setup, only show events for the currently selected roleset
      eventsToDisplay = eventsPerRoleset[i] || {};
    } else {
      // For closed setups or single setups, show all events
      eventsToDisplay = events || {};
    }

    const alignmentRoles = ALIGNMENT_ORDER.map((alignment) => {
      if (rolesDividedByAlignment[i][alignment] === undefined) {
        return <></>;
      }

      const alignmentColor = getAlignmentColor(alignment);
      const roles = Object.keys(rolesDividedByAlignment[i][alignment]).map(
        (role) => (
          <RoleCount
            role={role}
            count={rolesDividedByAlignment[i][alignment][role]}
            small={true}
            gameType={gameType}
            showSecondaryHover
            key={role}
            otherRoles={setup.roles}
          />
        )
      );

      // For closed setups, the actual slot count per alignment lives in
      // setup.count (e.g. { Village: 4, Mafia: 1, Independent: 1 }).
      const slotCount = setup.closed ? setup.count?.[alignment] : undefined;
      const legendText =
        slotCount != null ? `${alignment} (${slotCount})` : alignment;

      return (
        <Grid item xs={12} md={gridItemSize} key={alignment}>
          <RoleBox color={alignmentColor} legend={legendText}>
            {roles}
          </RoleBox>
        </Grid>
      );
    });

    return (
      <Stack
        direction={compact ? "column" : "row"}
        sx={{
          alignItems: "center",
        }}
      >
        {setup.roles.length > 1 && (
          <RoleCount
            key={i}
            count={setup.roleGroupSizes[i]}
            showPopover={false}
            role={INDEXED_ROLE_GROUP_LABELS[i]}
            roleGroup={setup.roles[i]}
            gameType={gameType}
          />
        )}
        <Grid container columns={12} spacing={1}>
          {alignmentRoles}
        </Grid>
        {Object.keys(eventsToDisplay).length > 0 && (
          <Box
            sx={{
              width: "var(--role-icon-size)",
              height: "var(--role-icon-size)",
              ml: 0.5,
            }}
          >
            <EventPool
              key="event-pool"
              events={eventsToDisplay}
              gameType={setup.gameType}
              otherRoles={setup.roles}
            />
          </Box>
        )}
      </Stack>
    );
  });

  return (
    <Stack
      direction="column"
      spacing={1}
      divider={<Divider orientation="horizontal" flexItem />}
    >
      {rolesetAlignments}
      {Object.keys(banishedRoles).length > 0 && (
        <RoleBox color="magenta" legend={"Banished"}>
          {Object.keys(banishedRoles).map(banishedRole => {
            return (
              <RoleCount
                key={banishedRole}
                count={banishedRoles[banishedRole]}
                role={banishedRole}
                gameType={gameType}
              />
            );
          })}
        </RoleBox>
      )}
    </Stack>
  );
}

export function GameIcon(props) {
  const gameType = hyphenDelimit(props.gameType);

  return <div className={`game-icon ${gameType}`} />;
}

export function GameStateIcon(props) {
  const state = props.state;
  const size = props.size;

  var iconName;
  if (state === "Day") iconName = "sun";
  else if (state === "Night") iconName = "moon";

  return (
    <i
      className={`fa-${iconName} fas state-icon`}
      style={{
        fontSize: size ? size : undefined,
      }}
    />
  );
}

export function SetupManipulationButtons(props) {
  const user = useContext(UserContext);
  const isPhoneDevice = useIsPhoneDevice();
  const navigate = useNavigate();
  const iconSize = isPhoneDevice ? "small" : "medium";

  const isGuest = !!user.guest;
  const isOwner = props.setup.creator?.id === user.id;
  const hasEditAnySetupPerm = user.perms?.editAnySetup;
  const isRanked = props.setup.ranked || props.setup.competitive;
  const canEditThisSetup = (isOwner || hasEditAnySetupPerm) && !isRanked;
  const favIconFormat = props.setup.favorite ? "fas" : "far";

  const disabledStyle = {
    opacity: "20%",
    cursor: "not-allowed",
  };

  const editStyle = !canEditThisSetup ? disabledStyle : undefined;
  const deleteStyle = !isOwner ? disabledStyle : undefined;

  const rankedMsg = "Ranked setups cannot be edited";

  const editButton = (
    <IconButton
      aria-label="edit"
      disabled={!canEditThisSetup}
      size={iconSize}
      sx={editStyle}
      onClick={() =>
        navigate(`/play/create?edit=${props.setup.id}&game=${props.setup.gameType}`)
      }
    >
      <i className={`setup-btn edit-setup fa-pen-square fas`} />
    </IconButton>
  );

  const deleteButton = (
    <IconButton
      aria-label="delete"
      disabled={!isOwner}
      size={iconSize}
      sx={deleteStyle}
      onClick={() => props.onDel(props.setup)}
    >
      <i className={`setup-btn del-setup fa-times-circle fas`} />
    </IconButton>
  );

  return (
    <Stack direction="row" sx={{ gap: { xs: 0.25, sm: 1.5 } }} alignItems="center">
      <IconButton
        aria-label="favorite"
        size={iconSize}
        onClick={() => props.onFav(props.setup)}
      >
        <i className={`setup-btn fav-setup fa-star ${favIconFormat}`} />
      </IconButton>
      {!isGuest && (isRanked ? (
        <Tooltip title={rankedMsg}><span>{editButton}</span></Tooltip>
      ) : editButton)}
      {!isGuest && (
        <IconButton
          aria-label="copy"
          size={iconSize}
          onClick={() =>
            navigate(
              `/play/create?copy=${props.setup.id}&game=${props.setup.gameType}`
            )
          }
        >
          <i className={`setup-btn copy-setup fa-copy fas`} />
        </IconButton>
      )}
      {deleteButton}
    </Stack>
  );
}
