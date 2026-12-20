import React, { useContext, useEffect, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { useViewNavigate as useNavigate } from "hooks/useViewActivity";
import { useFieldArray, useForm } from "react-hook-form";
import axios from "axios";
import {
  Alert,
  Box,
  Button,
  Divider,
  IconButton,
  Paper,
  Stack,
  TextField,
  Tooltip,
  Typography,
} from "@mui/material";

import { SiteInfoContext } from "../../../Contexts";
import { useErrorAlert } from "../../../components/Alerts";
import { Loading } from "components/Loading";
import UiIcon from "components/ui/UiIcon";
import DeckCoverUpload from "components/DeckCoverUpload";
import "css/deck.css";

export default function CreateDecks() {
  const location = useLocation();
  const navigate = useNavigate();
  const params = new URLSearchParams(location.search);
  const editId = params.get("edit");
  const siteInfo = useContext(SiteInfoContext);
  const errorAlert = useErrorAlert();

  const { register, handleSubmit, setValue, control } = useForm({
    defaultValues: { cards: [] },
  });
  const { fields, append, remove } = useFieldArray({ name: "cards", control });

  const [deckName, setDeckName] = useState("");
  const [editing, setEditing] = useState(false);
  const [loaded, setLoaded] = useState(!editId);
  const [loadFailed, setLoadFailed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [selectedFiles, setSelectedFiles] = useState([]);
  const [slots, setSlots] = useState({ owned: 0, purchased: 0 });
  const [coverPhoto, setCoverPhoto] = useState("");
  const [coverFile, setCoverFile] = useState(null);
  const [coverPreview, setCoverPreview] = useState("");

  useEffect(() => () => {
    if (coverPreview) URL.revokeObjectURL(coverPreview);
  }, [coverPreview]);

  function setFile(index) {
    return (event) => {
      const next = selectedFiles.slice();
      next[index] = event.target.files;
      setSelectedFiles(next);
    };
  }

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
      .get(`/api/deck/${encodeURIComponent(editId)}`)
      .then((res) => {
        if (!active) return;
        const deck = res.data;
        setDeckName(deck.name || "");
        setCoverPhoto(deck.coverPhoto || "");
        const profiles = (deck.profiles || []).map((profile) => ({
          ...profile,
          image: profile.avatar,
          deckId: deck.id,
        }));
        setValue("cards", profiles, {
          shouldValidate: true,
          shouldDirty: true,
        });
        setLoaded(true);
      })
      .catch((error) => {
        if (!active) return;
        setLoadFailed(true);
        setLoaded(true);
        errorAlert(error);
      });
    return () => {
      active = false;
    };
  }, [editId]);

  useEffect(() => {
    document.title = "Create Anonymous Deck | UltiMafia";
  }, []);

  useEffect(() => {
    axios
      .get("/api/deck/slots/info")
      .then((res) => setSlots(res.data))
      .catch(() => {});
  }, []);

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
      .post("/api/deck/coverPhoto", formData, {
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
      .post("/api/deck/coverPhoto", formData, {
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

  function removeProfile(index) {
    remove(index);
    const next = selectedFiles.slice();
    next.splice(index, 1);
    setSelectedFiles(next);
  }

  function onFileUpload(profiles) {
    if (!profiles.length) return Promise.resolve();
    const formData = {};
    for (let i = 0; i < profiles.length; i++) {
      formData[`${i}`] = {
        name: profiles[i].name,
        color: profiles[i].color,
        deckId: profiles[i].deckId,
        avatar: profiles[i].image ? profiles[i].image[0] : null,
        id: profiles[i].id,
      };
    }
    return axios
      .post(`/api/deck/profiles/create`, formData, {
        headers: { "Content-Type": "multipart/form-data" },
      })
      .then(() => siteInfo.clearCache())
      .catch((e) => {
        if (e.response == null || e.response.status === 413)
          throw new Error("File too large, must be less than 1 MB.");
        throw e;
      });
  }

  function onCreateDeck(isEditing, data) {
    if (submitting) return;
    if (!deckName.trim()) {
      errorAlert("Deck name is required.");
      return;
    }
    setSubmitting(true);
    axios
      .post("/api/deck/create", {
        name: deckName,
        profiles: data.cards,
        editing: isEditing,
        id: editId,
      })
      .then(async (res) => {
        if (isEditing) {
          const profiles = data.cards.map((profile, i) => ({
            ...profile,
            deckId: editId,
            image: selectedFiles[i] || null,
          }));
          await onFileUpload(profiles);
          await uploadCoverPhoto(editId);
        } else {
          navigate({ search: `?edit=${res.data.id}` }, { replace: true });
          await uploadCoverPhoto(res.data.id);
          axios
            .get("/api/deck/slots/info")
            .then((res) => setSlots(res.data))
            .catch(() => {});
        }
        siteInfo.showAlert(
          `${isEditing ? "Edited" : "Created"} deck '${deckName}'`,
          "success"
        );
      })
      .catch(errorAlert)
      .finally(() => setSubmitting(false));
  }

  const atLimit = slots.owned >= slots.purchased;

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
          <Box>
            <Typography variant="h2" gutterBottom>
              {editing ? "Edit character deck" : "Create character deck"}
            </Typography>
            <Typography variant="body2" color="text.secondary">
              Give the deck a name and cover. After creating it, you can
              customize its character cards.
            </Typography>
          </Box>

          {loadFailed && (
            <Alert severity="error">Could not load this deck.</Alert>
          )}

          <form onSubmit={handleSubmit((data) => onCreateDeck(editing, data))}>
            <Stack
              spacing={3}
              divider={<Divider flexItem />}
              sx={{ "& > :last-child": { pb: 0 } }}
            >
              <DeckCoverUpload
                coverPhoto={coverPhoto}
                preview={coverPreview}
                cacheVal={siteInfo.cacheVal}
                onSelect={onCoverSelect}
                onRemove={onCoverRemove}
              />

              <Box
                sx={{
                  display: "grid",
                  gridTemplateColumns: { xs: "minmax(0, 1fr)", md: "minmax(0, 1fr) auto" },
                  gap: 2,
                  alignItems: "end",
                }}
              >
                <TextField
                  id="deck-name-input"
                  label="Deck name"
                  value={deckName}
                  onChange={(event) => setDeckName(event.target.value)}
                  placeholder="Enter deck name"
                  inputProps={{ maxLength: 25 }}
                  helperText={`${deckName.length}/25 characters`}
                />
                {!editId && (
                  <Stack
                    spacing={1}
                    sx={{
                      alignItems: { xs: "flex-start", md: "flex-end" },
                    }}
                  >
                    <Typography variant="body2" color="text.secondary">
                      Decks created: {slots.owned}/{slots.purchased}
                    </Typography>
                    {atLimit && (
                      <Button
                        component={Link}
                        to="/user/shop?buy=anonymousDeck"
                        variant="outlined"
                        size="small"
                      >
                        Buy more decks
                      </Button>
                    )}
                  </Stack>
                )}
              </Box>

              {editing && (
                <Stack spacing={1.5}>
                  <Box>
                    <Typography variant="overline" color="text.secondary">
                      Character cards
                    </Typography>
                    <Typography variant="body2" color="text.secondary">
                      Set each card&apos;s image, name and color.
                    </Typography>
                  </Box>

                  <Stack divider={<Divider flexItem />}>
                    {fields.map((profile, index) => {
                      const nameField = register(`cards.${index}.name`);
                      return (
                        <Box
                          key={profile.id || profile.key}
                          data-profile-index={index}
                          sx={{
                            display: "grid",
                            gridTemplateColumns: {
                              xs: "minmax(0, 1fr) auto",
                              sm: "32px 64px minmax(0, 1fr) 56px auto",
                            },
                            gap: { xs: 1.5, sm: 2 },
                            alignItems: "center",
                            py: 1.5,
                          }}
                        >
                          <Typography
                            variant="body2"
                            color="text.secondary"
                            sx={{
                              gridColumn: { xs: "1 / 2", sm: "auto" },
                              fontWeight: 600,
                            }}
                          >
                            #{index + 1}
                          </Typography>
                          <ImageUpload
                            indx={index}
                            selectedFile={selectedFiles[index]}
                            onSelectFile={setFile(index)}
                            existingAvatar={profile.avatar}
                            cacheVal={siteInfo.cacheVal}
                          />
                          <TextField
                            size="small"
                            inputRef={nameField.ref}
                            name={nameField.name}
                            onChange={nameField.onChange}
                            onBlur={nameField.onBlur}
                            defaultValue={profile.name}
                            placeholder="Name"
                            inputProps={{
                              maxLength: 20,
                              "aria-label": `Card ${index + 1} name`,
                            }}
                            sx={{
                              gridColumn: { xs: "1 / -1", sm: "auto" },
                              gridRow: { xs: 2, sm: "auto" },
                            }}
                          />
                          <Box
                            component="input"
                            type="color"
                            aria-label={`Card ${index + 1} color`}
                            {...register(`cards.${index}.color`)}
                            defaultValue={profile.color || "#ffffff"}
                            sx={{
                              width: 52,
                              height: 40,
                              p: 0.5,
                              border: 1,
                              borderColor: "divider",
                              borderRadius: 1,
                              bgcolor: "background.paper",
                              cursor: "pointer",
                            }}
                          />
                          <Tooltip title="Remove card">
                            <IconButton
                              type="button"
                              size="small"
                              color="error"
                              aria-label={`Remove card ${index + 1}`}
                              onClick={() => removeProfile(index)}
                              sx={{ justifySelf: { xs: "end", sm: "center" } }}
                            >
                              <UiIcon name="trash" size={18} />
                            </IconButton>
                          </Tooltip>
                        </Box>
                      );
                    })}
                  </Stack>

                  {fields.length < 50 && (
                    <Button
                      type="button"
                      variant="outlined"
                      startIcon={<UiIcon name="plus" size={18} />}
                      onClick={() =>
                        append({
                          name: `Profile ${fields.length + 1}`,
                          color: "#ffffff",
                        })
                      }
                      sx={{ alignSelf: "flex-start" }}
                    >
                      Add card
                    </Button>
                  )}
                </Stack>
              )}

              <Stack direction="row" spacing={1.5} sx={{ flexWrap: "wrap" }}>
                <Button
                  type="submit"
                  variant="contained"
                  disabled={submitting || !loaded}
                >
                  {submitting
                    ? "Saving..."
                    : editing
                    ? "Save changes"
                    : "Create deck"}
                </Button>
                <Button component={Link} to="/play/decks" variant="text">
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

export function ImageUpload({
  indx,
  selectedFile,
  onSelectFile,
  existingAvatar,
  cacheVal,
}) {
  const [preview, setPreview] = useState(null);
  const inputRef = useRef(null);

  useEffect(() => {
    const file = selectedFile && selectedFile[0];
    if (!file) {
      setPreview(null);
      return;
    }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [selectedFile]);

  const background = preview
    ? preview
    : existingAvatar
    ? `/uploads${existingAvatar}?t=${cacheVal}`
    : null;

  return (
    <Box>
      <Box
        component="button"
        type="button"
        aria-label={`Choose image for card ${indx + 1}`}
        onClick={() => inputRef.current?.click()}
        sx={{
          width: 64,
          height: 64,
          p: 0,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          borderRadius: "50%",
          border: 1,
          borderColor: "divider",
          bgcolor: "action.hover",
          color: "text.secondary",
          backgroundImage: background ? `url("${background}")` : undefined,
          backgroundSize: "cover",
          backgroundPosition: "center",
          cursor: "pointer",
          overflow: "hidden",
          "&:hover": { borderColor: "primary.main" },
        }}
      >
        {!background && <UiIcon name="image" size={24} />}
      </Box>
      <input
        ref={inputRef}
        className="hidden-upload"
        type="file"
        accept="image/*"
        onChange={onSelectFile}
      />
    </Box>
  );
}
