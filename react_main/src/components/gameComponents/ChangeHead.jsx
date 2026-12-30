import React, { useEffect, useState } from "react";
import { Helmet } from "react-helmet";
import { useViewActive } from "hooks/useViewActivity";
import { useRegisterGameTitle } from "hooks/useGameTitle";

export default function ChangeHead({ title, duration }) {
  const active = useViewActive();
  const [alive, setAlive] = useState(true);
  useRegisterGameTitle(title, active && alive);

  useEffect(() => {
    setAlive(true);

    if (duration) {
      const timeout = setTimeout(() => {
        setAlive(false);
      }, duration);

      return () => clearTimeout(timeout);
    }
  }, [title]);

  if (!active || !alive) {
    return null;
  }

  return (
    <Helmet defer={false}>
      <title>{title}</title>
      <meta name="description" content={`Testing embed: ${title}`} />
    </Helmet>
  );
}
