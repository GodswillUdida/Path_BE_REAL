import { Strategy as GoogleStrategy, type Profile, type VerifyCallback } from "passport-google-oauth20";
const passport = require("passport");
import { envConfig } from "@/config/envConfig";

/**
 * Google OAuth strategy.
 *
 * Keep this layer responsible only for obtaining Google's verified profile.
 * Account lookup/linking, email verification policy, and session creation live
 * in auth.service.ts + auth.repo.ts. Duplicating user writes here caused the
 * callback to pass a database User to processGoogleOAuth instead of Profile.
 */
export function configureGoogleStrategy(): void {
  passport.use(
    new GoogleStrategy(
      {
        clientID: envConfig.google.id,
        clientSecret: envConfig.google.secret,
        callbackURL: envConfig.google.callbackUrl,
        scope: ["openid", "profile", "email"],
      },
      (
        _accessToken: string,
        _refreshToken: string,
        profile: Profile,
        done: VerifyCallback,
      ) => {
        // Preserve the actual Google profile. The auth service validates the
        // email and performs the single, transactional account-linking flow.
        done(null, profile);
      },
    ),
  );
}
