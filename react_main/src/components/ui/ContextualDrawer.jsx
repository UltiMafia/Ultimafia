import React, { useContext, useRef } from "react";
import {
  Button,
  Drawer,
  IconButton,
  Paper,
  Stack,
  SwipeableDrawer,
  Typography,
} from "@mui/material";
import { SiteSidebarContext } from "Contexts";
import { useIsPhoneDevice } from "hooks/useIsPhoneDevice";

export function ContextualDrawerTrigger({ label, open, onOpen, fill, children }) {
  const { pageOffset } = useContext(SiteSidebarContext);
  const triggerRef = useRef(null);

  return (
    <>
      <Paper
        aria-hidden="true"
        className="contextual-drawer-edge"
        elevation={0}
        onClick={() => {
          triggerRef.current?.focus();
          onOpen();
        }}
        sx={{
          position: "fixed",
          inset: `0 auto 0 ${pageOffset}`,
          width: 10,
          zIndex: (theme) => theme.zIndex.drawer - 1,
          bgcolor: "action.hover",
          cursor: "pointer",
          "&:hover": { bgcolor: "action.selected" },
        }}
      />
      <IconButton
        ref={triggerRef}
        aria-label={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        title={label}
        onClick={onOpen}
        sx={(theme) => {
          const backgroundColor = fill ?? (theme.vars ?? theme).palette.secondary.main;
          return {
            position: "fixed",
            top: "50%",
            left: `calc(${pageOffset} + 8px)`,
            transform: "translateY(-50%)",
            zIndex: theme.zIndex.drawer - 1,
            width: 44,
            height: 44,
            p: 0,
            backgroundColor,
            boxShadow: 2,
            "&:hover": { backgroundColor: `color-mix(in srgb, ${backgroundColor}, black 16%)` },
            "&.Mui-focusVisible": {
              outline: "2px solid",
              outlineColor: "text.primary",
              outlineOffset: 2,
            },
            "& img": { width: 24, height: 24, objectFit: "contain" },
          };
        }}
      >
        {children}
      </IconButton>
    </>
  );
}

export default function ContextualDrawer({
  title,
  open,
  onOpen,
  onClose,
  onExited,
  available = true,
  children,
}) {
  const { pageOffset } = useContext(SiteSidebarContext);
  const isPhone = useIsPhoneDevice();
  const backdropRef = useRef(null);
  const DrawerComponent = isPhone ? SwipeableDrawer : Drawer;

  return (
    <DrawerComponent
      anchor="left"
      open={open && available}
      onClose={onClose}
      {...(isPhone ? { onOpen, disableSwipeToOpen: available ? undefined : true } : {})}
      ModalProps={{ keepMounted: true, onTransitionExited: onExited }}
      slotProps={{
        // Mask the slide at the sidebar edge while keeping the modal hit area.
        root: !isPhone ? {
          sx: { maskImage: `linear-gradient(to right, transparent ${pageOffset}, black ${pageOffset})` },
        } : undefined,
        backdrop: { ...(!isPhone && { ref: backdropRef }), sx: { left: pageOffset } },
        transition: !isPhone ? { container: () => backdropRef.current } : undefined,
        ...(isPhone && { swipeArea: { onClick: onOpen } }),
        paper: {
          role: "dialog",
          "aria-modal": true,
          "aria-label": title,
          sx: {
            left: pageOffset,
            width: 240,
            maxWidth: `calc(100% - ${pageOffset})`,
            boxSizing: "border-box",
            bgcolor: "var(--scheme-color)",
            backgroundImage: "none",
          },
        },
      }}
    >
      <Stack
        direction="row"
        alignItems="center"
        justifyContent="space-between"
        sx={{
          position: "sticky",
          top: 0,
          zIndex: 1,
          flexShrink: 0,
          px: 1,
          py: 0.5,
          bgcolor: "inherit",
          borderBottom: 1,
          borderColor: "divider",
        }}
      >
        <Typography component="h2" variant="subtitle2">{title}</Typography>
        <Button size="small" variant="text" color="inherit" onClick={onClose}>Close</Button>
      </Stack>
      {children}
    </DrawerComponent>
  );
}
