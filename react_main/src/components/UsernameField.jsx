import React from "react";
import { TextField } from "@mui/material";
import {
  USERNAME_HELP,
  USERNAME_MAX_LENGTH,
  isValidUsername,
} from "shared/username";

// The username input used both when a new account chooses its username
// (SignupProfile) and when a guest picks a display name. Validation, limits
// and helper text live in shared/username.js so the two flows stay identical.
export default function UsernameField({
  value,
  onChange,
  error,
  onBlur,
  disabled,
  inputRef,
  inputProps,
  ...props
}) {
  const trimLength = String(value || "").trim().length;
  return (
    <TextField
      label="Username"
      required
      fullWidth
      value={value}
      disabled={disabled}
      inputRef={inputRef}
      autoComplete="username"
      inputProps={{
        maxLength: USERNAME_MAX_LENGTH,
        autoCapitalize: "none",
        spellCheck: false,
        ...inputProps,
      }}
      onChange={(event) => onChange(event.target.value)}
      error={!!error || (!!value && !isValidUsername(value) && trimLength >= 4)}
      onBlur={onBlur}
      helperText={error || USERNAME_HELP}
      {...props}
    />
  );
}
