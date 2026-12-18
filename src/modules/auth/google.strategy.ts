import { Strategy as GoogleStrategy, type Profile, type VerifyCallback } from "passport-google-oauth20";
const passport = require("passport");
import { envConfig } from "@/config/envConfig";

/**
 * Google OAuth strategy.
 *
 * Passport's VerifyCallback is typed against the application's Express.User
 * (the JWT-authenticated user shape). In this OAuth flow, however, the value
 * deliberately stored in req.user is Google's Profile; googleCallbackController
 * consumes it as GoogleProfile and passes it to the auth service.
 *
 * Keep this one unavoidable type boundary explicit. Do not cast the profile
 * into an application User or perform account/session writes in this strategy.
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
        // Passport's declaration models req.user as Express.User, but the
        // runtime value here is intentionally the provider profile.
        done(null, profile as unknown as Express.User);
      },
    ),
  );
}
