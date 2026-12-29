import { useEffect, useRef, useState, type FormEvent } from "react";
import Cookies from "js-cookie";
import { useSearchParams } from "react-router-dom";
import { HiOutlineArrowLeft, HiOutlineArrowRight, HiOutlineFingerPrint } from "react-icons/hi2";
import { getSignUpOptions, signUp, type SignUpMode } from "../api/account";
import { ApiError } from "../api/http";
import { previewInvitation, type InvitationPreview } from "../api/invitations";
import { AvatarField, IdentityFields, MIN_PASSWORD, NewPasswordField, PROFILE_LIMITS, TextField, type Identity } from "../core/account/AccountFields";
import { canUseBrowser, continueInBrowser } from "../core/account/appSignIn";
import { createPasskey, isPasskeyCancelled, passkeyErrorMessage, passkeysAvailable } from "../core/account/passkeys";
import PublicShell, { publicLinkClass } from "../core/account/PublicShell";
import { EnvironmentTile } from "../core/environments/EnvironmentMark";
import { saveSession } from "../core/session";
import useDocumentTitle from "../hooks/useDocumentTitle";
import Button from "../ui/Button";

const STEPS = [
  { heading: "Create your account", intro: "How the people you work with will see you." },
  { heading: "How you sign in", intro: "Your email address is also where you recover your account." },
  { heading: "Add a photo", intro: "It helps others recognise you. You can also do it later." },
];

/**
 * Opening an account, from the landing page or an invitation link. It is created at the last step; then, on devices that
 * can, a passkey is offered. It leads to the invitation, or to the creation of a first environment.
 */
export default function SignUp() {
  useDocumentTitle("SIGN UP - INTERFACE");
  const [params] = useSearchParams();
  const token = params.get("invitation");
  const invitation = token && /^[\w-]+$/.test(token) ? token : null;
  // Opened by the desktop app: it takes over once the account exists.
  const app = params.get("app");
  const challenge = app && /^[\w-]+$/.test(app) ? app : null;
  const destination = challenge ? `/open-app/${challenge}` : invitation ? `/invite/${invitation}` : "/";
  const login = destination === "/" ? "/login" : `/login?next=${encodeURIComponent(destination)}`;

  const [mode, setMode] = useState<SignUpMode | null>(null);
  const [preview, setPreview] = useState<InvitationPreview | null>(null);
  const [blocked, setBlocked] = useState("");
  const [step, setStep] = useState(0);
  const [identity, setIdentity] = useState<Identity>({ fullName: "", displayName: "", title: "" });
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [avatar, setAvatar] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<{ text: string; taken?: boolean } | null>(null);
  const [outcome, setOutcome] = useState<"pending" | "passkey" | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  // An account that waits for an administrator has nowhere to keep a photo yet.
  const request = mode === "request" && !invitation;
  const steps = request ? STEPS.slice(0, 2) : STEPS;
  const last = step === steps.length - 1;

  // A real page load: the platform is another bundle than this page.
  const leave = () => window.location.replace(destination);

  useEffect(() => {
    if (Cookies.get("token")) { window.location.replace(destination); return; }
    let cancelled = false;
    (async () => {
      try {
        if (invitation) {
          const found = await previewInvitation(invitation);
          if (cancelled) return;
          if (!found.canSignUp) { setBlocked("An account was already opened with this link. Sign in with it to join."); return; }
          setPreview(found);
          setEmail(found.email);
        }
        const { signUp: current } = await getSignUpOptions();
        if (cancelled) return;
        if (!invitation && current === "invitation") setBlocked("Accounts are opened by invitation only. Ask someone who uses Polarstar to invite you.");
        setMode(current);
      } catch (cause) {
        if (!cancelled) setBlocked(cause instanceof Error ? cause.message : "Unable to open the sign-up.");
      }
    })();
    return () => { cancelled = true; };
  }, [invitation, destination]);

  const focusHeading = () => window.requestAnimationFrame(() => headingRef.current?.focus({ preventScroll: true }));
  const goTo = (next: number) => { setStep(next); setError(null); };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (saving) return;
    // Spaces satisfy "required".
    if (step === 0 && !identity.fullName.trim()) { setError({ text: "Enter your full name." }); return; }
    if (!last) { goTo(step + 1); return; }
    setSaving(true);
    setError(null);
    try {
      const result = await signUp({ ...identity, email: email.trim(), password, avatar, invitation });
      if ("pending" in result) { setOutcome("pending"); focusHeading(); }
      else {
        saveSession(result.token, result.username);
        if (!passkeysAvailable()) { leave(); return; }
        setOutcome("passkey");
        focusHeading();
      }
    } catch (cause) {
      const taken = cause instanceof ApiError && cause.code === "EMAIL_TAKEN";
      setError({ text: cause instanceof Error ? cause.message : "Unable to create the account.", taken });
      if (taken) setStep(1);
    }
    setSaving(false);
  };

  const addPasskey = async () => {
    setSaving(true);
    setError(null);
    try { await createPasskey(); leave(); return; }
    catch (cause) { if (!isPasskeyCancelled(cause)) setError({ text: passkeyErrorMessage(cause) }); }
    setSaving(false);
  };

  const signInLink = <>Already have an account? <a href={login} className={publicLinkClass}>Sign in</a></>;
  const errorText = error ? <p role="alert" className="text-xs leading-relaxed text-red-300">{error.text}{error.taken ? <> <a href={login} className={publicLinkClass}>Sign in instead</a></> : null}</p> : null;

  if (blocked) {
    return <PublicShell footer={signInLink}>
      <h1 className="text-lg font-semibold">You cannot sign up here</h1>
      <p role="alert" className="mt-2 text-xs leading-relaxed text-gray-400">{blocked}</p>
    </PublicShell>;
  }
  if (!mode) return <PublicShell><p role="status" className="text-xs text-gray-400">Loading…</p></PublicShell>;

  if (outcome === "pending") {
    return <PublicShell>
      <h1 ref={headingRef} tabIndex={-1} className="text-lg font-semibold outline-none">Request sent</h1>
      <p role="status" className="mt-2 text-xs leading-relaxed text-gray-400">An administrator opens accounts here. Once yours is accepted, sign in with {email.trim()} and the password you just chose.</p>
      <a href="/landing" className={`mt-5 inline-block text-xs ${publicLinkClass}`}>Go to the home page</a>
    </PublicShell>;
  }

  if (outcome === "passkey") {
    return <PublicShell>
      <HiOutlineFingerPrint aria-hidden="true" className="h-8 w-8 text-emerald-300" />
      <h1 ref={headingRef} tabIndex={-1} className="mt-4 text-lg font-semibold outline-none">Sign in faster next time</h1>
      <p className="mt-1 text-xs leading-relaxed text-gray-400">
        Your account is ready. Add a passkey to sign in with your fingerprint, face or screen lock instead of your password.
      </p>
      <div className="mt-5 space-y-3">
        {errorText}
        <Button className="w-full" loading={saving} onClick={() => void addPasskey()}>Add a passkey</Button>
        <Button className="w-full" variant="secondary" disabled={saving} onClick={leave}>Not now</Button>
      </div>
    </PublicShell>;
  }

  const current = STEPS[step];
  const name = identity.displayName.trim() || identity.fullName.trim();
  return (
    <PublicShell footer={signInLink}>
      {preview ? (
        <div className="mb-5 flex items-center gap-3 border-b border-white/10 pb-5">
          <EnvironmentTile environment={preview.environment} />
          <p className="min-w-0 text-xs leading-relaxed text-gray-400">
            {preview.invitedBy ? `${preview.invitedBy} invited you to` : "You are invited to"} <strong className="block truncate text-sm font-semibold text-white">{preview.environment.name}</strong>
          </p>
        </div>
      ) : null}
      <div className="flex items-center gap-1.5" role="img" aria-label={`Step ${step + 1} of ${steps.length}`}>
        {steps.map((item, index) => <span key={item.heading} className={`h-1 flex-1 rounded-full transition-colors ${index <= step ? "bg-white" : "bg-white/15"}`} />)}
      </div>
      <h1 className="mt-5 text-lg font-semibold">{current.heading}</h1>
      <p className="mt-1 text-xs leading-relaxed text-gray-400">{current.intro}</p>
      {/* One form per step, so that the browser checks the fields shown and focuses the first one. */}
      <form key={step} onSubmit={(event) => void submit(event)} className="mt-5 space-y-4">
        {step === 0 ? <IdentityFields autoFocus value={identity} onChange={(patch) => setIdentity((value) => ({ ...value, ...patch }))} /> : null}
        {step === 1 ? <>
          <TextField label="Email" type="email" required autoFocus={!email} autoComplete="username email" autoCapitalize="none" spellCheck={false} maxLength={PROFILE_LIMITS.email} value={email} onChange={(event) => setEmail(event.target.value)} />
          <NewPasswordField autoFocus={!!email} value={password} onChange={setPassword} />
        </> : null}
        {step === 2 ? <AvatarField name={name} photo={avatar ?? undefined} onChange={setAvatar} /> : null}
        {last && request ? <p className="text-xs leading-relaxed text-gray-400">An administrator accepts each new account. Yours opens after that.</p> : null}
        {errorText}
        <div className="flex gap-2 pt-1">
          {step > 0 ? <Button variant="secondary" disabled={saving} onClick={() => goTo(step - 1)}><HiOutlineArrowLeft className="h-4 w-4" />Back</Button> : null}
          <Button type="submit" loading={saving} disabled={last && password.length < MIN_PASSWORD} className="flex-1">
            {last ? request ? "Send my request" : "Create my account" : <>Continue<HiOutlineArrowRight className="h-4 w-4" /></>}
          </Button>
        </div>
      </form>
      {canUseBrowser && step === 0 ? <div className="mt-4 space-y-2 border-t border-white/10 pt-4">
        <Button className="w-full" variant="secondary" onClick={() => void continueInBrowser({ signUp: true, invitation, next: invitation ? destination : null })}>Sign up in your browser</Button>
        <p className="text-xs leading-relaxed text-gray-400">To get a suggested password or add a passkey. Your browser then brings you back here.</p>
      </div> : null}
    </PublicShell>
  );
}
