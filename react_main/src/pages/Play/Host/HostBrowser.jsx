import React, { useState, useEffect, useContext, useReducer, useRef } from "react";
import { useLocation } from "react-router-dom";
import { useViewNavigate as useNavigate } from "hooks/useViewActivity";
import axios from "axios";

import { UserContext } from "Contexts";
import { PageNav, SearchBar } from "components/Nav";
import Setup, { SetupManipulationButtons } from "components/Setup";
import { UserSearchSelect } from "components/Form";
import HostGameDialogue from "components/HostGameDialogue";
import { useErrorAlert } from "components/Alerts";

import "css/buttons.css";
import "css/host.css";
import { clamp } from "../../../lib/MathExt";
import { useIsPhoneDevice } from "hooks/useIsPhoneDevice";
import {
  Box,
  Button,
  Divider,
  FormControl,
  InputLabel,
  ListItemButton,
  ListItemIcon,
  ListItemText,
  MenuItem,
  Paper,
  Select,
  Stack,
  Tab,
  Tabs,
  TextField,
} from "@mui/material";

import GameIcon from "components/GameIcon";
import { ActiveGameTypes, DisabledGameTypes } from "Constants";

export default function HostBrowser(props) {
  const defaultGameType = "Mafia";
  const defaultNavLabel = "Popular";
  const formFields = props.formFields;

  const [selSetup, setSelSetup] = useState(null);
  const [ishostGameDialogueOpen, setIshostGameDialogueOpen] = useState(false);
  const [hostNavLabel, setHostNavLabel] = useState(defaultNavLabel);
  const [pageCount, setPageCount] = useState(1);
  const [setups, setSetups] = useState([]);
  const isMountedRef = useRef(true);

  const isPhoneDevice = useIsPhoneDevice();
  const errorAlert = useErrorAlert();
  const location = useLocation();
  const navigate = useNavigate();

  const minSlots = 1;
  const maxSlots = 50;

  const params = new URLSearchParams(location.search);
  const preSelectedDeck = params.get("deck");
  const preSelectedMap = params.get("map");

  const [filters, dispatchFilters] = useReducer(
    (state, action) => {
      switch (action.type) {
        case "ChangeList": {
          return {
            ...state,
            option: action.value,
            page: 1,
            query: "",
            ...(action.value === "Yours"
              ? { creatorId: "", creatorName: "" }
              : {}),
          };
        }
        case "ChangePage": {
          return { ...state, page: action.value };
        }
        case "ChangeQuery": {
          return { ...state, page: 1, query: action.value };
        }
        case "ChangeGame": {
          return {
            gameType: action.value,
            page: 1,
            option: defaultNavLabel,
            query: "",
          };
        }
        case "ChangeMinSlots": {
          return { ...state, minSlots: action.value };
        }
        case "ChangeMaxSlots": {
          return { ...state, maxSlots: action.value };
        }
        case "ChangeSortBy": {
          return { ...state, page: 1, sortBy: action.value };
        }
        case "ChangeCreator": {
          return {
            ...state,
            page: 1,
            creatorId: action.value?.id ?? "",
            creatorName: action.value?.name ?? "",
          };
        }
      }
    },
    {
      page: 1,
      option: defaultNavLabel,
      query: "",
      minSlots: minSlots,
      maxSlots: maxSlots,
      sortBy: "",
      creatorId: "",
      creatorName: "",
    }
  );

  const requestedGameType =
    params.get("game") || localStorage.getItem("gameType") || defaultGameType;
  const [gameType, setGameType] = useState(
    DisabledGameTypes.includes(requestedGameType)
      ? defaultGameType
      : requestedGameType
  );

  const handleListItemClick = (newValue) => {
    setGameType(newValue);
    localStorage.setItem("gameType", newValue);
    navigate({
      pathname: location.pathname,
      search: new URLSearchParams({
        game: newValue,
      }).toString(),
    });
  };

  useEffect(() => {
    const timeout = window.setTimeout(() => {
      getSetupList(filters);
    }, 100);
    return () => {
      window.clearTimeout(timeout);
    };
  }, [filters, gameType]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  function getSetupList(filters) {
    axios
      .get(
        `/api/setup/search?${new URLSearchParams({
          gameType: gameType,
          ...filters,
        }).toString()}`
      )
      .then((res) => {
        if (isMountedRef.current) {
          setSetups(res.data.setups);
          setPageCount(res.data.pages);
        }
      })
      .catch(() => {
        // Silently handle errors
      });
  }

  function onHostNavClick(listType) {
    dispatchFilters({ type: "ChangeList", value: listType });
    setHostNavLabel(listType);
  }

  function onSearchInput(query) {
    dispatchFilters({ type: "ChangeQuery", value: query });
  }

  function onCreatorSelect(userId, userName) {
    dispatchFilters({
      type: "ChangeCreator",
      value:
        userId != null && userId !== ""
          ? { id: userId, name: userName ?? "" }
          : null,
    });
  }

  function onPageNav(page) {
    dispatchFilters({ type: "ChangePage", value: page });
  }

  function onMinSlotsChange(e) {
    let value = clamp(
      e.target.value,
      minSlots,
      Math.min(filters.maxSlots, maxSlots)
    );
    dispatchFilters({ type: "ChangeMinSlots", value });
  }

  function onMaxSlotsChange(e) {
    let value = clamp(
      e.target.value,
      Math.max(filters.minSlots, minSlots),
      maxSlots
    );
    dispatchFilters({ type: "ChangeMaxSlots", value });
  }

  const sortByOptions = [
    { value: "", label: "Default" },
    { value: "newest", label: "Newest" },
    { value: "oldest", label: "Oldest" },
    { value: "updated", label: "Most recently updated" },
    { value: "upvoted", label: "Most upvoted" },
    { value: "downvoted", label: "Most downvoted" },
    { value: "controversial", label: "Most controversial" },
    { value: "favorites", label: "Most favorites" },
    { value: "played", label: "Most played" },
  ];

  function onSelectSetup(setup) {
    setSelSetup(setup);
    setIshostGameDialogueOpen(true);
  }

  function onFavSetup(favSetup) {
    axios.post("/api/setup/favorite", { id: favSetup.id }).catch(errorAlert);

    var newSetups = [...setups];

    for (let i in setups) {
      if (setups[i].id === favSetup.id) {
        newSetups[i].favorite = !setups[i].favorite;
        break;
      }
    }

    setSetups(newSetups);
  }

  function onEditSetup(setup) {
    navigate(`/play/create?edit=${setup.id}&game=${setup.gameType}`);
  }

  function onCopySetup(setup) {
    navigate(`/play/create?copy=${setup.id}&game=${setup.gameType}`);
  }

  function onDelSetup(setup) {
    axios
      .post("/api/setup/delete", { id: setup.id })
      .then(() => {
        getSetupList(filters);
      })
      .catch(errorAlert);
  }

  const hostButtonLabels = [
    "Yours",
    "Popular",
    "Favorites",
    "Featured",
    "Ranked",
    "Competitive",
  ];

  const hostNavTabs = (
    <Tabs
      value={hostNavLabel}
      onChange={(_, newValue) => onHostNavClick(newValue)}
      variant="scrollable"
      scrollButtons={isPhoneDevice ? false : "auto"}
      allowScrollButtonsMobile={false}
      aria-label="Setup lists"
      sx={
        isPhoneDevice
          ? {
              "& .MuiTab-root": {
                minWidth: 0,
                px: 1,
                fontSize: "0.75rem",
              },
            }
          : undefined
      }
    >
      {hostButtonLabels.map((label) => (
        <Tab key={label} label={<div>{label}</div>} value={label} />
      ))}
    </Tabs>
  );

  const setupRows = setups.map((setup) => (
    <SetupRow
      setup={setup}
      listType={filters.option}
      onSelect={onSelectSetup}
      onFav={onFavSetup}
      onEdit={onEditSetup}
      onCopy={onCopySetup}
      onDel={onDelSetup}
      odd={setups.indexOf(setup) % 2 === 1}
      key={setup.id}
    />
  ));

  return (
    <>
      <Stack
        direction="column"
        className="host"
        sx={{
          alignItems: "center",
        }}
      >
        <Paper sx={{ p: 1.5, width: "100%" }}>
          <Box
            sx={{
              display: "grid",
              gridTemplateColumns: {
                xs: "repeat(2, minmax(0, 1fr))",
                md: "repeat(3, minmax(0, 1fr))",
              },
              gap: 1,
            }}
          >
            {isPhoneDevice && (
              <FormControl
                size="small"
                sx={{
                  gridColumn: "1 / -1",
                  "& .game-icon": { width: 22, height: 22 },
                }}
              >
                <InputLabel id="host-game-label">Game</InputLabel>
                <Select
                  labelId="host-game-label"
                  label="Game"
                  value={gameType}
                  onChange={(event) => handleListItemClick(event.target.value)}
                  renderValue={(value) => (
                    <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
                      <GameIcon gameType={value} size={22} />
                      <span>{value}</span>
                    </Stack>
                  )}
                >
                  {ActiveGameTypes.map((game) => (
                    <MenuItem key={game} value={game}>
                      <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
                        <GameIcon gameType={game} size={22} />
                        <span>{game}</span>
                      </Stack>
                    </MenuItem>
                  ))}
                </Select>
              </FormControl>
            )}
            <TextField
              label="Min slots"
              type="number"
              size="small"
              value={filters.minSlots}
              onChange={onMinSlotsChange}
              slotProps={{
                htmlInput: {
                  min: minSlots,
                  max: Math.min(filters.maxSlots, maxSlots),
                  step: 1,
                },
              }}
            />
            <TextField
              label="Max slots"
              type="number"
              size="small"
              value={filters.maxSlots}
              onChange={onMaxSlotsChange}
              slotProps={{
                htmlInput: {
                  min: Math.max(filters.minSlots, minSlots),
                  max: maxSlots,
                  step: 1,
                },
              }}
            />
            <Box
              sx={{
                gridColumn: { xs: "1 / -1", md: "auto" },
                minWidth: 0,
              }}
            >
              <SearchBar
                value={filters.query}
                placeholder="🔎 Setup Name or Role"
                onInput={onSearchInput}
              />
            </Box>
            <Stack
              direction={{ xs: "column", md: "row" }}
              spacing={1}
              sx={{
                gridColumn: "1 / -1",
                alignItems: { md: "center" },
              }}
            >
              <FormControl
                size="small"
                sx={{ width: { xs: "100%", md: 220 }, flexShrink: 0 }}
              >
                <InputLabel id="host-sort-by-label">Sort by</InputLabel>
                <Select
                  labelId="host-sort-by-label"
                  value={filters.sortBy ?? ""}
                  label="Sort by"
                  onChange={(e) =>
                    dispatchFilters({ type: "ChangeSortBy", value: e.target.value })
                  }
                >
                  {sortByOptions.map((opt) => (
                    <MenuItem key={opt.value || "default"} value={opt.value}>
                      {opt.label}
                    </MenuItem>
                  ))}
                </Select>
              </FormControl>
              <Box sx={{ width: { xs: "100%", md: 220 }, minWidth: 0 }}>
                <UserSearchSelect
                  value={filters.creatorName ?? ""}
                  onChange={onCreatorSelect}
                  placeholder="Filter by creator"
                />
              </Box>
            </Stack>
          </Box>
        </Paper>
        <Box
          sx={{
            alignSelf: "stretch",
          }}
        >
          {hostNavTabs}
        </Box>
        <Box
          sx={{
            alignSelf: "stretch",
          }}
        >
          <Divider sx={{ mb: 1 }} />
          <Stack
            direction="row"
            sx={{
              alignItems: "stretch",
            }}
          >
            {!isPhoneDevice && (
              <Paper
                sx={{
                  flex: "0 0 20%",
                  maxHeight: "28rem",
                  overflowY: "scroll",
                  mr: 1,
                  p: 0.5,
                }}
              >
                <Stack direction="column" spacing={0.5}>
                  {ActiveGameTypes.map((game) => (
                    <ListItemButton
                      key={game}
                      selected={gameType === game}
                      onClick={() => handleListItemClick(game)}
                      sx={{
                        borderRadius: "8px",
                      }}
                    >
                      <ListItemIcon aria-hidden="true">
                        <GameIcon gameType={game} size={24} />
                      </ListItemIcon>
                      <ListItemText primary={game} />
                    </ListItemButton>
                  ))}
                </Stack>
              </Paper>
            )}
            <Paper
              sx={{
                minWidth: 0,
                flex: "1 1",
              }}
            >
              <Stack
                direction="column"
                divider={<Divider orientation="horizontal" flexItem />}
              >
                {setupRows}
              </Stack>
            </Paper>
          </Stack>
        </Box>
        <Paper
          sx={{
            p: 1,
            mt: 1,
            mb: 1,
          }}
        >
          <PageNav page={filters.page} maxPage={pageCount} onNav={onPageNav} />
        </Paper>
        {selSetup && (
          <HostGameDialogue
            open={ishostGameDialogueOpen}
            setOpen={setIshostGameDialogueOpen}
            setup={selSetup}
            preSelectedDeck={preSelectedDeck}
            preSelectedMap={gameType === "Bounce" ? preSelectedMap : null}
          />
        )}
      </Stack>
    </>
  );
}

function SetupRow(props) {
  const user = useContext(UserContext);
  const isPhoneDevice = useIsPhoneDevice();

  return (
    <Stack
      direction={isPhoneDevice ? "column-reverse" : "row"}
      spacing={1}
      className="setup-row"
      sx={{
        p: 1,
        alignItems: "center",
        justifyContent: "start",
        width: "100%",
      }}
    >
      {!isPhoneDevice && (
        <Button onClick={() => props.onSelect(props.setup)}>Host</Button>
      )}
      <Box
        sx={{
          minWidth: 0,
          width: "100%",
          flex: "1 1",
        }}
      >
        <Setup setup={props.setup} />
      </Box>
      {(isPhoneDevice || user.loggedIn) && (
        <Stack
          direction="row"
          sx={{
            alignItems: "center",
            justifyContent: isPhoneDevice ? "space-between" : undefined,
            alignSelf: "stretch",
            width: isPhoneDevice ? "100%" : undefined,
            ml: isPhoneDevice ? undefined : "auto !important",
          }}
        >
          {isPhoneDevice && (
            <Button size="small" onClick={() => props.onSelect(props.setup)}>
              Host
            </Button>
          )}
          {user.loggedIn && (
            <Box sx={{ ml: isPhoneDevice ? undefined : "auto" }}>
              <SetupManipulationButtons
                setup={props.setup}
                onFav={props.onFav}
                onEdit={props.onEdit}
                onCopy={props.onCopy}
                onDel={props.onDel}
              />
            </Box>
          )}
        </Stack>
      )}
    </Stack>
  );
}
