import React, { useState, useEffect, useContext, useRef } from "react";
import {
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Button,
  Box,
  Stack,
  TextField,
  Typography,
  Divider,
  Paper,
  List,
  ListItem,
  ListItemText,
  ListItemButton,
  CircularProgress,
  Alert,
  FormControl,
  IconButton,
  InputAdornment,
  InputLabel,
  MenuItem,
  Select,
  useTheme,
} from "@mui/material";
import axios from "axios";
import { GameContext } from "../../Contexts";
import { FixedPlayerTotals } from "../../Constants";
import GameIcon from "components/GameIcon";
import Setup from "../Setup";
import { getSetupBackgroundColor } from "../../pages/Play/LobbyBrowser/gameRowColors.js";
import { useDismissOnBack } from "../../hooks/useDismissOnBack";
import { useIsPhoneDevice } from "../../hooks/useIsPhoneDevice";

const MAX_PLAYER_COUNT = 50;

const SORT_BY_OPTIONS = [
  { value: "", label: "Default" },
  { value: "played", label: "Most played" },
  { value: "newest", label: "Newest" },
  { value: "oldest", label: "Oldest" },
  { value: "updated", label: "Most recently updated" },
  { value: "upvoted", label: "Most upvoted" },
  { value: "downvoted", label: "Most downvoted" },
  { value: "controversial", label: "Most controversial" },
  { value: "favorites", label: "Most favorites" },
];

function validatePlayerCount(raw, minAllowed, maxAllowed) {
  const trimmed = raw.trim();
  if (trimmed === "") {
    return { value: null, error: null };
  }
  if (!/^\d+$/.test(trimmed)) {
    return { value: null, error: "Enter a whole number" };
  }
  const parsed = Number(trimmed);
  if (!Number.isSafeInteger(parsed) || parsed < minAllowed) {
    return { value: null, error: `At least ${minAllowed} players` };
  }
  if (parsed > maxAllowed) {
    return { value: null, error: `Max ${maxAllowed} players` };
  }
  return { value: parsed, error: null };
}

export default function ChangeSetupDialog({
  open,
  onClose,
  gameType,
  currentSetup,
  onSetupChange,
  mode = "change",
}) {
  const theme = useTheme();
  const game = useContext(GameContext);
  const isPhoneDevice = useIsPhoneDevice();
  const isSuggest = mode === "suggest";
  const isRanked = Boolean(game.options?.ranked);
  const [setups, setSetups] = useState([]);
  const [loading, setLoading] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [playerCountInput, setPlayerCountInput] = useState("");
  const [sortBy, setSortBy] = useState("");
  const [selectedSetup, setSelectedSetup] = useState(null);
  const [error, setError] = useState(null);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const requestIdRef = useRef(0);
  const prevOpenRef = useRef(false);
  const prevFilterKeyRef = useRef(null);
  const skipNextPageFetchRef = useRef(false);

  const numPlayers = Object.values(game.players).filter(
    (player) => !player.left
  ).length;
  const fixedPlayerTotal = FixedPlayerTotals[gameType];
  const bounceTeams =
    gameType === "Bounce"
      ? Number(game.options?.gameTypeOptions?.teams) || 0
      : 0;
  const minAllowedPlayers = Math.max(
    1,
    numPlayers,
    fixedPlayerTotal ?? 0,
    bounceTeams >= 2 ? bounceTeams : 0
  );
  const { value: parsedPlayerCount, error: playerCountError } =
    fixedPlayerTotal != null
      ? { value: fixedPlayerTotal, error: null }
      : validatePlayerCount(
          playerCountInput,
          minAllowedPlayers,
          MAX_PLAYER_COUNT
        );
  const isPlayerCountInvalid = Boolean(playerCountError);
  const hasActivePlayerCount =
    fixedPlayerTotal != null || parsedPlayerCount !== null;

  useEffect(() => {
    if (!open) {
      prevOpenRef.current = false;
      prevFilterKeyRef.current = null;
      skipNextPageFetchRef.current = false;
      return;
    }

    if (skipNextPageFetchRef.current) {
      skipNextPageFetchRef.current = false;
      return;
    }

    if (isPlayerCountInvalid) {
      return;
    }

    const filterKey = `${searchQuery}|${parsedPlayerCount ?? ""}|${sortBy}`;
    const justOpened = !prevOpenRef.current;
    const filterChanged =
      prevFilterKeyRef.current !== null &&
      prevFilterKeyRef.current !== filterKey;
    prevOpenRef.current = true;
    prevFilterKeyRef.current = filterKey;

    const targetPage = filterChanged ? 1 : page;
    const runFetch = () => {
      if (filterChanged && page !== 1) {
        skipNextPageFetchRef.current = true;
        setPage(1);
      }
      loadSetups(targetPage);
    };

    if (justOpened) {
      runFetch();
      return;
    }

    const delay =
      filterChanged && (searchQuery !== "" || playerCountInput.trim() !== "")
        ? 250
        : 0;
    if (delay === 0) {
      runFetch();
      return;
    }

    const timeout = setTimeout(runFetch, delay);
    return () => clearTimeout(timeout);
  }, [
    open,
    gameType,
    numPlayers,
    bounceTeams,
    page,
    isRanked,
    searchQuery,
    playerCountInput,
    parsedPlayerCount,
    isPlayerCountInvalid,
    sortBy,
  ]);

  const loadSetups = async (targetPage) => {
    const requestId = ++requestIdRef.current;
    setLoading(true);
    setError(null);

    try {
      const params = new URLSearchParams({
        gameType: gameType,
        page: String(targetPage),
        query: searchQuery,
        // Ranked lobbies can only switch to ranked-approved setups.
        option: isRanked ? "ranked" : "popular",
        minSlots: String(
          parsedPlayerCount != null ? parsedPlayerCount : minAllowedPlayers
        ),
      });
      if (fixedPlayerTotal != null) {
        params.set("maxSlots", String(fixedPlayerTotal));
      } else if (parsedPlayerCount != null) {
        params.set("playerCount", String(parsedPlayerCount));
        params.set("maxSlots", String(parsedPlayerCount));
      }
      if (sortBy) {
        params.set("sortBy", sortBy);
      }

      const response = await axios.get(
        `/api/setup/search?${params.toString()}`
      );
      if (requestId !== requestIdRef.current) return;
      const nextPages = response.data.pages || 1;
      setSetups(response.data.setups || []);
      setTotalPages(nextPages);
      if (targetPage > nextPages) {
        setPage(nextPages);
      }
    } catch (err) {
      if (requestId !== requestIdRef.current) return;
      setError("Failed to load setups. Please try again.");
      console.error("Error loading setups:", err);
    } finally {
      if (requestId === requestIdRef.current) {
        setLoading(false);
      }
    }
  };

  const handleSetupSelect = (setup) => {
    setSelectedSetup(setup);
  };

  const handleConfirm = () => {
    if (selectedSetup) {
      onSetupChange(selectedSetup.id);
    }
  };

  const handleClose = () => {
    setSelectedSetup(null);
    setSearchQuery("");
    setPlayerCountInput("");
    setSortBy("");
    setPage(1);
    setError(null);
    onClose();
  };

  useDismissOnBack(open, handleClose);

  return (
    <Dialog
      open={open}
      onClose={handleClose}
      maxWidth="md"
      fullWidth
      fullScreen={isPhoneDevice}
      PaperProps={{
        sx: isPhoneDevice
          ? undefined
          : {
              maxHeight: "80vh",
            },
      }}
    >
      <Box
        sx={{
          display: "flex",
          alignItems: "center",
          gap: 1.5,
          p: 2,
          flexWrap: "wrap",
        }}
      >
        <Box sx={{ flexShrink: 0, display: "flex" }}>
          <GameIcon gameType={gameType} size={60} />
        </Box>
        <DialogTitle
          sx={{
            p: 0,
            flex: 1,
            fontSize: "1.25rem",
            lineHeight: 1.3,
            fontWeight: 600,
            whiteSpace: "normal",
            wordBreak: "break-word",
          }}
        >
          {isSuggest ? "Suggest a Setup" : "Change Setup"}
        </DialogTitle>
      </Box>

      <DialogContent>
        <Stack spacing={2}>
          <Box>
            <Typography variant="subtitle2" gutterBottom>
              Current Setup
            </Typography>
            {currentSetup && (
              <Paper
                sx={{
                  p: 1,
                  backgroundColor: getSetupBackgroundColor(
                    {},
                    false,
                    theme.palette.mode === "light"
                  ),
                }}
              >
                <Setup setup={currentSetup} />
              </Paper>
            )}
          </Box>

          <Divider />

          <Box>
            <Typography variant="subtitle2" gutterBottom>
              {`${isSuggest ? "Find a Setup" : "Select New Setup"} (${gameType}${
                isRanked ? ", Ranked" : ""
              })`}
            </Typography>

            {isSuggest && (
              <Typography
                variant="caption"
                color="text.secondary"
                data-testid="setup-suggest-hint"
                sx={{ display: "block", mb: 1.5 }}
              >
                Your suggestion is posted in the lobby chat, where the host can
                switch to it with one click.
              </Typography>
            )}

            <Stack
              direction={{ xs: "column", sm: "row" }}
              spacing={1.5}
              sx={{ mb: 2, alignItems: { sm: "flex-start" } }}
            >
              <TextField
                fullWidth
                size="small"
                placeholder="🔎 Setup Name"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                slotProps={{
                  htmlInput: {
                    "data-testid": "setup-browser-search",
                  },
                }}
              />
              <Stack
                direction="row"
                spacing={1.5}
                sx={{ width: { xs: "100%", sm: "auto" }, flexShrink: 0 }}
              >
                <TextField
                  label="Players"
                  type="number"
                  size="small"
                  value={
                    fixedPlayerTotal != null
                      ? String(fixedPlayerTotal)
                      : playerCountInput
                  }
                  onChange={(e) => setPlayerCountInput(e.target.value)}
                  disabled={fixedPlayerTotal != null}
                  placeholder={`Any (${minAllowedPlayers}+)`}
                  error={isPlayerCountInvalid}
                  helperText={
                    fixedPlayerTotal != null
                      ? "Fixed"
                      : playerCountError || undefined
                  }
                  slotProps={{
                    htmlInput: {
                      min: minAllowedPlayers,
                      max: MAX_PLAYER_COUNT,
                      step: 1,
                      "data-testid": "setup-browser-player-count",
                    },
                    input:
                      fixedPlayerTotal == null && playerCountInput !== ""
                        ? {
                            endAdornment: (
                              <InputAdornment position="end">
                                <IconButton
                                  size="small"
                                  aria-label="Clear player count"
                                  data-testid="setup-browser-player-count-clear"
                                  onClick={() => setPlayerCountInput("")}
                                  edge="end"
                                >
                                  <i
                                    className="fas fa-times"
                                    style={{ fontSize: "12px" }}
                                    aria-hidden="true"
                                  />
                                </IconButton>
                              </InputAdornment>
                            ),
                          }
                        : undefined,
                  }}
                  sx={{ width: { xs: "50%", sm: 160 }, flexShrink: 0 }}
                />
                <FormControl
                  size="small"
                  sx={{ width: { xs: "50%", sm: 195 }, flexShrink: 0 }}
                >
                  <InputLabel id="setup-browser-sort-by-label" shrink>
                    Sort by
                  </InputLabel>
                  <Select
                    labelId="setup-browser-sort-by-label"
                    label="Sort by"
                    value={sortBy}
                    displayEmpty
                    notched
                    onChange={(e) => setSortBy(e.target.value)}
                    data-testid="setup-browser-sort-by"
                  >
                    {SORT_BY_OPTIONS.map((opt) => (
                      <MenuItem key={opt.value || "default"} value={opt.value}>
                        {opt.value === "" && hasActivePlayerCount
                          ? "Default (Most played)"
                          : opt.label}
                      </MenuItem>
                    ))}
                  </Select>
                </FormControl>
              </Stack>
            </Stack>

            {error && (
              <Alert severity="error" sx={{ mb: 2 }}>
                {error}
              </Alert>
            )}

            <Paper
              sx={{
                border: "1px solid",
                borderColor: "divider",
              }}
            >
              {loading ? (
                <Box display="flex" justifyContent="center" p={3}>
                  <CircularProgress />
                </Box>
              ) : setups.length === 0 ? (
                <Box p={3} textAlign="center">
                  <Typography color="text.secondary">
                    No setups found matching your criteria.
                  </Typography>
                </Box>
              ) : (
                <List dense>
                  {setups.map((setup) => (
                    <ListItem key={setup.id} disablePadding>
                      <ListItemButton
                        onClick={() => handleSetupSelect(setup)}
                        selected={selectedSetup?.id === setup.id}
                        data-testid="setup-browser-row"
                        sx={{
                          "&.Mui-selected": {
                            backgroundColor: "action.selected",
                          },
                        }}
                      >
                        <ListItemText
                          primary={
                            <Stack
                              direction="row"
                              spacing={1}
                              useFlexGap
                              flexWrap="wrap"
                              alignItems="center"
                            >
                              <Typography variant="body1" fontWeight="medium">
                                {setup.name}
                              </Typography>
                              <Typography
                                variant="caption"
                                color="text.secondary"
                              >
                                ({setup.total} players)
                              </Typography>
                              {selectedSetup?.id === setup.id && (
                                <Typography
                                  variant="caption"
                                  color="primary"
                                  fontWeight="bold"
                                  data-testid="setup-browser-selected"
                                >
                                  Selected
                                </Typography>
                              )}
                            </Stack>
                          }
                          secondary={
                            <Box sx={{ mt: 1 }}>
                              <Setup setup={setup} />
                            </Box>
                          }
                        />
                      </ListItemButton>
                    </ListItem>
                  ))}
                </List>
              )}
            </Paper>

            {totalPages > 1 && (
              <Stack
                direction="row"
                justifyContent="center"
                spacing={1}
                sx={{ mt: 2 }}
              >
                <Button
                  disabled={page === 1}
                  onClick={() => setPage(page - 1)}
                  size="small"
                >
                  Previous
                </Button>
                <Typography variant="body2" sx={{ alignSelf: "center" }}>
                  Page {page} of {totalPages}
                </Typography>
                <Button
                  disabled={page === totalPages}
                  onClick={() => setPage(page + 1)}
                  size="small"
                >
                  Next
                </Button>
              </Stack>
            )}
          </Box>
        </Stack>
      </DialogContent>

      <DialogActions sx={{ gap: 1, px: 2, pb: 2 }}>
        <Button
          onClick={handleClose}
          sx={{ flex: isPhoneDevice ? 1 : undefined }}
        >
          Cancel
        </Button>
        <Button
          onClick={handleConfirm}
          variant="contained"
          disabled={!selectedSetup}
          data-testid="setup-browser-confirm"
          sx={{ flex: isPhoneDevice ? 1 : undefined }}
        >
          {isSuggest ? "Suggest Setup" : "Change Setup"}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
