import { useState } from "react";
import Cookies from "js-cookie";
import { Navigate, useParams } from "react-router-dom";
import { createAppCode } from "../api/account";
import { ApiError } from "../api/http";
import PublicShell, { publicLinkClass } from "../core/account/PublicShell";
import useDocumentTitle from "../hooks/useDocumentTitle";
import Button from "../ui/Button";

/** In the browser: signs the desktop app in with the session of this browser (see core/account/appSignIn.ts). */
export default function OpenApp() {
  useDocumentTitle("DESKTOP APP - INTERFACE");
  const { challenge = "" } = useParams<{ challenge: string }>();
  const [status, setStatus] = useState<"idle" | "opening" | "opened">("idle");
  const [error, setError] = useState("");
  const login = `/login?next=${encodeURIComponent(`/open-app/${challenge}`)}`;

  if (!Cookies.get("token")) return <Navigate to={login} replace />;

  // Never by itself: a link made by someone else must not sign anything in.
  const open = async () => {
    setStatus("opening");
    setError("");
    try {
      const { code } = await createAppCode(challenge);
      window.location.href = `polarstar:///login?code=${code}`;
      setStatus("opened");
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) { window.location.replace(login); return; }
      setError(cause instanceof Error ? cause.message : "Please try again.");
      setStatus("idle");
    }
  };

  const username = Cookies.get("user");
  return (
    <PublicShell footer={<>Not you? <a href={login} className={publicLinkClass}>Use another account</a></>}>
      <h1 className="text-lg font-semibold">{status === "opened" ? "Continue in the app" : "Sign in to the Polarstar app"}</h1>
      <p role="status" className="mt-2 text-xs leading-relaxed text-gray-400">
        {status === "opened" ? "The app is signing you in. You can close this tab."
          : <>The app on this computer will open{username ? <> as <strong className="font-semibold text-white">{username}</strong></> : null}. Only continue if you just asked for it in the app.</>}
      </p>
      {error ? <p role="alert" className="mt-3 text-xs text-red-300">{error}</p> : null}
      <Button className="mt-5 w-full" autoFocus variant={status === "opened" ? "secondary" : undefined} loading={status === "opening"} onClick={() => void open()}>
        {status === "opened" ? "Open the app again" : "Open Polarstar"}
      </Button>
    </PublicShell>
  );
}
