// src/pages/Login.jsx
import { useState, useRef, useEffect } from "react";

import { HiOutlineArrowTopRightOnSquare, HiOutlineFingerPrint } from "react-icons/hi2";
import Input from "../components/Input";
import PasswordField from "../ui/PasswordField";
import useDocumentTitle from "../hooks/useDocumentTitle";
import Polarstar from "../components/Polarstar";
import { signIn, type Session } from "../api/account";
import { ApiError } from "../api/http";
import { isPasskeyCancelled, passkeyErrorMessage, passkeysAvailable, signInWithPasskey } from "../core/account/passkeys";
import { canUseBrowser, continueInBrowser, finishBrowserSignIn } from "../core/account/appSignIn";
import { getLastVisitedPath } from "../core/lastVisitedPath";
import { loginReturnPath, saveSession } from "../core/session";

const Login = () => {
  useDocumentTitle("LOGIN - INTERFACE");

  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<"password" | "passkey" | "app" | null>(null);
  const next = loginReturnPath(window.location.search);
  // From an invitation, the account is opened with it; for the desktop app, it comes back to it.
  const [, from, id] = next?.split("/") ?? [];
  const register = from ? `/signup?${from === "invite" ? "invitation" : "app"}=${encodeURIComponent(id)}` : "/signup";
  const [inBrowser, setInBrowser] = useState(false);

  const [isDarkMode, setIsDarkMode] = useState(true);
  
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTypingField =
        !!target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable);

      if (isTypingField) {
        return;
      }

      if (e.key === "v" || e.key === "V") {
        e.preventDefault();
        setIsDarkMode(prev => !prev);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const passwordRef = useRef<HTMLInputElement>(null);

  const handleLoginKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      passwordRef.current?.focus();
    }
  };

  const handlePasswordKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      void handleLogin();
    }
  };

  const enter = (session: Session, destination = next) => {
    saveSession(session.token, session.username);
    // A real page load: the platform is another bundle than the login.
    window.location.replace(destination ?? getLastVisitedPath(session.username) ?? "/");
  };

  const handleLogin = async () => {
    if (busy) return;
    setBusy("password");
    setError("");
    try {
      enter(await signIn(username.trim(), password));
    } catch (cause) {
      const status = cause instanceof ApiError ? cause.status : 0;
      setError(status === 429 ? "Too many attempts. Wait a few minutes, then try again."
        : status >= 400 && status < 500 ? "Wrong email, username or password."
          : "The server did not answer. Please try again.");
      setBusy(null);
    }
  };

  // In the desktop app, back from the browser.
  const finishing = useRef(false);
  useEffect(() => {
    const code = new URLSearchParams(window.location.search).get("code");
    if (!code || !canUseBrowser || finishing.current) return;
    finishing.current = true;
    window.history.replaceState(null, "", "/login");
    setBusy("app");
    finishBrowserSignIn(code).then((result) => enter(result.session, result.next)).catch((cause: unknown) => {
      setError(cause instanceof Error ? cause.message : "Please try again.");
      setBusy(null);
    });
    // Once, for the address this page was opened at.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleBrowser = () => {
    setError("");
    setInBrowser(true);
    void continueInBrowser({ next });
  };

  const handlePasskey = async () => {
    setBusy("passkey");
    setError("");
    try { enter(await signInWithPasskey()); }
    catch (cause) {
      if (!isPasskeyCancelled(cause)) setError(passkeyErrorMessage(cause));
      setBusy(null);
    }
  };

  return (
    <div className="relative w-full min-h-screen min-h-[100dvh] overflow-x-clip flex flex-col items-center px-4 pt-16 pb-40 bg-black text-white font-sans">
      <div className="pointer-events-none absolute inset-0 overflow-hidden [contain:paint]" style={{
        backgroundImage: "radial-gradient(circle, rgba(255,255,255,0.12) 1px, transparent 1px)",
        backgroundSize: "26px 26px",
      }}>
          <div className="absolute -left-24 -top-32 h-96 w-96 rounded-full bg-cyan-500/15 blur-3xl" />
          <div className="absolute right-0 top-10 h-96 w-96 rounded-full bg-emerald-500/15 blur-3xl" />
          <div className="absolute bottom-0 left-1/3 h-80 w-80 rounded-full bg-amber-500/15 blur-3xl" />
          <div className="absolute inset-0 bg-[radial-gradient(circle_at_top,_rgba(255,255,255,0.06),_transparent_45%)]" />
          <div className="absolute inset-0 bg-gradient-to-b from-black/40 via-black/15 to-black/60" />
      </div>

      <div className="fixed top-0 left-0 w-full backdrop-blur-md bg-black/20 z-50 py-2 px-6 font-bold flex flex-row items-center justify-between">
        <h1>*Polarstar</h1>
        <div className="flex flex-row items-center justify-center">
          <a href="/login" className="text-xs hover:bg-white hover:text-black py-1 px-2 rounded-sm">Login</a>
          <span className="mx-2 font-light text-gray-500">|</span>
          <a href={register} className="text-xs hover:bg-white hover:text-black py-1 px-2 rounded-sm">Register</a>
        </div>
      </div>

      <div className="my-auto flex w-full max-w-72 shrink-0 flex-col items-center z-50">
        <Polarstar size={72} color="white" thickness={2} aria-label="Polarstar Logo" className="mb-6 z-50" />

        {/* Login Content */}
        <div className={`relative flex flex-col items-center w-full max-w-72 px-6 bg-black/${isDarkMode ? "30" : "50"} rounded-lg py-5 backdrop-blur-lg text-xs border border-gray-400/10 z-50`}>
          <h2 className="text-lg font-bold mb-4" style={{
            lineHeight: 1.2,
          }}>Connect to Polarstar</h2>
          <div className="w-full space-y-2">
            <Input
              placeholder="Email or username"
              aria-label="Email or username"
              autoComplete="username webauthn"
              autoCapitalize="none"
              spellCheck={false}
              value={username}
              onChange={e => setUsername(e.target.value)}
              onKeyDown={handleLoginKeyDown}
            />
            <PasswordField
              placeholder="Password"
              aria-label="Password"
              autoComplete="current-password"
              value={password}
              onChange={e => setPassword(e.target.value)}
              onKeyDown={handlePasswordKeyDown}
              ref={passwordRef}
            />
            <div className="w-full border-b border-white/20"></div>
            <button
              className="w-full px-3 py-2 rounded-md bg-white/90 text-black hover:bg-white transition backdrop-blur-md text-xs font-bold"
              onClick={() => void handleLogin()}
              disabled={busy !== null}
            >
              {busy === "password" ? "Signing in…" : "Login"}
            </button>
            {passkeysAvailable() && (
              <button
                type="button"
                className="flex w-full items-center justify-center gap-2 rounded-md border border-white/15 px-3 py-2 text-xs font-semibold text-white transition hover:bg-white/10"
                onClick={() => void handlePasskey()}
                disabled={busy !== null}
              >
                <HiOutlineFingerPrint aria-hidden="true" className="h-4 w-4" />
                {busy === "passkey" ? "Waiting for your device…" : "Use a passkey"}
              </button>
            )}
            {canUseBrowser && (
              <button
                type="button"
                className="flex w-full items-center justify-center gap-2 rounded-md border border-white/15 px-3 py-2 text-xs font-semibold text-white transition hover:bg-white/10"
                onClick={handleBrowser}
                disabled={busy !== null}
              >
                <HiOutlineArrowTopRightOnSquare aria-hidden="true" className="h-4 w-4" />
                {busy === "app" ? "Signing in…" : "Sign in with your browser"}
              </button>
            )}
            {canUseBrowser && <p role="status" className="text-xs leading-relaxed text-gray-400">
              {inBrowser ? "Continue in your browser: it brings you back here." : "To use a passkey or a saved password."}
            </p>}
            {error && <p role="alert" className="text-red-400 text-xs mt-2">{error}</p>}
            <div className="flex justify-between gap-2 pt-1 text-xs text-gray-400">
              <a href="/forgot-password" className="hover:text-white hover:underline">Forgot password?</a>
              <a href={register} className="hover:text-white hover:underline">Create an account</a>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export default Login;