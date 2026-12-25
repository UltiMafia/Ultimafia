import React, { useContext, useEffect, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import axios from "axios";
import {
  Box,
  Button,
  Chip,
  Divider,
  IconButton,
  InputAdornment,
  Paper,
  Stack,
  Tab,
  Tabs,
  TextField,
  Tooltip,
  Typography,
} from "@mui/material";

import { useViewNavigate as useNavigate, ViewNavigate as Navigate } from "hooks/useViewActivity";
import { useErrorAlert } from "components/Alerts";
import { Loading } from "components/Loading";
import { InfoPopover, usePopover } from "components/Popover";
import { VoteWidget } from "components/VoteWidget";
import { PageNav } from "components/Nav";
import UiIcon from "components/ui/UiIcon";
import DeckCover from "components/DeckCover";
import { LatestRequest } from "lib/latestRequest";
import { SiteInfoContext, UserContext } from "Contexts";
import { camelCase } from "utils";
import { filterProfanity } from "components/Basic";

export default function WordDeckSelector() {
  const [listType, setListType] = useState("featured");
  const [page, setPage] = useState(1);
  const [pageCount, setPageCount] = useState(1);
  const [searchVal, setSearchVal] = useState("");
  const [decks, setDecks] = useState([]);
  const [slots, setSlots] = useState({ owned: 0, purchased: 0 });
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [deletingId, setDeletingId] = useState(null);
  const listRequest = useRef(new LatestRequest());

  const location = useLocation();
  const navigate = useNavigate();
  const errorAlert = useErrorAlert();
  const user = useContext(UserContext);

  useEffect(() => {
    document.title = "Word Decks | UltiMafia";
    const params = new URLSearchParams(location.search);

    if (params.get("deck")) {
      const request = listRequest.current.begin();
      axios
        .get(`/api/wordDeck/${encodeURIComponent(params.get("deck"))}`, {
          signal: request.signal,
        })
        .then((res) => {
          if (!request.isCurrent()) return;
          const deck = res.data;
          deck.name = filterProfanity(deck.name, user.settings);
          setDecks([deck]);
          setPage(1);
          setPageCount(1);
          setLoading(false);
        })
        .catch((error) => {
          if (!request.isCurrent()) return;
          setDecks([]);
          setLoadFailed(true);
          setLoading(false);
          errorAlert(error);
        });
    } else {
      getDeckList(listType, page, searchVal);
    }

    return () => listRequest.current.invalidate();
  }, []);

  useEffect(() => {
    if (!user.loggedIn) return;
    axios
      .get("/api/wordDeck/slots/info")
      .then((res) => setSlots(res.data))
      .catch(() => {});
  }, [user.loggedIn]);

  function getDeckList(targetType, targetPage, query) {
    const request = listRequest.current.begin();
    const trimmedQuery = (query || "").trim();
    setLoading(true);
    setLoadFailed(false);
    setListType(targetType);
    axios
      .get(`/api/wordDeck/${camelCase(trimmedQuery ? "search" : targetType)}`, {
        params: { page: targetPage, query: trimmedQuery },
        signal: request.signal,
      })
      .then((res) => {
        if (!request.isCurrent()) return;
        setPage(targetPage);
        setDecks(res.data.decks || []);
        setPageCount(res.data.pages || 1);
        setLoading(false);
      })
      .catch((error) => {
        if (!request.isCurrent()) return;
        setLoadFailed(true);
        setLoading(false);
        errorAlert(error);
      });
  }

  function onHostNavClick(targetType) {
    setSearchVal("");
    getDeckList(targetType, 1, "");
  }

  function onSearchInput(query) {
    setSearchVal(query);
    getDeckList(listType, 1, query);
  }

  function onPageNav(targetPage) {
    getDeckList(listType, targetPage, searchVal);
  }

  function onDelDeck(deck) {
    if (!window.confirm(`Delete "${deck.name}"?`)) return;
    setDeletingId(deck.id);
    axios
      .post("/api/wordDeck/delete", { id: deck.id })
      .then(() => {
        const targetPage = page > 1 && decks.length === 1 ? page - 1 : page;
        getDeckList(listType, targetPage, searchVal);
      })
      .catch(errorAlert)
      .finally(() => setDeletingId(null));
  }

  const tabValue = ["featured", "popular", "yours"].includes(listType)
    ? listType
    : false;

  return (
    <Paper sx={{ p: { xs: 2, sm: 2.5 } }}>
      <Stack spacing={2}>
        <Stack
          direction={{ xs: "column", sm: "row" }}
          spacing={1.5}
          sx={{
            justifyContent: "space-between",
            alignItems: { xs: "flex-start", sm: "center" },
          }}
        >
          <Box>
            <Typography variant="h2">Word decks</Typography>
            <Typography variant="body2" color="text.secondary">
              Create custom word decks for Wacky Words.
            </Typography>
          </Box>
          <Stack
            direction="row"
            spacing={1}
            useFlexGap
            sx={{ flexWrap: "wrap", alignItems: "center" }}
          >
            {user.loggedIn && (
              <>
                <Chip
                  size="small"
                  variant="outlined"
                  label={`Slots ${slots.owned}/${slots.purchased}`}
                />
                <Button
                  component={Link}
                  to="/user/shop?buy=wordDeck"
                  variant="text"
                  size="small"
                >
                  Buy slots
                </Button>
              </>
            )}
            <Button
              component={Link}
              to="/play/createWordDeck"
              variant="contained"
              startIcon={<UiIcon name="plus" size={18} />}
            >
              Create word deck
            </Button>
          </Stack>
        </Stack>

        <Stack
          direction={{ xs: "column", md: "row" }}
          spacing={1.5}
          sx={{
            justifyContent: "space-between",
            alignItems: { xs: "stretch", md: "center" },
          }}
        >
          <Tabs
            value={tabValue}
            onChange={(_, value) => onHostNavClick(value)}
            variant="scrollable"
            scrollButtons="auto"
            aria-label="Word deck lists"
          >
            <Tab value="featured" label="Featured" />
            <Tab value="popular" label="Popular" />
            <Tab value="yours" label="Yours" />
          </Tabs>
          <TextField
            size="small"
            value={searchVal}
            onChange={(event) => onSearchInput(event.target.value)}
            placeholder="Search word decks"
            inputProps={{
              "aria-label": "Search word decks",
              maxLength: 50,
            }}
            InputProps={{
              startAdornment: (
                <InputAdornment position="start">
                  <UiIcon name="search" size={18} />
                </InputAdornment>
              ),
            }}
            sx={{ width: { xs: "100%", md: 300 } }}
          />
        </Stack>

        <Divider />

        {loading ? (
          <Loading small />
        ) : loadFailed ? (
          <Stack spacing={1} sx={{ alignItems: "center", py: 4 }}>
            <Typography color="text.secondary">
              Could not load word decks.
            </Typography>
            <Button
              variant="outlined"
              size="small"
              onClick={() => getDeckList(listType, page, searchVal)}
            >
              Try again
            </Button>
          </Stack>
        ) : decks.length === 0 ? (
          <Typography color="text.secondary" sx={{ py: 4, textAlign: "center" }}>
            No word decks found.
          </Typography>
        ) : (
          <Stack
            divider={<Divider flexItem />}
            sx={{ "& > :first-of-type": { pt: 0.5 }, "& > :last-child": { pb: 0.5 } }}
          >
            {decks.map((deck) => (
              <WordDeckRow
                key={deck.id}
                deck={deck}
                own={listType === "yours"}
                deleting={deletingId === deck.id}
                setDecks={setDecks}
                onDel={onDelDeck}
              />
            ))}
          </Stack>
        )}

        {!loading && !loadFailed && pageCount > 1 && (
          <Box sx={{ display: "flex", justifyContent: "center", pt: 1 }}>
            <PageNav page={page} maxPage={pageCount} onNav={onPageNav} />
          </Box>
        )}
      </Stack>
    </Paper>
  );
}

function WordDeckRow(props) {
  const { deck, own, deleting } = props;
  const user = useContext(UserContext);
  const siteInfo = useContext(SiteInfoContext);
  const navigate = useNavigate();
  const [redirect, setRedirect] = useState(false);
  const filterDetails = React.useCallback(
    (data) => {
      data.description = filterProfanity(data.description, user.settings);
      if (Array.isArray(data.words)) {
        data.words = data.words.map((word) => filterProfanity(word, user.settings));
      }
    },
    [user.settings]
  );
  const popoverProps = usePopover({
    path: `/api/wordDeck/${deck.id}`,
    type: "wordDeck",
    postprocessData: filterDetails,
  });

  const wordPreview = (deck.wordPreview || deck.words || [])
    .slice(0, 5)
    .map((word) => filterProfanity(word, user.settings));
  const wordCount =
    deck.wordCount != null ? deck.wordCount : (deck.words || []).length;
  const previewText = wordPreview.join(", ");
  const displayName = filterProfanity(deck.name || "", user.settings);
  const canEdit = own && !deck.isDefault;

  if (redirect) return <Navigate to={redirect} />;

  function onVote({ id, vote }) {
    props.setDecks((current) =>
      current.map((entry) =>
        entry.id === id
          ? {
              ...entry,
              vote,
              voteCount: (entry.voteCount ?? 0) + vote - (entry.vote ?? 0),
            }
          : entry
      )
    );
  }

  function onHost() {
    localStorage.setItem("hostOptions.wordDeck", deck.id);
    setRedirect(`/play/host?wordDeck=${deck.id}`);
  }

  function onCopy() {
    navigator.clipboard.writeText(deck.id);
    siteInfo.showAlert("Copied deck ID to clipboard", "success");
  }

  return (
    <Box data-deck-id={deck.id} sx={{ py: 1.5 }}>
      <Stack
        direction={{ xs: "column", sm: "row" }}
        spacing={1.5}
        sx={{
          alignItems: { xs: "stretch", sm: "center" },
          justifyContent: "space-between",
        }}
      >
        <Stack
          direction="row"
          spacing={1}
          sx={{ alignItems: "center", minWidth: 0, flex: 1 }}
        >
          {user.loggedIn && (
            <VoteWidget
              item={deck}
              itemType="wordDeck"
              setItemHolder={onVote}
            />
          )}
          <InfoPopover
            {...popoverProps}
            title={displayName}
            anchorOrigin={{ vertical: "bottom", horizontal: "left" }}
            transformOrigin={{ vertical: "top", horizontal: "left" }}
          />
          <Stack
            direction="row"
            spacing={1.5}
            sx={{ alignItems: "center", minWidth: 0, flex: 1 }}
          >
            <DeckCover
              coverPhoto={deck.coverPhoto}
              cacheVal={siteInfo.cacheVal}
              words={wordPreview}
            />
            <Box sx={{ minWidth: 0, flex: 1 }}>
              <Box
                component="button"
                type="button"
                {...popoverProps.interactiveProps}
                aria-label={`View deck ${displayName}`}
                sx={{
                  display: "inline",
                  m: 0,
                  p: 0,
                  border: 0,
                  bgcolor: "transparent",
                  color: "inherit",
                  font: "inherit",
                  textAlign: "left",
                  overflowWrap: "anywhere",
                  cursor: "pointer",
                  "&:hover": { textDecoration: "underline" },
                }}
              >
                <Typography
                  component="span"
                  variant="subtitle1"
                  sx={{
                    fontWeight: 700,
                    lineHeight: 1.35,
                    overflowWrap: "anywhere",
                  }}
                >
                  {displayName}
                </Typography>
              </Box>
              {deck.description && (
                <Typography
                  variant="body2"
                  color="text.secondary"
                  sx={{
                    fontStyle: "italic",
                    display: "-webkit-box",
                    WebkitLineClamp: 2,
                    WebkitBoxOrient: "vertical",
                    overflow: "hidden",
                  }}
                >
                  {filterProfanity(deck.description, user.settings)}
                </Typography>
              )}
              <Stack
                direction="row"
                spacing={1}
                useFlexGap
                sx={{ alignItems: "center", flexWrap: "wrap", mt: 0.5 }}
              >
                <Typography
                  variant="body2"
                  color="text.secondary"
                  sx={{
                    minWidth: 0,
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                  }}
                  title={previewText}
                >
                  {previewText || "No word preview"}
                </Typography>
                <Chip
                  size="small"
                  variant="outlined"
                  label={`${wordCount} ${wordCount === 1 ? "word" : "words"}`}
                />
                {deck.isDefault && <Chip size="small" label="Built-in" />}
              </Stack>
            </Box>
          </Stack>
        </Stack>

        {user.loggedIn && (
          <Stack
            direction="row"
            spacing={1}
            sx={{
              alignItems: "center",
              flexWrap: "wrap",
              flexShrink: 0,
              justifyContent: { xs: "flex-start", sm: "flex-end" },
              pl: { xs: 0, sm: 1 },
            }}
          >
            <Button
              variant="contained"
              size="small"
              startIcon={<UiIcon name="play" size={16} />}
              onClick={onHost}
            >
              Host
            </Button>
            {canEdit && (
              <Button
                variant="outlined"
                size="small"
                startIcon={<UiIcon name="pencil" size={16} />}
                onClick={() => navigate(`/play/createWordDeck?edit=${deck.id}`)}
              >
                Edit
              </Button>
            )}
            <Tooltip title="Copy deck ID">
              <IconButton
                size="small"
                aria-label="Copy deck ID"
                onClick={onCopy}
              >
                <UiIcon name="copy" size={18} />
              </IconButton>
            </Tooltip>
            {canEdit && (
              <Tooltip title="Delete deck">
                <span>
                  <IconButton
                    size="small"
                    color="error"
                    aria-label="Delete deck"
                    disabled={deleting}
                    onClick={() => props.onDel(deck)}
                  >
                    <UiIcon name="trash" size={18} />
                  </IconButton>
                </span>
              </Tooltip>
            )}
          </Stack>
        )}
      </Stack>
    </Box>
  );
}
