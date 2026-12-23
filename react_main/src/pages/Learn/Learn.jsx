import React, { useState, useEffect } from "react";
import { Route, Routes, useLocation } from "react-router-dom";
import { ViewNavigate as Navigate } from "hooks/useViewActivity";

import Setups from "./Setup/SetupPage";
import RolePage from "./role/RolePage";
import Games from "./Games";
import LearnGlossary from "./LearnGlossary";

import "css/play.css";

import { Box, Card, Link, AppBar, Toolbar } from "@mui/material";
import { useTheme } from "@mui/material/styles";

export default function Learn(props) {
  const theme = useTheme();
  const location = useLocation();
  let setupView = location.pathname.startsWith("/learn/setup");

  return (
    <>
      <Box sx={{ flexGrow: 1 }}>
        <Card sx={{ padding: theme.spacing(3), textAlign: "justify" }}>
          <Routes>
            <Route path="games" element={<Games />} />
            <Route path="setup/:setupId" element={<Setups />} />
            <Route path="role/:RoleName" element={<RolePage />} />
            <Route path="glossary" element={<LearnGlossary />} />
            {/* Old glossary address, kept for existing links and bookmarks. */}
            <Route path="terminology" element={<Navigate to="glossary" replace />} />
            <Route path="*" element={<Navigate to="games" />} />
          </Routes>
        </Card>
      </Box>
    </>
  );
}
