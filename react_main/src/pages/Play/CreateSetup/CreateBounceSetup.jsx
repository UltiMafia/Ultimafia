import React, { useContext, useEffect } from "react";
import { useLocation } from "react-router-dom";
import axios from "axios";

import CreateBrowser from "./CreateBrowser";
import { SiteInfoContext } from "../../../Contexts";
import { useForm } from "../../../components/Form";
import { useErrorAlert } from "../../../components/Alerts";
import { BOUNCE_MODES } from "shared/bounceMaps";

export default function CreateBounceSetup() {
  const gameType = "Bounce";
  const location = useLocation();
  const params = new URLSearchParams(location.search);
  const errorAlert = useErrorAlert();
  const [formFields, updateFormFields, resetFormFields] = useForm([
    {
      label: "Setup Name",
      ref: "name",
      type: "text",
    },
    {
      label: "Default Mode",
      ref: "mode",
      type: "select",
      value: "Classic",
      options: BOUNCE_MODES.map((mode) => ({ label: mode, value: mode })),
    },
    {
      label: "Rounds to Win",
      ref: "roundsToWin",
      type: "number",
      value: 3,
      min: 1,
      max: 20,
    },
    {
      label: "Round Time (seconds, 0 = no limit)",
      ref: "roundTime",
      type: "number",
      value: 0,
      min: 0,
      max: 900,
      step: 10,
    },
  ]);
  const formFieldValueMods = {};
  const siteInfo = useContext(SiteInfoContext);

  useEffect(() => {
    document.title = "Create Bounce Setup | UltiMafia";
  }, []);

  function onCreateSetup(roleData, editing, setRedirect, gameSettings) {
    const mode = formFields[1].value;
    const roundsToWin = Math.max(
      1,
      Math.min(20, Math.floor(Number(formFields[2].value) || 3))
    );
    const roundTime = Math.max(
      0,
      Math.min(900, Math.floor(Number(formFields[3].value) || 0))
    );

    axios
      .post("/api/setup/create", {
        gameType: gameType,
        roles: roleData.roles,
        gameSettings: { ...gameSettings, mode, roundsToWin, roundTime },
        name: formFields[0].value,
        startState: "Match",
        mode,
        roundsToWin,
        roundTime,
        whispers: false,
        leakPercentage: 100,
        noReveal: true,
        editing: editing,
        id: params.get("edit"),
      })
      .then((res) => {
        siteInfo.showAlert(
          `${editing ? "Edited" : "Created"} setup '${formFields[0].value}'`,
          "success"
        );
        setRedirect(res.data);
      })
      .catch(errorAlert);
  }

  return (
    <CreateBrowser
      gameType={gameType}
      formFields={formFields}
      updateFormFields={updateFormFields}
      resetFormFields={resetFormFields}
      closedField={{ value: false }}
      formFieldValueMods={formFieldValueMods}
      onCreateSetup={onCreateSetup}
      initialRoles={{ "Bouncer:": 2 }}
    />
  );
}
