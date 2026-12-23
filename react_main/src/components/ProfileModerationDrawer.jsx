import React, { lazy, Suspense, useState } from "react";
import ModerationSideDrawerTrigger from "./ModerationSideDrawerTrigger";

// Load the command list on demand, and keep it mounted through the exit slide.
const ModerationSideDrawer = lazy(() => import("components/ModerationSideDrawer"));

export default function ProfileModerationDrawer({ userId }) {
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);

  const openDrawer = () => {
    setMounted(true);
    setOpen(true);
  };

  return (
    <>
      <ModerationSideDrawerTrigger open={open} onOpen={openDrawer} />
      {mounted && (
        <Suspense fallback={null}>
          <ModerationSideDrawer
            open={open}
            setOpen={setOpen}
            onExited={() => setMounted(false)}
            prefilledArgs={{ userId }}
            showTrigger={false}
          />
        </Suspense>
      )}
    </>
  );
}
