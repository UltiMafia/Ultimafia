import React from "react";
import { Route, Routes } from "react-router-dom";
import { ViewNavigate as Navigate } from "hooks/useViewActivity";
import { Box, Card } from "@mui/material";

import Donors from "./Donors";
import Contributors from "./Contributors";
import Competitive from "./Competitive";
import CompetitiveFaq from "./CompetitiveFaq";
import HallOfFame from "./HallOfFame";
import StockMarket from "./StockMarket";

export default function Fame() {
  return (
    <Box sx={{ width: "100%", minWidth: 0, flexGrow: 1 }}>
      <Card sx={{ p: { xs: 1, sm: 2, md: 3 }, minWidth: 0 }}>
        <Routes>
          <Route path="competitive" element={<Competitive />} />
          <Route path="competitive/faq" element={<CompetitiveFaq />} />
          <Route path="hall-of-fame" element={<HallOfFame />} />
          <Route path="contributors" element={<Contributors />} />
          <Route path="donors" element={<Donors />} />
          <Route path="stocks" element={<StockMarket />} />
          <Route path="*" element={<Navigate to="competitive" />} />
        </Routes>
      </Card>
    </Box>
  );
}
