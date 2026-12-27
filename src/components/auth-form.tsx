"use client";

import { useState, type FormEvent } from "react";
import { api, messageOf } from "./api";

export function AuthForm() {
  const [mode, setMode] = useState<"sign-up" | "sign-in">("sign-up");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const signingUp = mode === "sign-up";

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const { name, email, password } = Object.fromEntries(new FormData(event.currentTarget)) as Record<string, string>;
    setBusy(true);
    setError("");
    try {
      await api(`/api/auth/${mode}/email`, "POST", signingUp ? { name, email, password } : { email, password });
      window.location.assign("/");
    } catch (e) {
      setError(messageOf(e));
      setBusy(false);
    }
  };

  return (
    <form className="card auth" onSubmit={submit}>
      <h2>{signingUp ? "Create your account" : "Log in"}</h2>
      {signingUp && (
        <label>Name<input name="name" autoComplete="name" required maxLength={80} /></label>
      )}
      <label>Email<input name="email" type="email" autoComplete="email" required /></label>
      <label>
        Password
        <input name="password" type="password" minLength={8} maxLength={128} required autoComplete={signingUp ? "new-password" : "current-password"} />
        {signingUp && <small>At least 8 characters</small>}
      </label>
      {error && <p className="error" role="alert">{error}</p>}
      <button type="submit" className="primary" disabled={busy}>{signingUp ? "Create account" : "Log in"}</button>
      <button type="button" className="link" onClick={() => { setMode(signingUp ? "sign-in" : "sign-up"); setError(""); }}>
        {signingUp ? "I already have an account" : "I need an account"}
      </button>
    </form>
  );
}
