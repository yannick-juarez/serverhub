import dotenv from 'dotenv';
dotenv.config();

// These values are published with the source: with one of them, anyone can sign a valid administrator session.
const PUBLIC_JWT_SECRETS = ['fallback_secret_change_me', 'change_me_before_production'];
if (process.env.NODE_ENV === 'production' && PUBLIC_JWT_SECRETS.includes(process.env.JWT_SECRET || PUBLIC_JWT_SECRETS[0])) {
  throw new Error('JWT_SECRET must be set to a private random value in production (openssl rand -hex 32).');
}

// Checked at startup: the links of every email are built from it.
const appUrl = (process.env.APP_URL ?? '').trim();
if (appUrl && !/^https?:\/\/[^/\s]+\/?$/.test(appUrl)) throw new Error('APP_URL must be the address of the platform, e.g. https://hub.example.com.');
if (process.env.RESEND_API_KEY && !appUrl) console.warn('[ServerHub] RESEND_API_KEY is set without APP_URL: no email is sent with Resend.');

/** Who can open an account. `open`: anyone; `request`: a platform administrator accepts each one; `invitation`: only invited people. */
const SIGN_UP_MODES = ['open', 'request', 'invitation'] as const;
type SignUpMode = (typeof SIGN_UP_MODES)[number];
const signUp = (process.env.SIGN_UP || 'open') as SignUpMode;
// A typing mistake must not leave sign-up open.
if (!SIGN_UP_MODES.includes(signUp)) throw new Error(`SIGN_UP must be ${SIGN_UP_MODES.join(', ')}.`);

export const config = {
  signUp,
  port: parseInt(process.env.PORT ?? '4000', 10),
  nodeEnv: process.env.NODE_ENV ?? 'development',

  jwt: {
    secret: process.env.JWT_SECRET || 'fallback_secret_change_me',
    expiresIn: process.env.JWT_EXPIRES_IN ?? '8h',
  },

  admin: {
    username: process.env.ADMIN_USERNAME ?? 'admin',
    password: process.env.ADMIN_PASSWORD ?? 'changeme',
  },

  mysql: {
    host: process.env.MYSQL_HOST ?? '127.0.0.1',
    port: parseInt(process.env.MYSQL_PORT ?? '3306', 10),
    user: process.env.MYSQL_USER ?? 'root',
    password: process.env.MYSQL_PASSWORD ?? '',
  },

  pg: {
    host: process.env.PG_HOST ?? '127.0.0.1',
    port: parseInt(process.env.PG_PORT ?? '5432', 10),
    user: process.env.PG_USER ?? 'postgres',
    password: process.env.PG_PASSWORD ?? '',
  },


  /**
   * The Shopify app of this ServerHub (Dev Dashboard, App URL …/api/shopify-oauth/install, redirection URL
   * …/api/shopify-oauth/callback). Set once by the server administrator, it gives "Login with Shopify" in one click.
   */
  shopify: {
    clientId: process.env.SHOPIFY_CLIENT_ID ?? '',
    clientSecret: process.env.SHOPIFY_CLIENT_SECRET ?? '',
    /** Where merchants install that app (its App Store listing, listed or unlisted): enables "Connect with Shopify" without any field. */
    installUrl: process.env.SHOPIFY_INSTALL_URL ?? '',
  },

  /** Emails of the platform itself, sent with Resend. */
  mail: {
    resendApiKey: (process.env.RESEND_API_KEY ?? '').trim(),
    /** An address, or Name <address>. Empty: no-reply@ the domain of APP_URL. */
    from: (process.env.MAIL_FROM ?? '').trim(),
    appUrl,
  },

  corsOrigins: (process.env.CORS_ORIGINS ?? 'http://localhost:5173').split(','),
} as const;
