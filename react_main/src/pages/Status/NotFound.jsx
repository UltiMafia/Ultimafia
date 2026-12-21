import React, { useEffect } from "react";
import { Button } from "@mui/material";
import { Link } from "react-router-dom";
import StatusPage from "components/StatusPage";

export default function NotFound() {
  useEffect(() => {
    document.title = "Page not found | UltiMafia";
  }, []);

  return (
    <StatusPage
      icon="question-circle"
      title="Page not found"
      message="The page you requested doesn't exist. It may have moved, or the link may be wrong."
      actions={
        <Button component={Link} to="/play">
          Browse lobbies
        </Button>
      }
    />
  );
}
