import React, { useState, useContext, useRef, useEffect, useMemo } from "react";
import { UserContext, SiteInfoContext } from "../Contexts";
import { SearchBar } from "./Nav";
import { hyphenDelimit } from "../utils";
import { Alignments, getModifiedRoleBadgeClass } from "../Constants";
import {
  Button,
  Link,
  List,
  ListItem,
  ListItemIcon,
  ListItemText,
  Popover,
  Tabs,
  Tab,
  Box,
  Typography,
  Grid2,
  Paper,
  Stack,
  Divider,
} from "@mui/material";
import { usePopoverOpen } from "../hooks/usePopoverOpen";
import { Loading } from "./Loading";
import { useIsPhoneDevice } from "../hooks/useIsPhoneDevice";
import { PopoverContent } from "./Popover";
import { getKeyboardActivationProps } from "../utils/keyboard";
import { getAlignmentColor, SmallRoleList } from "./Setup";
import { CellSearch, Cell } from "./CellSearch";

// Skill ratings say who a role suits, not how it plays, and "None" means the
// role has no tags.
const NON_MECHANIC_TAGS = ["Basic", "Advanced", "Expert", "None"];

// What a role's tags mean, from the tag definitions, with a button that copies
// the role's description and these lines as one line of plain text for pasting
// into chat. The button is offered only when the popover can be clicked.
function RoleMechanics({ gameType, roleName, roleData, showCopy = false }) {
  const siteInfo = useContext(SiteInfoContext);
  const definitions = siteInfo.tags?.[gameType] || [];
  const mechanics = (roleData?.tags || [])
    .filter((tag) => !NON_MECHANIC_TAGS.includes(tag))
    .map((tag) => ({
      name: tag,
      definition: definitions.find((t) => t.name === tag)?.definition,
    }));

  if (!mechanics.length && !showCopy) return null;

  function copyRole() {
    const text = [
      `${roleName}:`,
      ...(roleData?.description || []),
      ...mechanics.map((m) =>
        m.definition ? `${m.name}: ${m.definition}` : `${m.name}.`
      ),
    ].join(" ");
    navigator.clipboard
      .writeText(text)
      .then(() => siteInfo.showAlert("Copied role description", "success"))
      .catch(() => siteInfo.showAlert("Could not copy the description", "error"));
  }

  return (
    <Stack direction="column" spacing={1}>
      <Stack direction="row" alignItems="center" justifyContent="space-between">
        <Typography sx={{ fontWeight: "bold" }}>
          {mechanics.length > 0 && "Mechanics"}
        </Typography>
        {showCopy && (
          <Button
            size="small"
            variant="text"
            color="inherit"
            startIcon={<i className="fas fa-copy" />}
            onClick={copyRole}
            sx={{ minWidth: 0, py: 0, textTransform: "none" }}
          >
            Copy
          </Button>
        )}
      </Stack>
      {mechanics.map((mechanic) => (
        <Typography key={mechanic.name}>
          <span style={{ fontWeight: "bold" }}>{mechanic.name}</span>
          {mechanic.definition && `: ${mechanic.definition}`}
        </Typography>
      ))}
    </Stack>
  );
}

export function RoleDetails({
  gameType,
  roleName,
  otherRoles = null,
  skin = null,
  showHeader = true,
  modifiersOverride = null,
  showCopy = false,
}) {
  const user = useContext(UserContext);
  const siteInfo = useContext(SiteInfoContext);
  const isPhoneDevice = useIsPhoneDevice();

  // Determine role skin (same precedence as RoleCount)
  let roleSkin = null;
  if (skin) {
    roleSkin = skin;
  } else if (user.settings && typeof user.settings.roleSkins == "string") {
    const userRoleSkins = user.settings.roleSkins.split(",");
    const userRoleSkinsMatched = userRoleSkins.filter(
      (s) => s.split(":")[0] == roleName
    );
    if (userRoleSkinsMatched.length > 0) {
      roleSkin = userRoleSkinsMatched[0].split(":")[1];
    }
  }
  if (roleSkin === null) {
    roleSkin = "vivid";
  }

  // Gather role data and modifiers exactly like RoleCount
  const baseRoleData = siteInfo.rolesRaw?.[gameType]?.[roleName] || {};
  const source2 = Array.isArray(modifiersOverride)
    ? modifiersOverride
    : baseRoleData?.modifiers
    ? baseRoleData.modifiers.split("/")
    : [];
  const mappedModifiers = siteInfo.modifiers?.[gameType]
    ? siteInfo.modifiers[gameType].filter((m) => {
        const source = Array.isArray(modifiersOverride)
          ? modifiersOverride
          : baseRoleData?.modifiers
          ? baseRoleData.modifiers.split("/")
          : [];
        return source.includes(m.name);
      })
    : [];
  const roleData = {
    ...baseRoleData,
    modifiers: mappedModifiers,
    modifierNameList: source2,
  };

  const roleClass = roleName
    ? `${hyphenDelimit(gameType)}-${hyphenDelimit(roleName)}`
    : "null";

  // Map alignment, tags, and description formatting exactly as in RoleCount
  const mapAlignmentToText = {
    Village: "Village 💙",
    Mafia: "Mafia 🔪",
    Cult: "Cult 🦑",
    Independent: "Independent ✨",
    Event: "Event ⚡",
    Resistance: "Resistance ✊",
    Spies: "Spies 🕵️",
    Town: "Village 💙",
    Host: "Host 🎤",
    Liberals: "Liberals 🇺🇸",
    Fascists: "Fascists 🛠️",
    Liars: "Liars 🤥",
    Army: "Army ⚔️",
  };
  const roleAlignment = mapAlignmentToText[roleData?.alignment];
  const roleTags = roleData?.tags ? roleData.tags.sort().join(", ") : "";

  const DescriptionLines = (
    <Stack direction="column" spacing={1}>
      {roleData?.description?.map((text, i) => (
        <Stack
          direction="row"
          spacing={1}
          key={i}
          sx={{ alignItems: "center" }}
        >
          <i className={"fas fa-info-circle"} />
          <Typography>{text}</Typography>
        </Stack>
      ))}
    </Stack>
  );

  const hasModifiers = roleData?.modifiers?.length;
  const Modifiers = hasModifiers ? (
    <Stack direction="column" spacing={1}>
      {roleData?.modifiers?.map((modifier, index) => {
        let count = roleData?.modifierNameList.filter(
          (m) => m == modifier.name
        ).length;
        return (
          <Stack
            direction="row"
            spacing={1}
            key={modifier.name}
            sx={{ alignItems: "center" }}
          >
            <i className={`modifier modifier-${gameType}-${modifier.name}`} />
            <Typography>
              <span style={{ fontWeight: "bold" }}>
                {count > 1 ? modifier.name + " x" + count : modifier.name}
              </span>
              :{" "}
              {(roleData?.SpecialInteractionsModifiers &&
              roleData?.SpecialInteractionsModifiers[modifier.name]
                ? roleData?.SpecialInteractionsModifiers[modifier.name][0]
                : roleData?.alignment == "Event" &&
                  modifier.eventDescription != null
                ? modifier.eventDescription
                : modifier.description
              )?.replace("[X]", "" + count)}
            </Typography>
          </Stack>
        );
      })}
    </Stack>
  ) : (
    ""
  );

  let specials = [];
  let specialRoles = [];
  let otherRolesParsed = otherRoles;
  if (otherRolesParsed && typeof otherRolesParsed == "string") {
    try {
      otherRolesParsed = JSON.parse(otherRolesParsed);
    } catch (e) {
      otherRolesParsed = null;
    }
  }
  if (otherRolesParsed && otherRolesParsed.length > 0) {
    if (roleData?.SpecialInteractions) {
      for (let i in otherRolesParsed) {
        let roleSet = otherRolesParsed[i];
        for (let thing in roleSet) {
          if (
            roleData.SpecialInteractions[thing.split(":")[0]] &&
            !specialRoles.includes(thing.split(":")[0])
          ) {
            specialRoles.push(thing.split(":")[0]);
            specials.push([
              thing.split(":")[0],
              roleData.SpecialInteractions[thing.split(":")[0]],
            ]);
          }
        }
      }
    }
  }
  let hasSpecials = specials.length > 0;
  const SpecialInteractions = hasSpecials ? (
    <List dense sx={{ paddingTop: "0" }}>
      <div>
        <span style={{ fontWeight: "bold" }}>Special Interactions</span>
      </div>
      {specials.map((special, i) => (
        <ListItem key={i} sx={{ paddingBottom: "0", paddingTop: "0" }}>
          <ListItemIcon sx={{ minWidth: "0", marginRight: "8px" }}>
            <i
              className={`role role-icon-vivid-${hyphenDelimit(
                gameType
              )}-${hyphenDelimit(special[0])} "small"`}
            />
          </ListItemIcon>
          <ListItemText
            disableTypography
            className={"mui-popover-text"}
            primary={
              <Typography>
                <span style={{ fontWeight: "bold" }}>{special[0]}</span>:{" "}
                {special[1][0]}
              </Typography>
            }
          />
        </ListItem>
      ))}
    </List>
  ) : (
    ""
  );

  return (
    <Stack
      direction="column"
      spacing={1}
      divider={<Divider orientation="horizontal" flexItem />}
    >
      {showHeader && (
        <Stack direction="row" spacing={1} alignItems="center">
          <div className={`role role-icon-${roleSkin}-${roleClass}`} />
          <Typography sx={{ fontWeight: "bold" }}>{roleName}</Typography>
        </Stack>
      )}
      <Typography>
        <span style={{ fontWeight: "bold" }}>Alignment</span>: {roleAlignment}
      </Typography>
      <Typography>
        <span style={{ fontWeight: "bold" }}>Tags</span>: {roleTags}
      </Typography>
      {DescriptionLines}
      {Modifiers}
      {SpecialInteractions}
      <RoleMechanics
        gameType={gameType}
        roleName={roleName}
        roleData={roleData}
        showCopy={showCopy}
      />
    </Stack>
  );
}

export function RoleCount({
  gameType,
  role,
  count = null,
  roleGroup = null,

  // Should specify alignment if closed
  closed = false,
  alignment = null,

  makeRolePrediction = null,
  onClick = null,
  otherRoles = null,
  skin = null,
  showPopover = true,
  small = false,
  large = false,
}) {
  // Rolename and modifiers are partitioned by colon. A role may have no colon which means it lacks modifiers
  let roleName, modifiers;
  if (typeof role == "string") {
    roleName = role.split(":")[0];
    modifiers = role.split(":")[1] || "";
  } else if (role) {
    roleName = role.name;
    modifiers = role.modifier;
  }

  // Apply skins in order of precendence: skin specified by prop, skin chosen by user, default to vivid
  const user = useContext(UserContext);
  let roleSkin = null;
  if (skin) {
    roleSkin = skin;
  } else if (user.settings && typeof user.settings.roleSkins == "string") {
    const userRoleSkins = user.settings.roleSkins.split(",");
    const userRoleSkinsMatched = userRoleSkins.filter(
      (s) => s.split(":")[0] == roleName
    );
    if (userRoleSkinsMatched.length > 0) {
      roleSkin = userRoleSkinsMatched[0].split(":")[1];
    }
  }
  if (roleSkin === null) {
    roleSkin = "vivid";
  }

  // other roles in the setup provide context for special interactions that may occur
  if (otherRoles) {
    if (typeof otherRoles == "string") {
      otherRoles = JSON.parse(otherRoles);
    } else {
      otherRoles = otherRoles;
    }
  }

  const roleRef = useRef();
  const siteInfo = useContext(SiteInfoContext);

  const {
    popoverOpen: canOpenPopover,
    openByClick,
    anchorEl,
    handleClick: handlePopoverClick,
    handleMouseEnter,
    handleMouseLeave,
    closePopover,
  } = usePopoverOpen();

  const handleRoleCountClick = (e) => {
    if (onClick) return onClick();

    if (makeRolePrediction) {
      makeRolePrediction(role);
      return;
    }

    if (!alignment && (!roleName || !showPopover || roleName === "null"))
      return;

    handlePopoverClick(e);
  };

  const roleData = useMemo(() => {
    const raw = siteInfo.rolesRaw?.[gameType]?.[roleName];
    const modList = siteInfo.modifiers?.[gameType] ?? [];
    if (!raw) return null;
    const modifierNameList = modifiers ? modifiers.split("/") : [];
    return {
      ...raw,
      modifiers: modifierNameList.length
        ? modList.filter((m) => modifierNameList.includes(m.name))
        : [],
      modifierNameList,
    };
  }, [siteInfo.rolesRaw, siteInfo.modifiers, gameType, roleName, modifiers]);

  const roleClass = roleName
    ? `${hyphenDelimit(gameType)}-${hyphenDelimit(roleName)}`
    : "null";

  const digits = count ? count.toString().split("") : [];

  // A prediction chooser is a list of choices, not hover targets. Tapping a role
  // fires mouseenter before the click, and the hover path would open the role's
  // own popover for the instant before the click records the prediction and the
  // sheet closes.
  const popoverDisabled =
    Boolean(makeRolePrediction) ||
    !showPopover ||
    (roleClass == "null" && !alignment);
  const popoverOpen = !popoverDisabled && canOpenPopover;

  const isInteractive =
    onClick || makeRolePrediction || !popoverDisabled;

  const keyboardProps = isInteractive
    ? getKeyboardActivationProps(handleRoleCountClick, {
        ariaLabel: makeRolePrediction
          ? roleName ? `Mark role as ${roleName}` : "Clear role mark"
          : roleName
          ? `View role: ${roleName}`
          : alignment
          ? `View ${alignment} roleset`
          : undefined,
        ariaHaspopup: !popoverDisabled,
        ariaExpanded: popoverOpen,
      })
    : {};

  const popoverProps = {
    ...keyboardProps,
    onClick: handleRoleCountClick,
    onMouseEnter: popoverDisabled ? undefined : handleMouseEnter,
    onMouseLeave: popoverDisabled ? undefined : handleMouseLeave,
    style: {
      cursor: isInteractive ? "pointer" : "default",
    },
  };

  const mapAlignmentToText = {
    Village: "Village 💙",
    Mafia: "Mafia 🔪",
    Cult: "Cult 🦑",
    Independent: "Independent ✨",
    Event: "Event ⚡",
    Resistance: "Resistance ✊",
    Spies: "Spies 🕵️",
    Town: "Village 💙",
    Host: "Host 🎤",
    Liberals: "Liberals 🇺🇸",
    Fascists: "Fascists 🛠️",
    Liars: "Liars 🤥",
    Army: "Army ⚔️",
  };
  const roleAlignment = mapAlignmentToText[roleData?.alignment];
  const roleTags = roleData?.tags ? roleData.tags.sort().join(", ") : "";
  const hasModifiers = roleData?.modifiers?.length;
  const DescriptionLines = (
    <Stack direction="column" spacing={1}>
      {roleData?.description?.map((text, i) => (
        <Stack
          direction="row"
          spacing={1}
          key={i}
          sx={{
            alignItems: "center",
          }}
        >
          <i className={"fas fa-info-circle"} />
          <Typography>{text}</Typography>
        </Stack>
      ))}
    </Stack>
  );
  const Modifiers = hasModifiers ? (
    <Stack direction="column" spacing={1}>
      {roleData?.modifiers?.map((modifier) => {
        let count = roleData?.modifierNameList.filter(
          (m) => m == modifier.name
        ).length;
        return (
          <Stack
            direction="row"
            spacing={1}
            key={modifier.name}
            sx={{
              alignItems: "center",
            }}
          >
            <i className={`modifier modifier-${gameType}-${modifier.name}`} />
            <Typography>
              <span style={{ fontWeight: "bold" }}>
                {count > 1 ? modifier.name + " x" + count : modifier.name}
              </span>
              :{" "}
              {(roleData?.SpecialInteractionsModifiers &&
              roleData?.SpecialInteractionsModifiers[modifier.name]
                ? roleData?.SpecialInteractionsModifiers[modifier.name][0]
                : roleData?.alignment == "Event" &&
                  modifier.eventDescription != null
                ? modifier.eventDescription
                : modifier.description
              ).replace("[X]", "" + count)}
            </Typography>
          </Stack>
        );
      })}
    </Stack>
  ) : (
    ""
  );
  let specials = [];
  let specialRoles = [];
  if (otherRoles && otherRoles.length > 0) {
    if (roleData?.SpecialInteractions) {
      for (let i in otherRoles) {
        let roleSet = otherRoles[i];
        for (let thing in roleSet) {
          if (
            roleData.SpecialInteractions[thing.split(":")[0]] &&
            !specialRoles.includes(thing.split(":")[0])
          ) {
            specialRoles.push(thing.split(":")[0]);
            specials.push([
              thing.split(":")[0],
              roleData.SpecialInteractions[thing.split(":")[0]],
            ]);
          }
        }
      }
    }
  }
  let hasSpecials = specials.length > 0;
  const SpecialInteractions = hasSpecials ? (
    <List dense sx={{ paddingTop: "0" }}>
      <div>
        <span style={{ fontWeight: "bold" }}>Special Interactions</span>
      </div>
      {specials.map((special, i) => (
        <ListItem
          key={i}
          sx={{
            paddingBottom: "0",
            paddingTop: "0",
          }}
        >
          <ListItemIcon
            sx={{
              minWidth: "0",
              marginRight: "8px",
            }}
          >
            <i
              className={`role role-icon-vivid-${hyphenDelimit(
                gameType
              )}-${hyphenDelimit(special[0])} "small"`}
            />
          </ListItemIcon>
          <ListItemText
            disableTypography
            className={"mui-popover-text"}
            primary={
              <Typography>
                <span style={{ fontWeight: "bold" }}>{special[0]}</span>:{" "}
                {special[1][0]}
              </Typography>
            }
          />
        </ListItem>
      ))}
    </List>
  ) : (
    ""
  );

  let layoutContent,
    popoverTitle = null,
    popoverContent = null,
    popoverPage = null,
    popoverIcon = null,
    popoverSubTitle = null;
  if (closed) {
    popoverTitle = `${alignment} roleset`;
    popoverContent = (
      <SmallRoleList
        roles={Object.keys(roleGroup)}
        gameType={gameType}
        otherRoles={otherRoles}
      />
    );
    layoutContent = (
      <div className="role-count-wrap closed-role-count" {...popoverProps}>
        <DigitsCount digits={digits} />
        <i className={`fas fa-question i-${alignment}`} onClick={onClick} />
      </div>
    );
  } else if (roleGroup) {
    const roles = Object.keys(roleGroup);
    let roleGroupAlignment = null;
    if (roles.length > 0) {
      const firstRole =
        siteInfo.rolesRaw?.[gameType]?.[roles[0].split(":")[0]];
      roleGroupAlignment = firstRole ? firstRole.alignment : null;
    }
    popoverTitle = `Role group ${roleName}`;
    popoverContent = (
      <SmallRoleList
        roles={Object.keys(roleGroup)}
        gameType={gameType}
        otherRoles={otherRoles}
      />
    );
    layoutContent = (
      <div className="role-count-wrap closed-role-count" {...popoverProps}>
        <Box sx={{
          margin: "0 auto",
        }}>
          <DigitsCount digits={digits} />
          <Typography
            sx={{
              lineHeight: 1,
              fontFamily: "RobotoSlab",
              fontSize: "2rem",
              fontWeight: "bold",
              userSelect: "none",
              textShadow: "0 .04rem 0 #000",
              color: getAlignmentColor(roleGroupAlignment),
            }}
          >
            {role}
          </Typography>
        </Box>
      </div>
    );
  } else if (!closed) {
    popoverTitle = roleName;
    popoverContent = (
      <Stack
        direction="column"
        spacing={1}
        divider={<Divider orientation="horizontal" flexItem />}
      >
        <Typography>
          <span style={{ fontWeight: "bold" }}>Tags</span>: {roleTags}
        </Typography>
        {DescriptionLines}
        {Modifiers}
        {SpecialInteractions}
        <RoleMechanics
          gameType={gameType}
          roleName={roleName}
          roleData={roleData}
          showCopy={openByClick}
        />
      </Stack>
    );
    popoverPage = `/learn/role/${roleName}`;
    popoverIcon = <div className={`role role-icon-${roleSkin}-${roleClass}`} />;
    popoverSubTitle = (
      <Typography>
        <span style={{ fontWeight: "bold" }}>Alignment</span>: {roleAlignment}
      </Typography>
    );

    // Determine which modifier icon to display
    let modifierIcon = null;
    if (modifiers && modifiers.trim()) {
      const modifierNames = (roleData?.modifierNameList || []).filter(
        Boolean
      );
      const modifierCount = modifierNames.length;
      if (modifierCount === 1) {
        const firstModifierName =
          roleData?.modifiers?.[0]?.name ?? modifierNames[0];
        if (firstModifierName) {
          modifierIcon = (
            <div
              className={`modifier modifier-${gameType}-${firstModifierName}`}
            />
          );
        }
      } else if (modifierCount > 1) {
        const badgeClass = getModifiedRoleBadgeClass(modifierCount);
        if (badgeClass) {
          modifierIcon = <div className={badgeClass} />;
        }
      }
    }

    layoutContent = (
      <div
        {...popoverProps}
        style={{
          cursor: makeRolePrediction ? "pointer" : "default",
        }}
      >
        <div
          className={`role role-icon-${roleSkin}-${roleClass} ${
            small ? "small" : large ? "large" : ""
          }`}
          ref={roleRef}
        >
          {count > 1 && <DigitsCount digits={digits} />}
          {modifierIcon}
        </div>
      </div>
    );
  } else {
    return <></>;
  }

  return (
    <>
      {layoutContent}
      {popoverOpen && <Popover
        open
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
          page={popoverPage}
          icon={popoverIcon}
          subTitle={popoverSubTitle}
        />
      </Popover>}
    </>
  );
}

export function ModifierCount(props) {
  const iconLength = props.iconLength || undefined;
  const roleRef = useRef();
  const user = useContext(UserContext);
  const siteInfo = useContext(SiteInfoContext);
  //const [roleData, setRoleData] = useState(null);
  const isPhoneDevice = useIsPhoneDevice();

  const {
    popoverOpen: canOpenPopover,
    openByClick,
    anchorEl,
    handleClick: handlePopoverClick,
    handleMouseEnter,
    handleMouseLeave,
    closePopover,
  } = usePopoverOpen();

  const handleRoleCountClick = (e) => {
    if (props.onClick) return props.onClick();

    if (!roleName || props.showPopover == false || roleName === "null") return;

    handlePopoverClick(e);
  };

  var roleName;

  if (typeof props.role == "string") {
    roleName = props.role.split(":")[0];
  } else if (props.role) {
    roleName = props.role.name;
  }
  /*
  useEffect(() => {
    setRoleData({
      ...siteInfo.modifiers[props.gameType][roleName],
    });
  }, [siteInfo, roleName]);
*/
  let tempData = null;
  if (siteInfo.modifiers[props.gameType].filter((t) => t.name == roleName)) {
    tempData = siteInfo.modifiers[props.gameType].filter(
      (t) => t.name == roleName
    )[0];
  } else {
    tempData = siteInfo.modifiers[props.gameType]["Disloyal"];
  }
  const roleData = tempData;

  const roleClass = roleName
    ? `${hyphenDelimit(props.gameType)}-${hyphenDelimit(roleName)}`
    : "null";

  const digits =
    props.count && !props.hideCount ? props.count.toString().split("") : "";

  const popoverDisabled = Boolean(props.showPopover === false);
  const popoverOpen = !popoverDisabled && canOpenPopover;
  const roleTags = roleData?.tags ? roleData.tags.sort().join(", ") : "";
  const DescriptionLines = (
    <List dense sx={{ ...{ paddingTop: "0" } }}>
      {[roleData?.description].map((text, i) => (
        <ListItem
          key={i}
          sx={{
            paddingBottom: "0",
            paddingTop: "0",
            px: isPhoneDevice ? 1 : 2,
          }}
        >
          <ListItemIcon
            sx={{
              minWidth: "0",
              marginRight: "8px",
            }}
          >
            <i className={"fas fa-info-circle"} />
          </ListItemIcon>
          <ListItemText
            disableTypography
            className={"mui-popover-text"}
            primary={text}
          />
        </ListItem>
      ))}
    </List>
  );

  return (
    <>
      <div
        className={`modifier modifier-${roleClass}`}
        aria-owns={popoverOpen ? "mouse-over-popover" : undefined}
        aria-haspopup="true"
        onClick={handleRoleCountClick}
        onMouseEnter={handleMouseEnter}
        onMouseLeave={handleMouseLeave}
        style={{
          height: iconLength,
          width: iconLength,
        }}
      >
        {props.count > 1 && <DigitsCount digits={digits} />}
      </div>
      <div>
        <Popover
          open={props.showPopover !== false && popoverOpen}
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
          <div className={"mui-popover"}>
            <div className={"mui-popover-title"}>
              <Stack direction="row" spacing={1} alignItems="center">
                <div className={`modifier modifier-${roleClass}`} />
                <Typography>{roleName}</Typography>
              </Stack>
            </div>
            <div style={{ margin: "3px" }}>
              <div>
                <span style={{ fontWeight: "bold" }}>Tags</span>: {roleTags}
              </div>
              {DescriptionLines}
            </div>
          </div>
        </Popover>
      </div>
    </>
  );
}

export function GameSettingCount(props) {
  const iconLength = props.iconLength || undefined;
  const roleRef = useRef();
  const user = useContext(UserContext);
  const siteInfo = useContext(SiteInfoContext);
  //const [roleData, setRoleData] = useState(null);
  const isPhoneDevice = useIsPhoneDevice();

  const {
    popoverOpen: canOpenPopover,
    openByClick,
    anchorEl,
    handleClick: handlePopoverClick,
    handleMouseEnter,
    handleMouseLeave,
    closePopover,
  } = usePopoverOpen();

  const handleRoleCountClick = (e) => {
    if (props.onClick) return props.onClick();

    if (!roleName || props.showPopover == false || roleName === "null") return;

    handlePopoverClick(e);
  };

  var roleName;

  if (typeof props.role == "string") {
    roleName = props.role.split(":")[0];
  } else if (props.role) {
    roleName = props.role.name;
  }
  /*
  useEffect(() => {
    setRoleData({
      ...siteInfo.modifiers[props.gameType][roleName],
    });
  }, [siteInfo, roleName]);
*/
  let tempData = null;
  if (siteInfo.gamesettings[props.gameType].filter((t) => t.name == roleName)) {
    tempData = siteInfo.gamesettings[props.gameType].filter(
      (t) => t.name == roleName
    )[0];
  } else {
    tempData = siteInfo.gamesettings[props.gameType]["Day Start"];
  }
  const roleData = tempData;

  const roleClass = roleName ? `${hyphenDelimit(roleName)}` : "null";

  const digits =
    props.count && !props.hideCount ? props.count.toString().split("") : "";

  const popoverDisabled = Boolean(props.showPopover === false);
  const popoverOpen = !popoverDisabled && canOpenPopover;
  const roleTags = roleData?.tags ? roleData.tags.sort().join(", ") : "";
  const DescriptionLines = (
    <List dense sx={{ ...{ paddingTop: "0" } }}>
      {[roleData?.description].map((text, i) => (
        <ListItem
          key={i}
          sx={{
            paddingBottom: "0",
            paddingTop: "0",
            px: isPhoneDevice ? 1 : 2,
          }}
        >
          <ListItemIcon
            sx={{
              minWidth: "0",
              marginRight: "8px",
            }}
          >
            <i className={"fas fa-info-circle"} />
          </ListItemIcon>
          <ListItemText
            disableTypography
            className={"mui-popover-text"}
            primary={text}
          />
        </ListItem>
      ))}
    </List>
  );

  return (
    <>
      <div
        className={`gamesetting gamesetting-${roleClass}`}
        aria-owns={popoverOpen ? "mouse-over-popover" : undefined}
        aria-haspopup="true"
        onClick={handleRoleCountClick}
        onMouseEnter={handleMouseEnter}
        onMouseLeave={handleMouseLeave}
        style={{
          height: iconLength,
          width: iconLength,
        }}
      >
        {props.count > 1 ? <DigitsCount digits={digits} /> : ""}
      </div>
      <div>
        <Popover
          open={props.showPopover !== false && popoverOpen}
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
          <div className={"mui-popover"}>
            <div className={"mui-popover-title"}>
              <Stack direction="row" spacing={1} alignItems="center">
                <div className={`gamesetting gamesetting-${roleClass}`} />
                <Typography>{roleName}</Typography>
              </Stack>
            </div>
            <div style={{ margin: "3px" }}>
              <div>
                <span style={{ fontWeight: "bold" }}>Tags</span>: {roleTags}
              </div>
              {DescriptionLines}
            </div>
          </div>
        </Popover>
      </div>
    </>
  );
}

function DigitsCount(props) {
  const digits = props.digits;
  return (
    <>
      <div className="digits-wrapper">
        {digits.map((digit, index) => (
          <div key={digit} className={`digit digit-${digit}`}></div>
        ))}
      </div>
    </>
  );
}

const roleAbbreviations = {
  blue: ["Villager"],
  nilla: ["Villager", "Mafioso"],
  gs: ["Gunsmith"],
  gf: ["Godfather"],
  bs: ["Blacksmith"],
  orc: ["Oracle"],
  ww: ["Werewolf", "Hellhound"],
  hh: ["Hellhound"],
  bg: ["Bodyguard"],
  cl: ["Cult Leader"],
  gr: ["Graverobber"],
  hb: ["Heartbreaker"],
  lk: ["Lightkeeper"],
  lm: ["Loudmouth"],
  mm: ["Mastermind"],
  ph: ["Party Host"],
  sk: ["Serial Killer"],
  sw: ["Sleepwalker"],
  tc: ["Town Crier"],
  tl: ["Tea Lady"],
  rh: ["Robin Hood"],
  hk: ["Housekeeper"],
};

const mafiaDefaultRoleByAlignment = {
  Village: "Villager",
  Mafia: "Mafioso",
  Cult: "Cultist",
  Independent: "Fool",
  Event: "Airdrop",
};

const mafiaBanishedRoleByAlignment = {
  Village: "Banished Village",
  Mafia: "Banished Mafia",
  Cult: "Banished Cult",
  Independent: "Banished Independent",
  Event: "Banished Any",
};

function normalizeRoleName(name) {
  return (name || "").toLowerCase().replace(/[\s-]+/g, "");
}

function compareByName(a, b) {
  return a.name.localeCompare(b.name);
}

function sortMafiaRolesForAlignment(items, alignment) {
  const defaultRoleName = mafiaDefaultRoleByAlignment[alignment];
  const banishedRoleName = mafiaBanishedRoleByAlignment[alignment];
  const normalizedDefault = normalizeRoleName(defaultRoleName);
  const normalizedBanished = normalizeRoleName(banishedRoleName);

  return [...items].sort((a, b) => {
    const aName = normalizeRoleName(a.name);
    const bName = normalizeRoleName(b.name);

    const aIsDefault = aName === normalizedDefault;
    const bIsDefault = bName === normalizedDefault;
    if (aIsDefault !== bIsDefault) return aIsDefault ? -1 : 1;

    const aIsBanished = aName === normalizedBanished;
    const bIsBanished = bName === normalizedBanished;
    if (aIsBanished !== bIsBanished) return aIsBanished ? 1 : -1;

    return compareByName(a, b);
  });
}

export function RoleSearch(props) {
  const [roleListType, setRoleListType] = useState(
    Alignments[props.gameType][0]
  );
  const [selectedTags, setSelectedTags] = useState([]);
  const [selectedTagsCount, setSelectedTagsCount] = useState(0);
  const [searchVal, setSearchVal] = useState("");
  const user = useContext(UserContext);
  const siteInfo = useContext(SiteInfoContext);

  function onAlignNavClick(alignment) {
    setSearchVal("");
    setRoleListType(alignment);
  }

  function handleSelectedTagsChange(next) {
    setSelectedTags(next);
    setSelectedTagsCount(next.length);
    if (next.length > 0) {
      setSearchVal("");
      setRoleListType("");
    }
  }

  function onSearchInput(query) {
    setSearchVal(query.toLowerCase());
    if (query !== "" && roleListType.length > 0) setRoleListType("");
    else if (query === "" && roleListType.length === 0)
      setRoleListType(Alignments[props.gameType][0]);
  }

  const tabs = Alignments[props.gameType].map((type) => ({ label: type, value: type }));

  const filteredItems = useMemo(() => {
    const roles = siteInfo.roles?.[props.gameType];
    if (!roles?.length) {
      return [];
    }
    const filtered = roles.filter((role) => {
      const searchTerms = searchVal
        .split(",")
        .filter((term) => term.trim() !== "")
        .map((term) => term.trim().toLowerCase());
      const matchesSearch =
        searchTerms.length === 0 ||
        searchTerms.some(
          (term) =>
            role.name.toLowerCase().includes(term) ||
            role.tags.join("").toLowerCase().includes(term) ||
            Object.entries(roleAbbreviations).some(
              ([shortcut, roleNames]) =>
                shortcut === term && roleNames.includes(role.name)
            )
        );
      let matchesTags = true;
      if (selectedTags.length > 0) {
        for (let tag of selectedTags) {
          if (!role.tags.includes(tag)) matchesTags = false;
        }
      }
      return (
        !role.disabled &&
        matchesTags &&
        (role.alignment === roleListType ||
          (searchVal.length > 0 &&
            (role.name.toLowerCase().indexOf(searchVal) !== -1 || matchesSearch)) ||
          (roleListType === "" && matchesSearch))
      );
    });

    if (
      props.gameType === "Mafia" &&
      !searchVal &&
      Object.prototype.hasOwnProperty.call(
        mafiaDefaultRoleByAlignment,
        roleListType
      )
    ) {
      return sortMafiaRolesForAlignment(filtered, roleListType);
    }

    return [...filtered].sort(compareByName);
  }, [siteInfo.roles, props.gameType, searchVal, roleListType, selectedTagsCount]);

  const tagOptionNames = useMemo(() => {
    const tagsForGame = siteInfo.tags?.[props.gameType];
    return tagsForGame?.map((t) => t.name) ?? [];
  }, [siteInfo.tags, props.gameType]);

  if (!siteInfo.tags) return <Loading small />;

  if (!siteInfo.roles) return <Loading small />;

  return (
    <CellSearch
      tabs={tabs}
      tabValue={roleListType}
      onTabChange={setRoleListType}
      searchPlaceholder="🔎 Role Name"
      searchVal={searchVal}
      onSearchInput={onSearchInput}
      tagOptions={tagOptionNames}
      selectedTags={selectedTags}
      onSelectedTagsChange={handleSelectedTagsChange}
      items={filteredItems}
      getItemKey={(item) => item.name}
      getItemName={(item) => item.name}
      renderIcon={(role) => (
        <RoleCount role={role.name} gameType={props.gameType} />
      )}
      renderCell={(item, icon) => (
        <Cell
          onAddClick={props.onAddClick}
          item={item}
          icon={icon}
        />
      )}
      gridColumns={{ xs: 4, sm: 6, md: 8 }}
    />
  );
}

function getCompatibleModifiersOther(siteInfo, gameType, curMods, roleName) {
  if (!curMods) curMods = [];
  const mods = curMods.map((m) => m.name);
  const mappedMods = siteInfo.modifiers[gameType].filter((t) =>
    mods.includes(t.name)
  );
  let temp = [];
  for (let mod of mappedMods) {
    if (mod && mod.incompatible) temp.push(...mod.incompatible);
  }
  const incompatibles = temp;
  return siteInfo.modifiers[gameType]
    .filter((e) => !e.hidden)
    .filter((e) => e.allowDuplicate || !mods.includes(e.name))
    .filter((e) => !incompatibles.includes(e.name))
    .filter((e) => !e.roles || (roleName && e.roles.includes(roleName)))
    .map((m) => m.name);
}

export function ModifierSearch(props) {
  const [roleListType, setRoleListType] = useState("Items");
  const [searchVal, setSearchVal] = useState("");
  const siteInfo = useContext(SiteInfoContext);

  function onTabChange(alignment) {
    setSearchVal("");
    setRoleListType(alignment);
  }

  function onSearchInput(query) {
    setSearchVal(query.toLowerCase());
    if (query !== "" && roleListType.length > 0) setRoleListType("");
    else if (query === "" && roleListType.length === 0) setRoleListType("Items");
  }

  const tabs = ["Items", "Visits", "Appearance", "Chat", "Other"].map((type) => ({
    label: type,
    value: type,
  }));

  const compatibleNames = useMemo(
    () => siteInfo.modifiers?.[props.gameType]
      ? getCompatibleModifiersOther(
          siteInfo,
          props.gameType,
          props.curMods,
          props.roleName
        )
      : [],
    [siteInfo, props.gameType, props.curMods, props.roleName]
  );

  const filteredItems = useMemo(() => {
    const filtered = (siteInfo.modifiers?.[props.gameType] || []).filter((role) => {
      const searchTerms = searchVal
        .split(",")
        .filter((term) => term.trim() !== "")
        .map((term) => term.trim().toLowerCase());
      const matchesSearch =
        searchTerms.length === 0 ||
        searchTerms.some(
          (term) =>
            role.name.toLowerCase().includes(term) ||
            role.tags.join("").toLowerCase().includes(term)
        );
      return (
        !role.disabled &&
        compatibleNames.includes(role.name) &&
        (role.category === roleListType ||
          (searchVal.length > 0 &&
            (role.name.toLowerCase().indexOf(searchVal) !== -1 || matchesSearch)))
      );
    });

    return [...filtered].sort(compareByName);
  }, [
    siteInfo.modifiers,
    props.gameType,
    searchVal,
    roleListType,
    compatibleNames,
  ]);

  if (!siteInfo.modifiers) return <Loading small />;

  return (
    <CellSearch
      tabs={tabs}
      tabValue={roleListType}
      onTabChange={onTabChange}
      searchPlaceholder="🔎 Modifier Name"
      searchVal={searchVal}
      onSearchInput={onSearchInput}
      items={filteredItems}
      getItemKey={(item) => item.name}
      getItemName={(item) => item.name}
      renderIcon={(item) => (
        <ModifierCount
          iconLength="2em"
          role={item.name}
          gameType={props.gameType}
        />
      )}
      renderCell={(item, icon) => (
        <Cell
          onAddClick={props.onAddClick}
          item={item}
          icon={icon}
        />
      )}
      gridColumns={{ xs: 2, sm: 6, md: 8 }}
    />
  );
}

export function GameSettingSearch(props) {
  const [roleListType, setRoleListType] = useState("Standard");

  const [searchVal, setSearchVal] = useState("");
  const roleCellRefs = useRef([]);
  const user = useContext(UserContext);
  const siteInfo = useContext(SiteInfoContext);
  const isPhoneDevice = useIsPhoneDevice();

  function onAlignNavClick(alignment) {
    setSearchVal("");
    setRoleListType(alignment);
  }

  function onSearchInput(query) {
    setSearchVal(query.toLowerCase());

    if (query !== "" && roleListType.length > 0) setRoleListType("");
    else if (query === "" && roleListType.length === 0)
      setRoleListType("Standard");
  }

  function getCompatibleGameSettingsOther(mods) {
    if (!mods) {
      mods = {};
    }
    const mappedMods = siteInfo.gamesettings[props.gameType].filter(
      (t) => t.name in mods
    );
    let temp = [];
    for (let mod of mappedMods) {
      if (mod && mod.incompatible) {
        temp.push(...mod.incompatible);
      }
    }
    const incompatibles = temp;
    const modifierOptions = siteInfo.gamesettings[props.gameType]
      .filter((e) => !e.hidden)
      .filter((e) => e.allowDuplicate || !(e.name in mods))
      .filter((e) => !incompatibles.includes(e.name))
      .map((modifier) => modifier.name);
    return modifierOptions;
  }

  if (!siteInfo.gamesettings) return <Loading small />;

  const alignButtons = ["Standard", "Voting", "Timer", "Other"].map((type) => (
    <Tab
      label={type}
      value={type}
      onClick={() => onAlignNavClick(type)}
      key={type}
    />
  ));

  const roleCells = siteInfo.gamesettings[props.gameType].map((role, i) => {
    const searchTerms = searchVal
      .split(",")
      .filter((term) => term.trim() !== "")
      .map((term) => term.trim().toLowerCase());

    const matchesSearch =
      searchTerms.length === 0 ||
      searchTerms.some(
        (term) =>
          role.name.toLowerCase().includes(term) ||
          role.tags.join("").toLowerCase().includes(term)
        /*
          ||
          Object.entries(roleAbbreviations).some(
            ([shortcut, roleNames]) =>
              shortcut === term && roleNames.includes(role.name)
          )
          */
      );

    if (
      !role.disabled &&
      getCompatibleGameSettingsOther(props.curMods).includes(role.name) &&
      (role.category === roleListType ||
        (searchVal.length > 0 &&
          (role.name.toLowerCase().indexOf(searchVal) !== -1 || matchesSearch)))
    ) {
      return (
        <Grid2 size={{ xs: 2 }} key={role.name}>
          <Cell
            onAddClick={props.onAddClick}
            item={role}
            icon={
              <GameSettingCount
                iconLength="2em"
                role={role.name}
                gameType={props.gameType}
              />
            }
          />
        </Grid2>
      );
    }
  });

  return (
    <Stack direction="column" spacing={1}>
      <Stack direction={isPhoneDevice ? "column-reverse" : "row"} spacing={1}>
        <Tabs
          value={roleListType}
          onChange={(_, value) => setRoleListType(value)}
        >
          {alignButtons}
        </Tabs>
        <Box sx={{ ml: isPhoneDevice ? undefined : "auto !important" }}>
          <SearchBar
            value={searchVal}
            placeholder="🔎 Game Setting Name"
            onInput={onSearchInput}
          />
        </Box>
      </Stack>
      <Divider direction="horizontal" sx={{ mb: 1 }} />
      <Paper sx={{ p: 1 }}>
        <Grid2 className="cell-search-grid" container spacing={1} columns={{ xs: 2, sm: 6, md: 8 }}>
          {roleCells}
        </Grid2>
      </Paper>
    </Stack>
  );
}

// Inline role mention with icon, themed text, and popover
export function InlineRoleMention({
  roleName,
  gameType = "Mafia",
  textStyle = {},
}) {
  const user = useContext(UserContext);
  const siteInfo = useContext(SiteInfoContext);
  const {
    popoverOpen: canOpenPopover,
    openByClick,
    anchorEl,
    handleClick: handlePopoverClick,
    handleMouseEnter,
    handleMouseLeave,
    closePopover,
  } = usePopoverOpen();

  // Determine role skin same precedence as RoleCount
  let roleSkin = null;
  if (user.settings && typeof user.settings.roleSkins == "string") {
    const userRoleSkins = user.settings.roleSkins.split(",");
    const userRoleSkinsMatched = userRoleSkins.filter(
      (s) => s.split(":")[0] == roleName
    );
    if (userRoleSkinsMatched.length > 0) {
      roleSkin = userRoleSkinsMatched[0].split(":")[1];
    }
  }
  if (roleSkin === null) {
    roleSkin = "vivid";
  }

  const baseRoleData = siteInfo.rolesRaw?.[gameType]?.[roleName] || {};
  const roleClass = roleName
    ? `${hyphenDelimit(gameType)}-${hyphenDelimit(roleName)}`
    : "null";
  const popoverOpen = canOpenPopover && roleClass !== "null";

  const popoverIcon = (
    <div className={`role role-icon-${roleSkin}-${roleClass}`} />
  );

  return (
    <>
      <span
        style={{
          display: "inline-flex",
          alignItems: "baseline",
          verticalAlign: "baseline",
        }}
      >
        <div
          className={`role role-icon-${roleSkin}-${roleClass}`}
          style={{
            width: "1rem",
            height: "1rem",
            marginRight: 4,
            backgroundSize: "100% 100%",
            display: "inline-block",
            verticalAlign: "baseline",
          }}
        />
        <span
          className="inline-role-mention"
          aria-owns={popoverOpen ? "mouse-over-popover" : undefined}
          aria-haspopup="true"
          onClick={handlePopoverClick}
          onMouseEnter={handleMouseEnter}
          onMouseLeave={handleMouseLeave}
          style={{
            display: "inline-flex",
            alignItems: "baseline",
            verticalAlign: "baseline",
            lineHeight: "inherit",
          }}
        >
          <span
            style={{
              color: "var(--mui-palette-primary-main)",
              fontWeight: 600,
              verticalAlign: "baseline",
              ...textStyle,
            }}
          >
            {roleName}
          </span>
        </span>
      </span>

      <Popover
        open={popoverOpen}
        sx={{ pointerEvents: openByClick ? "auto" : "none" }}
        anchorEl={anchorEl}
        anchorOrigin={{ vertical: "bottom", horizontal: "center" }}
        transformOrigin={{ vertical: "top", horizontal: "center" }}
        onClose={closePopover}
        disableScrollLock
        disableRestoreFocus
      >
        <PopoverContent
          title={roleName}
          content={
            <RoleDetails
              gameType={gameType}
              roleName={roleName}
              showHeader={false}
              showCopy={openByClick}
            />
          }
          page={`/learn/role/${roleName}`}
          icon={popoverIcon}
        />
      </Popover>
    </>
  );
}
