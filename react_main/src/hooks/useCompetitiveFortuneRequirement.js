import { useEffect, useState } from "react";
import axios from "axios";
import {
  COMPETITIVE_FORTUNE_REQUIREMENT_URL,
  DEFAULT_COMPETITIVE_FORTUNE_REQUIREMENT,
} from "Constants";

export function useCompetitiveFortuneRequirement(enabled = true) {
  const [requirement, setRequirement] = useState(null);

  useEffect(() => {
    setRequirement(null);
    if (!enabled) return;

    let cancelled = false;
    axios
      .get(COMPETITIVE_FORTUNE_REQUIREMENT_URL)
      .then(({ data }) => {
        const value = data?.requirement;
        if (!cancelled) {
          setRequirement(
            Number.isInteger(value) && value >= 0
              ? value
              : DEFAULT_COMPETITIVE_FORTUNE_REQUIREMENT
          );
        }
      })
      .catch(() => {
        if (!cancelled) setRequirement(DEFAULT_COMPETITIVE_FORTUNE_REQUIREMENT);
      });

    return () => {
      cancelled = true;
    };
  }, [enabled]);

  return requirement;
}
