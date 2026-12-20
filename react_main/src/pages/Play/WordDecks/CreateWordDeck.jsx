import React, { useContext, useEffect, useMemo, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { useViewNavigate as useNavigate } from "hooks/useViewActivity";
import axios from "axios";
import {
  Alert,
  Box,
  Button,
  Divider,
  Paper,
  Stack,
  TextField,
  Typography,
} from "@mui/material";

import { SiteInfoContext } from "../../../Contexts";
import { useErrorAlert } from "../../../components/Alerts";
import { Loading } from "components/Loading";
import DeckCoverUpload from "components/DeckCoverUpload";
import UiIcon from "components/ui/UiIcon";
import "css/deck.css";

const MAX_NAME_LENGTH = 25;
const MAX_DESCRIPTION_LENGTH = 120;
const MAX_WORD_DECK_SIZE = 500;
const MIN_WORD_DECK_SIZE = 20;
const MAX_WORD_LENGTH = 30;
const WORD_PATTERN = /^[a-z][a-z-]{1,29}$/;

export default function CreateWordDeck() {
  const location = useLocation();
  const navigate = useNavigate();
  const params = new URLSearchParams(location.search);
  const editId = params.get("edit");

  const siteInfo = useContext(SiteInfoContext);
  const errorAlert = useErrorAlert();

  const [deckName, setDeckName] = useState("");
  const [deckDescription, setDeckDescription] = useState("");
  const [wordsText, setWordsText] = useState("");
  const [editing, setEditing] = useState(false);
  const [isDefault, setIsDefault] = useState(false);
  const [loaded, setLoaded] = useState(!editId);
  const [loadFailed, setLoadFailed] = useState(false);
  const [slots, setSlots] = useState({ owned: 0, purchased: 0 });
  const [coverPhoto, setCoverPhoto] = useState("");
  const [coverFile, setCoverFile] = useState(null);
  const [coverPreview, setCoverPreview] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => () => {
    if (coverPreview) URL.revokeObjectURL(coverPreview);
  }, [coverPreview]);

  useEffect(() => {
    document.title = "Create Word Deck | UltiMafia";
  }, []);

  useEffect(() => {
    axios
      .get("/api/wordDeck/slots/info")
      .then((res) => setSlots(res.data))
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!editId) {
      setEditing(false);
      setLoadFailed(false);
      setLoaded(true);
      return;
    }
    let active = true;
    setEditing(true);
    setLoaded(false);
    setLoadFailed(false);
    axios
      .get(`/api/wordDeck/${encodeURIComponent(editId)}`)
      .then((res) => {
        if (!active) return;
        const deck = res.data;
        setDeckName(deck.name || "");
        setDeckDescription(deck.description || "");
        setCoverPhoto(deck.coverPhoto || "");
        setIsDefault(!!deck.isDefault);
        const words = Array.isArray(deck.words) ? deck.words : [];
        setWordsText(words.join("\n"));
        setLoaded(true);
      })
      .catch((err) => {
        if (!active) return;
        setLoadFailed(true);
        setLoaded(true);
        errorAlert(err);
      });
    return () => {
      active = false;
    };
  }, [editId]);

  const parsed = useMemo(() => {
    const rawLines = wordsText.split(/\r?\n/);
    const cleaned = [];
    const errors = [];

    rawLines.forEach((raw, idx) => {
      const trimmed = raw.trim();
      if (!trimmed) return;
      const lower = trimmed.toLowerCase();
      const lineNum = idx + 1;

      if (lower.length > MAX_WORD_LENGTH) {
        errors.push({
          line: lineNum,
          word: trimmed,
          reason: `too long (max ${MAX_WORD_LENGTH} chars)`,
        });
        return;
      }

      if (!WORD_PATTERN.test(lower)) {
        let reason = "invalid characters";
        if (/\s/.test(trimmed)) reason = "no spaces allowed";
        else if (!/^[a-z]/.test(lower)) reason = "must start with a letter";
        else if (/[^a-z-]/.test(lower)) reason = "letters and hyphens only";
        errors.push({ line: lineNum, word: trimmed, reason });
        return;
      }

      cleaned.push(lower);
    });

    return { cleaned, errors };
  }, [wordsText]);

  const wordCount = parsed.cleaned.length;
  const tooFew = wordCount < MIN_WORD_DECK_SIZE;
  const tooMany = wordCount > MAX_WORD_DECK_SIZE;
  const hasErrors = parsed.errors.length > 0;
  const atLimit = slots.owned >= slots.purchased;
  const showSlotWarning = !editId && atLimit;

  function onCoverSelect(event) {
    const file = event.target.files && event.target.files[0];
    if (!file) return;
    setCoverFile(file);
    setCoverPreview(URL.createObjectURL(file));
  }

  function onCoverRemove() {
    setCoverFile(null);
    setCoverPreview("");
    if (!editing || !editId) {
      setCoverPhoto("");
      return;
    }
    const formData = new FormData();
    formData.append("deckId", editId);
    axios
      .post("/api/wordDeck/coverPhoto", formData, {
        headers: { "Content-Type": "multipart/form-data" },
      })
      .then(() => {
        setCoverPhoto("");
        siteInfo.clearCache();
      })
      .catch(errorAlert);
  }

  function uploadCoverPhoto(deckId) {
    if (!coverFile || !deckId) return Promise.resolve();
    const formData = new FormData();
    formData.append("deckId", deckId);
    formData.append("coverPhoto", coverFile);
    return axios
      .post("/api/wordDeck/coverPhoto", formData, {
        headers: { "Content-Type": "multipart/form-data" },
      })
      .then((res) => {
        setCoverPhoto(res.data.coverPhoto || "");
        setCoverFile(null);
        siteInfo.clearCache();
      })
      .catch((e) => {
        if (e.response == null || e.response.status === 413)
          throw new Error(
            "Deck saved, but the cover photo could not be uploaded. It must be less than 2 MB."
          );
        throw e;
      });
  }

  function onSubmit(event) {
    event.preventDefault();
    if (isDefault || submitting) return;

    if (!deckName.trim()) {
      errorAlert("Deck name is required.");
      return;
    }
    if (hasErrors) {
      errorAlert("Please fix the invalid words before saving.");
      return;
    }
    if (tooFew) {
      errorAlert(`A word deck needs at least ${MIN_WORD_DECK_SIZE} words.`);
      return;
    }
    if (tooMany) {
      errorAlert(`A word deck can have at most ${MAX_WORD_DECK_SIZE} words.`);
      return;
    }

    setSubmitting(true);
    axios
      .post("/api/wordDeck/create", {
        editing,
        id: editId || undefined,
        name: deckName.trim(),
        description: deckDescription.trim(),
        words: parsed.cleaned,
      })
      .then(async (res) => {
        const newId = (res.data && res.data.id) || editId;
        if (!editId && newId && coverFile)
          navigate({ search: `?edit=${encodeURIComponent(newId)}` }, { replace: true });
        await uploadCoverPhoto(newId);
        siteInfo.showAlert(
          `${editing ? "Edited" : "Created"} word deck '${deckName.trim()}'`,
          "success"
        );
        navigate("/play/wordDecks");
      })
      .catch((err) => {
        setSubmitting(false);
        errorAlert(err);
      });
  }

  const inputsDisabled = isDefault;
  const wordCountInvalid = hasErrors || tooMany || (tooFew && wordCount > 0);

  if (!loaded) {
    return (
      <Box sx={{ maxWidth: 960, mx: "auto" }}>
        <Loading small />
      </Box>
    );
  }

  return (
    <Box sx={{ maxWidth: 960, mx: "auto" }}>
      <Paper sx={{ p: { xs: 2, sm: 3 } }}>
        <Stack spacing={2.5}>
          <Stack
            direction={{ xs: "column", sm: "row" }}
            spacing={1.5}
            sx={{
              justifyContent: "space-between",
              alignItems: { xs: "flex-start", sm: "flex-start" },
            }}
          >
            <Box>
              <Typography variant="h2" gutterBottom>
                {editing ? "Edit word deck" : "Create word deck"}
              </Typography>
              <Typography variant="body2" color="text.secondary">
                Add a cover, name and word list. Enter one word per line.
              </Typography>
            </Box>
            {!editId && (
              <Stack
                spacing={1}
                sx={{ alignItems: { xs: "flex-start", sm: "flex-end" } }}
              >
                <Typography variant="body2" color="text.secondary">
                  Decks created: {slots.owned}/{slots.purchased}
                </Typography>
                {atLimit && (
                  <Button
                    component={Link}
                    to="/user/shop?buy=wordDeck"
                    variant="outlined"
                    size="small"
                  >
                    Buy more slots
                  </Button>
                )}
              </Stack>
            )}
          </Stack>

          {loadFailed && (
            <Alert severity="error">Could not load this deck.</Alert>
          )}
          {isDefault && (
            <Alert severity="info">
              This is a built-in deck and can&apos;t be edited.
            </Alert>
          )}
          {showSlotWarning && (
            <Alert
              severity="warning"
              action={
                <Button
                  component={Link}
                  to="/user/shop?buy=wordDeck"
                  color="inherit"
                  size="small"
                >
                  Open shop
                </Button>
              }
            >
              You need more word deck slots before creating a deck.
            </Alert>
          )}

          <form onSubmit={onSubmit}>
            <Stack spacing={3}>
              <DeckCoverUpload
                coverPhoto={coverPhoto}
                preview={coverPreview}
                cacheVal={siteInfo.cacheVal}
                onSelect={onCoverSelect}
                onRemove={onCoverRemove}
                disabled={inputsDisabled}
              />

              <Divider flexItem />

              <Box
                sx={{
                  display: "grid",
                  gridTemplateColumns: {
                    xs: "minmax(0, 1fr)",
                    md: "minmax(0, 1fr) minmax(0, 1.5fr)",
                  },
                  gap: 2,
                }}
              >
                <TextField
                  id="deck-name-input"
                  label="Deck name"
                  value={deckName}
                  onChange={(event) => setDeckName(event.target.value)}
                  placeholder="Enter deck name"
                  inputProps={{ maxLength: MAX_NAME_LENGTH }}
                  helperText={`${deckName.length}/${MAX_NAME_LENGTH} characters`}
                  disabled={inputsDisabled}
                />
                <TextField
                  id="deck-description-input"
                  label="Description (optional)"
                  value={deckDescription}
                  onChange={(event) => setDeckDescription(event.target.value)}
                  placeholder="What's in this deck?"
                  inputProps={{ maxLength: MAX_DESCRIPTION_LENGTH }}
                  helperText={`${deckDescription.length}/${MAX_DESCRIPTION_LENGTH} characters`}
                  disabled={inputsDisabled}
                />
              </Box>

              <Divider flexItem />

              <Stack spacing={1}>
                <Stack
                  direction="row"
                  spacing={1}
                  sx={{
                    justifyContent: "space-between",
                    alignItems: "baseline",
                    flexWrap: "wrap",
                  }}
                >
                  <Typography variant="overline" color="text.secondary">
                    Words (one per line)
                  </Typography>
                  <Typography
                    variant="body2"
                    color={wordCountInvalid ? "error.main" : "text.secondary"}
                    sx={{ fontWeight: 600 }}
                  >
                    {wordCount} / {MAX_WORD_DECK_SIZE} words
                    {tooFew &&
                      ` · at least ${MIN_WORD_DECK_SIZE} required`}
                  </Typography>
                </Stack>
                <TextField
                  id="deck-words-input"
                  multiline
                  minRows={12}
                  maxRows={24}
                  fullWidth
                  value={wordsText}
                  onChange={(event) => setWordsText(event.target.value)}
                  placeholder={
                    "apple\nbanana\ncherry\n\nOne word per line. Lowercase letters and hyphens only."
                  }
                  disabled={inputsDisabled}
                  inputProps={{
                    "aria-label": "Words, one per line",
                    spellCheck: false,
                    style: { fontFamily: "monospace" },
                  }}
                  error={wordCountInvalid}
                  helperText={
                    tooMany
                      ? `Too many words (max ${MAX_WORD_DECK_SIZE}).`
                      : tooFew && wordCount > 0
                      ? `Add at least ${MIN_WORD_DECK_SIZE - wordCount} more ${
                          MIN_WORD_DECK_SIZE - wordCount === 1 ? "word" : "words"
                        }.`
                      : "Lowercase letters and hyphens only; 2 to 30 characters per word."
                  }
                />

                {hasErrors && (
                  <Alert severity="error">
                    <Box
                      component="ul"
                      sx={{
                        m: 0,
                        pl: 2.5,
                        maxHeight: 160,
                        overflowY: "auto",
                        "& li": { overflowWrap: "anywhere" },
                      }}
                    >
                      {parsed.errors.slice(0, 50).map((err, i) => (
                        <li key={i}>
                          Line {err.line}: {err.word} ({err.reason})
                        </li>
                      ))}
                      {parsed.errors.length > 50 && (
                        <li>and {parsed.errors.length - 50} more</li>
                      )}
                    </Box>
                  </Alert>
                )}
              </Stack>

              <Divider flexItem />

              <Stack direction="row" spacing={1.5} sx={{ flexWrap: "wrap" }}>
                <Button
                  type="submit"
                  variant="contained"
                  startIcon={<UiIcon name="check" size={18} />}
                  disabled={
                    inputsDisabled ||
                    submitting ||
                    hasErrors ||
                    tooFew ||
                    tooMany ||
                    !deckName.trim() ||
                    (!editing && atLimit) ||
                    !loaded
                  }
                >
                  {submitting
                    ? "Saving..."
                    : editing
                    ? "Save changes"
                    : "Create word deck"}
                </Button>
                <Button component={Link} to="/play/wordDecks" variant="text">
                  Cancel
                </Button>
              </Stack>
            </Stack>
          </form>
        </Stack>
      </Paper>
    </Box>
  );
}
