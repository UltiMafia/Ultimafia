import React, { useState, useEffect, useContext } from "react";
import axios from "axios";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  Typography,
  Stack,
  TextField,
  Box,
  Button,
  IconButton,
} from "@mui/material";

import { useErrorAlert } from "components/Alerts";
import { COMPETITIVE_FORTUNE_REQUIREMENT_URL } from "Constants";
import { SiteInfoContext } from "Contexts";
import { Loading } from "components/Loading";
import Setup from "components/Setup";

import { COMMAND_COLOR } from "./commands";

function FortuneRequirementControl() {
  const [setting, setSetting] = useState(null);
  const [draft, setDraft] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const errorAlert = useErrorAlert();
  const siteInfo = useContext(SiteInfoContext);

  useEffect(() => {
    let cancelled = false;
    axios
      .get(COMPETITIVE_FORTUNE_REQUIREMENT_URL)
      .then(({ data }) => {
        if (cancelled) return;
        setSetting(data);
        setDraft(String(data.requirement));
      })
      .catch((error) => {
        if (!cancelled) {
          errorAlert(error.response?.data || "Could not load the fortune requirement.");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [errorAlert]);

  if (loading) return <Loading />;
  if (!setting) {
    return <Typography>Fortune requirement unavailable.</Typography>;
  }

  const requirement = Number(draft);
  const valid =
    draft.trim() !== "" &&
    Number.isInteger(requirement) &&
    requirement >= 0 &&
    requirement <= setting.maxRequirement;
  const canSave = valid && !saving && requirement !== setting.requirement;

  const handleSave = async (e) => {
    e.preventDefault();
    if (!canSave) return;
    setSaving(true);
    try {
      const { data } = await axios.post(COMPETITIVE_FORTUNE_REQUIREMENT_URL, {
        requirement,
      });
      setSetting({ ...setting, requirement: data.requirement });
      setDraft(String(data.requirement));
      siteInfo.showAlert("Fortune requirement saved.", "success");
    } catch (error) {
      errorAlert(error.response?.data || "Could not save the fortune requirement.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Box
      component="form"
      onSubmit={handleSave}
      sx={{ border: "1px solid var(--scheme-color-border)", p: 2 }}
    >
      <Stack spacing={1}>
        <Typography variant="h6">Competitive fortune requirement</Typography>
        <Typography>
          Current: {setting.requirement === 0
            ? "Disabled"
            : `${setting.requirement.toLocaleString()} fortune`}
        </Typography>
        <Stack direction="row" spacing={1} alignItems="flex-start">
          <TextField
            label="Minimum fortune"
            type="number"
            size="small"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            disabled={saving}
            slotProps={{
              htmlInput: { min: 0, max: setting.maxRequirement, step: 1 },
            }}
            helperText={`0 disables the gate. Maximum: ${setting.maxRequirement.toLocaleString()}.`}
          />
          <Button type="submit" variant="contained" disabled={!canSave}>
            {saving ? "Saving..." : "Save"}
          </Button>
        </Stack>
        <Typography variant="body2" color="text.secondary">
          Changes can take up to 30 seconds to reach the game server.
        </Typography>
      </Stack>
    </Box>
  );
}

export default function CompetitiveManagement() {
  const [seasonData, setSeasonData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [addSetupDialogOpen, setAddSetupDialogOpen] = useState(false);
  const [addSetupRoundIndex, setAddSetupRoundIndex] = useState(null);
  const [setupIdToAdd, setSetupIdToAdd] = useState("");
  const [addingSetup, setAddingSetup] = useState(false);
  const errorAlert = useErrorAlert();
  const siteInfo = useContext(SiteInfoContext);

  useEffect(() => {
    setLoading(true);
    let cancelled = false;

    axios
      .get("/api/competitive/current")
      .then((response) => {
        if (cancelled) return;

        if (
          response.data &&
          response.data.setups &&
          response.data.setupOrder
        ) {
          if (
            !Array.isArray(response.data.setups) ||
            response.data.setups.length === 0
          ) {
            errorAlert("Season has no setups configured.");
            setLoading(false);
            return;
          }
          setSeasonData(response.data);
          setLoading(false);
        } else {
          errorAlert("Invalid season data received.");
          setLoading(false);
        }
      })
      .catch((error) => {
        if (cancelled) return;

        const errorMessage =
          error.response?.data ||
          error.message ||
          "Failed to load current season data.";
        errorAlert(
          typeof errorMessage === "string"
            ? errorMessage
            : "Failed to load current season data."
        );
        setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  const moveSetup = (roundIndex, setupIndex, direction) => {
    if (!seasonData) return;

    const newSetupOrder = seasonData.setupOrder.map((round) => [...round]);
    const setupNumber = newSetupOrder[roundIndex][setupIndex];

    if (direction === "up") {
      if (roundIndex > 0) {
        newSetupOrder[roundIndex].splice(setupIndex, 1);
        newSetupOrder[roundIndex - 1].push(setupNumber);
        setSeasonData({ ...seasonData, setupOrder: newSetupOrder });
      }
    } else if (direction === "down") {
      if (roundIndex < newSetupOrder.length - 1) {
        newSetupOrder[roundIndex].splice(setupIndex, 1);
        newSetupOrder[roundIndex + 1].push(setupNumber);
        setSeasonData({ ...seasonData, setupOrder: newSetupOrder });
      }
    }
  };

  const handleSave = () => {
    if (!seasonData) return;

    setSaving(true);

    axios
      .post("/api/competitive/updateSetupOrder", {
        setupOrder: seasonData.setupOrder,
      })
      .then(() => {
        siteInfo.showAlert("Changes saved successfully.", "success");
        setSaving(false);
      })
      .catch((error) => {
        errorAlert(error.response?.data || "Failed to save changes.");
        setSaving(false);
      });
  };

  const handleRemoveSetup = (roundIndex, setupIndex) => {
    if (!seasonData) return;

    const newSetupOrder = seasonData.setupOrder.map((round) => [...round]);
    newSetupOrder[roundIndex].splice(setupIndex, 1);
    setSeasonData({ ...seasonData, setupOrder: newSetupOrder });
  };

  const handleAddSetup = (roundIndex) => {
    setAddSetupRoundIndex(roundIndex);
    setSetupIdToAdd("");
    setAddSetupDialogOpen(true);
  };

  const handleConfirmAddSetup = () => {
    if (!seasonData || !setupIdToAdd.trim()) return;

    setAddingSetup(true);
    axios
      .post("/api/competitive/addSetup", {
        setupId: setupIdToAdd.trim(),
        roundIndex: addSetupRoundIndex,
      })
      .then(() => {
        axios
          .get("/api/competitive/current")
          .then((response) => {
            if (
              response.data &&
              response.data.setups &&
              response.data.setupOrder
            ) {
              setSeasonData(response.data);
              setAddSetupDialogOpen(false);
              setSetupIdToAdd("");
              setAddingSetup(false);
              siteInfo.showAlert("Setup added successfully.", "success");
            } else {
              errorAlert("Failed to reload season data.");
              setAddingSetup(false);
            }
          })
          .catch(() => {
            errorAlert("Failed to reload season data.");
            setAddingSetup(false);
          });
      })
      .catch((error) => {
        const errorMessage =
          error.response?.data || error.message || "Failed to add setup.";
        errorAlert(
          typeof errorMessage === "string" ? errorMessage : "Failed to add setup."
        );
        setAddingSetup(false);
      });
  };

  return (
    <Box sx={{ px: 2, py: 2 }}>
      <Typography variant="h3" sx={{ mb: 2 }}>
        Competitive Management
      </Typography>

      <Stack direction="column" spacing={2}>
        <FortuneRequirementControl />
        <Typography
          sx={{
            fontFamily: "RobotoMono",
            fontSize: "18px",
            backgroundColor: COMMAND_COLOR,
            textAlign: "center",
            px: 2,
            py: 1,
          }}
        >
          {"Manage Competitive Season "}
          {seasonData ? `#${seasonData.seasonNumber}` : ""}
          {" Setups "}
        </Typography>

        {loading ? (
          <Loading />
        ) : seasonData ? (
          <>
            <Box
              sx={{
                border: "1px solid var(--scheme-color-border)",
                p: 2,
              }}
            >
              <Stack direction="column" spacing={2}>
                {seasonData.setupOrder && seasonData.setupOrder.length > 0 ? (
                  seasonData.setupOrder.map((roundSetups, roundIndex) => (
                    <Box
                      key={roundIndex}
                      sx={{
                        border: "1px solid var(--scheme-color-border)",
                        borderRadius: 1,
                        p: 2,
                      }}
                    >
                      <Stack
                        direction="row"
                        alignItems="center"
                        spacing={1}
                        sx={{ mb: 1 }}
                      >
                        <Typography
                          variant="h6"
                          sx={{ fontFamily: "RobotoMono", flex: 1 }}
                        >
                          Round {roundIndex + 1}
                        </Typography>
                        <IconButton
                          size="small"
                          onClick={() => handleAddSetup(roundIndex)}
                          sx={{ color: "primary.main" }}
                          title="Add setup to this round"
                        >
                          <i className="fas fa-plus" />
                        </IconButton>
                      </Stack>
                      <Stack direction="column" spacing={1}>
                        {roundSetups && roundSetups.length > 0 ? (
                          roundSetups.map((setupNumber, setupIndex) => {
                            const setup =
                              seasonData.setups &&
                              seasonData.setups[setupNumber];
                            if (!setup) {
                              return (
                                <Typography
                                  key={`${roundIndex}-${setupIndex}`}
                                  color="error"
                                >
                                  Setup {setupNumber} not found (index out of
                                  bounds)
                                </Typography>
                              );
                            }
                            if (!setup.id) {
                              return (
                                <Typography
                                  key={`${roundIndex}-${setupIndex}`}
                                  color="error"
                                >
                                  Setup at index {setupNumber} is missing id
                                  field
                                </Typography>
                              );
                            }
                            return (
                              <Box
                                key={setup.id || `${roundIndex}-${setupIndex}`}
                                sx={{
                                  display: "flex",
                                  alignItems: "center",
                                  gap: 1,
                                  p: 1,
                                  backgroundColor: "var(--scheme-color)",
                                  borderRadius: 1,
                                }}
                              >
                                <Stack direction="column" spacing={0.5}>
                                  <IconButton
                                    size="small"
                                    onClick={() =>
                                      moveSetup(roundIndex, setupIndex, "up")
                                    }
                                    disabled={roundIndex === 0}
                                    sx={{
                                      width: "24px",
                                      height: "24px",
                                      fontSize: "16px",
                                    }}
                                  >
                                    ↑
                                  </IconButton>
                                  <IconButton
                                    size="small"
                                    onClick={() =>
                                      moveSetup(
                                        roundIndex,
                                        setupIndex,
                                        "down"
                                      )
                                    }
                                    disabled={
                                      roundIndex ===
                                      seasonData.setupOrder.length - 1
                                    }
                                    sx={{
                                      width: "24px",
                                      height: "24px",
                                      fontSize: "16px",
                                    }}
                                  >
                                    ↓
                                  </IconButton>
                                </Stack>
                                <Box sx={{ flex: 1 }}>
                                  {setup.id ? (
                                    <Setup setup={setup} />
                                  ) : (
                                    <Typography color="error">
                                      Setup missing id:{" "}
                                      {JSON.stringify(setup)}
                                    </Typography>
                                  )}
                                </Box>
                                <IconButton
                                  size="small"
                                  onClick={() =>
                                    handleRemoveSetup(roundIndex, setupIndex)
                                  }
                                  sx={{ color: "error.main" }}
                                  title="Remove setup from this round"
                                >
                                  <i className="fas fa-times" />
                                </IconButton>
                              </Box>
                            );
                          })
                        ) : (
                          <Typography color="text.secondary">
                            No setups in this round
                          </Typography>
                        )}
                      </Stack>
                    </Box>
                  ))
                ) : (
                  <Typography color="text.secondary">
                    No rounds configured
                  </Typography>
                )}
              </Stack>
            </Box>
            <Stack direction="row" justifyContent="flex-end" spacing={1}>
              <Button
                onClick={handleSave}
                disabled={saving}
                variant="contained"
              >
                {saving ? "Saving..." : "Save Changes"}
              </Button>
            </Stack>
          </>
        ) : null}
      </Stack>

      <Dialog
        open={addSetupDialogOpen}
        onClose={() => setAddSetupDialogOpen(false)}
      >
        <DialogTitle>
          Add Setup to Round{" "}
          {addSetupRoundIndex !== null ? addSetupRoundIndex + 1 : ""}
        </DialogTitle>
        <DialogContent>
          <Stack direction="column" spacing={2} sx={{ mt: 1 }}>
            <TextField
              label="Setup ID"
              value={setupIdToAdd}
              onChange={(e) => setSetupIdToAdd(e.target.value)}
              placeholder="Enter competitive setup ID"
              fullWidth
              disabled={addingSetup}
              onKeyPress={(e) => {
                if (
                  e.key === "Enter" &&
                  !addingSetup &&
                  setupIdToAdd.trim()
                ) {
                  handleConfirmAddSetup();
                }
              }}
            />
            <Stack direction="row" justifyContent="flex-end" spacing={1}>
              <Button
                onClick={() => setAddSetupDialogOpen(false)}
                disabled={addingSetup}
              >
                Cancel
              </Button>
              <Button
                onClick={handleConfirmAddSetup}
                disabled={addingSetup || !setupIdToAdd.trim()}
                variant="contained"
              >
                {addingSetup ? "Adding..." : "Add Setup"}
              </Button>
            </Stack>
          </Stack>
        </DialogContent>
      </Dialog>
    </Box>
  );
}
