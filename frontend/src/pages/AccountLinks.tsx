import { useEffect, useRef, useState, type FormEvent } from "react";
import { useParams } from "react-router-dom";
import { getSignUpOptions, requestPasswordReset, resetPassword, verifyEmail } from "../api/account";
import { NewPasswordField, TextField } from "../core/account/AccountFields";
import PublicShell, { publicLinkClass } from "../core/account/PublicShell";
import { saveSession } from "../core/session";
import useDocumentTitle from "../hooks/useDocumentTitle";
import Button from "../ui/Button";

const message = (cause: unknown) => cause instanceof Error ? cause.message : "Please try again.";
const toLogin = <a href="/login" className={publicLinkClass}>Back to sign in</a>;

export function ForgotPassword() {
  useDocumentTitle("PASSWORD - INTERFACE");
  const [available, setAvailable] = useState<boolean | null>(null);
  const [email, setEmail] = useState("");
  const [status, setStatus] = useState<"idle" | "sending" | "sent">("idle");
  const [error, setError] = useState("");
  useEffect(() => { getSignUpOptions().then((options) => setAvailable(options.passwordReset)).catch(() => setAvailable(true)); }, []);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setStatus("sending");
    setError("");
    try { await requestPasswordReset(email.trim()); setStatus("sent"); }
    catch (cause) { setError(message(cause)); setStatus("idle"); }
  };

  return (
    <PublicShell footer={toLogin}>
      <h1 className="text-lg font-semibold">Reset your password</h1>
      {available === false ? (
        <p className="mt-2 text-xs leading-relaxed text-gray-400">This platform cannot send emails yet. Ask an administrator to set a new password for you.</p>
      ) : status === "sent" ? (
        <p role="status" className="mt-2 text-xs leading-relaxed text-gray-400">If an account uses {email.trim()}, a link to choose a new password is on its way. It works once, for one hour.</p>
      ) : available ? (
        <form onSubmit={(event) => void submit(event)} className="mt-4 space-y-4">
          <TextField label="Email" type="email" required autoFocus autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} />
          {error ? <p role="alert" className="text-xs text-red-300">{error}</p> : null}
          <Button type="submit" loading={status === "sending"} className="w-full">Send me a link</Button>
        </form>
      ) : <p role="status" className="mt-2 text-xs text-gray-400">Loading…</p>}
    </PublicShell>
  );
}

export function ResetPassword() {
  useDocumentTitle("PASSWORD - INTERFACE");
  const { token = "" } = useParams<{ token: string }>();
  const [password, setPassword] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setError("");
    try {
      const session = await resetPassword(token, password);
      saveSession(session.token, session.username);
      window.location.replace("/");
    } catch (cause) { setError(message(cause)); setSaving(false); }
  };

  return (
    <PublicShell footer={toLogin}>
      <h1 className="text-lg font-semibold">Choose a new password</h1>
      <p className="mt-1 text-xs leading-relaxed text-gray-400">Every device signed in to your account is signed out.</p>
      <form onSubmit={(event) => void submit(event)} className="mt-4 space-y-4">
        <NewPasswordField label="New password" autoFocus value={password} onChange={setPassword} />
        {error ? <p role="alert" className="text-xs leading-relaxed text-red-300">{error} <a href="/forgot-password" className={publicLinkClass}>Ask for another link</a></p> : null}
        <Button type="submit" loading={saving} className="w-full">Save and sign in</Button>
      </form>
    </PublicShell>
  );
}

export function VerifyEmail() {
  useDocumentTitle("EMAIL - INTERFACE");
  const { token = "" } = useParams<{ token: string }>();
  const [result, setResult] = useState<{ email: string } | { error: string } | null>(null);
  const asked = useRef(false);
  useEffect(() => {
    // The link works once, and effects run twice in development.
    if (asked.current) return;
    asked.current = true;
    verifyEmail(token).then(setResult).catch((cause) => setResult({ error: message(cause) }));
  }, [token]);
  return (
    <PublicShell>
      <h1 className="text-lg font-semibold">{!result ? "Checking your address…" : "email" in result ? "Email confirmed" : "This link does not work"}</h1>
      {result ? <p role="status" className="mt-2 text-xs leading-relaxed text-gray-400">{"email" in result ? `${result.email} is confirmed.` : `${result.error} You can ask for a new one in Settings → Account.`}</p> : null}
      {result ? <a href="/" className={`mt-5 inline-block text-xs ${publicLinkClass}`}>Open Polarstar</a> : null}
    </PublicShell>
  );
}
