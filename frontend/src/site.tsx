import { lazy, StrictMode, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import './index.css';
import './boot';
import Login from './pages/Login';
import OpenApp from './pages/OpenApp';
import PublicInvite from './pages/PublicInvite';
import SignUp from './pages/SignUp';
import { SplashHold, SplashReady } from './splash/Splash';
import { ForgotPassword, ResetPassword, VerifyEmail } from './pages/AccountLinks';

const LandingPage = lazy(() => import('./pages/landing/page'));

/**
 * Entry of the public pages. Everything imported from here is readable by anyone, without a session:
 * never import an app, the shell or anything internal to the platform.
 */
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <SplashReady />
    <BrowserRouter unstable_useTransitions={false}>
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route path="/invite/:token" element={<PublicInvite />} />
        <Route path="/signup" element={<SignUp />} />
        <Route path="/open-app/:challenge" element={<OpenApp />} />
        <Route path="/forgot-password" element={<ForgotPassword />} />
        <Route path="/reset/:token" element={<ResetPassword />} />
        <Route path="/verify/:token" element={<VerifyEmail />} />
        <Route
          path="/landing"
          element={
            <Suspense fallback={<div className="fixed inset-0 bg-black" role="status" aria-label="Loading"><SplashHold /></div>}>
              <LandingPage />
            </Suspense>
          }
        />
        <Route path="*" element={<Navigate to="/landing" replace />} />
      </Routes>
    </BrowserRouter>
  </StrictMode>,
);
